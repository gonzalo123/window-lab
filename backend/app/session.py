import asyncio
from collections import OrderedDict, deque
from dataclasses import asdict, dataclass
from time import monotonic
from uuid import uuid4

from . import protocol as p


class Halt(Exception):
    pass


def input_target(action: p.Action) -> tuple:
    # Treat nearby clicks as the same target. Never retain typed text.
    if isinstance(action, p.Click):
        return (action.kind, action.x // 20, action.y // 20)
    if isinstance(action, p.Press):
        return (action.kind, action.key)
    return (action.kind,)


@dataclass(frozen=True)
class Picture:
    frame: p.Frame
    packet: bytes

    def reference(self) -> p.Ref:
        f = self.frame
        return p.Ref(sample=f.sample, content=f.content, geometry=f.geometry)

    def jpeg(self) -> bytes:
        return self.packet[4 + int.from_bytes(self.packet[:4], "big") :]


@dataclass
class Metrics:
    calls: int = 0
    input_tokens: int | None = None
    output_tokens: int | None = None
    inference_ms: int | None = None
    attempted: int = 0
    confirmed: int = 0
    rejected: int = 0


class Run:
    def __init__(self, chat: p.Chat):
        self.id = uuid4().hex
        self.chat = chat
        parts = chat.prompt.split(maxsplit=1)
        self.arrows_only = parts[:1] == ["/arrows"]
        self.prompt = chat.prompt
        if self.arrows_only:
            if chat.mode != "background" or len(parts) != 2:
                raise Halt("Select Background and give an instruction after /arrows.")
            self.prompt = parts[1]
        self.start = monotonic()
        self.ready = asyncio.Event()
        self.events: asyncio.Queue[dict] = asyncio.Queue()
        self.metrics = Metrics()
        self.pending: tuple[p.Order, asyncio.Future[Picture], int] | None = None
        self.seen: p.Ref | None = None
        self.used = False
        self.idle = 0
        self.tried: set[tuple] = set()
        self.stalled = False
        self.task: asyncio.Task | None = None

    def emit(self, kind: str, **data):
        self.events.put_nowait({"type": kind, **data})

    def trace(self, action: p.Action, result: str, **data):
        if isinstance(action, p.Press) and action.key in p.ARROW_KEYS:
            data["direction"] = action.key
        self.emit("tool", name=action.kind, result=result, **data)

    def blocked(self, action: p.Action) -> bool:
        if self.idle < 3:
            return False
        # A click, typing and a click on Add are one failed approach. Allow
        # up to two new targets, never another submission or text insertion.
        alternative = isinstance(action, p.Click) or (
            isinstance(action, p.Press) and action.key in p.ARROW_KEYS
        )
        return (
            self.idle >= 5
            or len(self.tried) < 2
            or not alternative
            or input_target(action) in self.tried
        )


class Session:
    def __init__(self, limit: int = 50, timeout: float = 8, open_timeout: float = 25):
        self.source: p.Hello | None = None
        self.run: Run | None = None
        self.latest: Picture | None = None
        self.stats: p.Stats | None = None
        self.out: asyncio.Queue[p.Start | p.Finish | p.Order] = asyncio.Queue(16)
        self.limit = limit
        self.timeout = timeout
        # A cold application start can take far longer than one click.
        self.open_timeout = open_timeout
        self.state = "disconnected"
        self.history: OrderedDict[str, deque[tuple[str, str]]] = OrderedDict()

    def apps(self) -> set[str]:
        return {a.lower() for a in self.source.apps} if self.source else set()

    def marker(self) -> dict[str, int] | None:
        if self.run and self.run.pending:
            order = self.run.pending[0]
            if isinstance(order.action, p.Click) and order.reference:
                return {
                    "sample": order.reference.sample,
                    "x": order.action.x,
                    "y": order.action.y,
                }
        return None

    def connect(self, source: p.Hello):
        if self.source:
            raise ValueError("Busy")
        self.source = source
        self.latest = self.stats = None
        self.out = asyncio.Queue(16)
        self.state = "observing"

    def disconnect(self):
        self.source = None
        self.history.clear()
        if self.run:
            self.end(
                self.run, "error", "Desktop disconnected. Check window and permissions."
            )
        self.state = "disconnected"

    def start(self, chat: p.Chat) -> Run:
        if not self.source:
            raise Halt("Connect the desktop client first.")
        if self.run:
            raise Halt("Another task is active.")
        if chat.mode != "observe" and not self.source.control:
            raise Halt(
                "Control unavailable. Check Accessibility and the stop shortcut, then reconnect."
            )
        if chat.mode == "background" and not self.source.background:
            raise Halt(
                "Background requires an updated macOS desktop client with Accessibility enabled."
            )
        r = Run(chat)
        if r.arrows_only and self.latest is None:
            raise Halt(
                "Open Safari in Window Lab first, then use /arrows on the visible page."
            )
        self.out.put_nowait(
            p.Start(v=1, session_id=self.source.session_id, run_id=r.id, mode=chat.mode)
        )
        self.run = r
        self.state = "sampling"
        r.emit("state", state=self.state)
        return r

    def end(self, r: Run, state: str, reason: str = "", *, answer: str = ""):
        if r is not self.run:
            return
        if state == "error" and r.stalled:
            state = "paused"
            answer = (
                "The task paused because several inputs had no visible effect. "
                "Its outcome is unverified. Recheck the window before continuing. "
                "Do not repeat previous inputs blindly."
            )
        if (
            (state == "completed" or (state == "paused" and r.stalled))
            and r.seen
            and answer.strip()
        ):
            # Retain only final text pairs. Tool exchanges and screenshots belong
            # to one run, and a disconnected desktop loses its entire history.
            key = r.chat.chat_id
            turns = self.history.setdefault(key, deque(maxlen=6))
            turns.append((r.prompt, answer.strip()[-2000:]))
            self.history.move_to_end(key)
            if len(self.history) > 8:
                self.history.popitem(last=False)
        self.run = None
        self.state = state
        if self.source:
            self.out.put_nowait(
                p.Finish(v=1, session_id=self.source.session_id, run_id=r.id)
            )
        if r.pending:
            r.pending[1].cancel()
        if r.task and r.task is not asyncio.current_task():
            r.task.cancel()
        r.emit(
            "end",
            state=state,
            reason=reason,
            ms=int((monotonic() - r.start) * 1000),
            metrics=asdict(r.metrics),
        )

    def receive(self, msg: p.Status | p.Stats | Picture):
        meta = msg.frame if isinstance(msg, Picture) else msg
        if not self.source or meta.session_id != self.source.session_id:
            raise ValueError("Wrong session")
        r = self.run
        if isinstance(msg, p.Stats):
            self.stats = msg
        elif isinstance(msg, p.Status):
            if not r or r.id != msg.run_id:
                return
            if msg.state in ("denied", "stale", "paused"):
                if r.pending:
                    if r.pending[0].action.kind != "observe":
                        r.metrics.rejected += 1
                    r.trace(r.pending[0].action, msg.state)
                reason = f"Desktop {msg.state}. Check focus, window and consent. Start a new task."
                if r.chat.mode == "background":
                    if r.pending and isinstance(r.pending[0].action, p.OpenApp):
                        reason = (
                            "No available window for this app. Open a test window on the current "
                            "desktop and keep it unminimized. Other apps can cover it."
                        )
                    elif msg.state == "denied":
                        reason = (
                            "Background action unavailable. Check the target window and the app's "
                            "Accessibility support. Inspect the result before starting a new task in Control."
                        )
                    else:
                        reason = "Window changed or became unavailable. Keep it open on this desktop and start a new task."
                self.end(r, "paused", reason)
            elif not r.ready.is_set():
                self.state = "running" if msg.state == "ready" else "focus"
                if msg.state == "ready":
                    r.ready.set()
                r.emit("state", state=self.state)
        else:
            f = msg.frame
            old = self.latest.frame if self.latest else None
            if old and (
                f.sample <= old.sample
                or f.geometry < old.geometry
                or f.content < old.content
            ):
                raise ValueError("Out of order")
            if not (ack := f.receipt):
                self.latest = msg
                return
            if not r or r.id != ack.run_id:
                return
            if not r.pending:
                raise ValueError("Unexpected action")
            order, future, before = r.pending
            if (
                ack.action_id != order.action_id
                or f.sample <= before
                or future.done()
                or ((order.action.kind == "observe") != (ack.outcome == "observed"))
                or ((order.action.kind == "open_app") != (ack.outcome == "opened"))
            ):
                raise ValueError("Invalid receipt")
            self.latest = msg
            future.set_result(msg)

    async def perform(self, r: Run, action: p.Action) -> Picture:
        if not self.source or self.run is not r or not r.ready.is_set():
            raise Halt("Inactive task.")
        if r.pending or r.used:
            raise Halt("Only one tool per model response.")
        r.used = True
        ref = None
        if action.kind != "observe":
            r.metrics.attempted += 1
            opening = action.kind == "open_app"
            reason = ""
            if r.chat.mode == "observe":
                reason = "Observe only mode does not allow input."
            elif r.arrows_only and not (
                isinstance(action, p.Press) and action.key in p.ARROW_KEYS
            ):
                reason = "Not allowed in /arrows. Only directional keys are available."
            elif r.chat.mode == "background" and (
                isinstance(action, p.Scroll)
                or isinstance(action, p.Press)
                and action.key not in p.BACKGROUND_KEYS
            ):
                reason = "Not allowed in Background mode."
            elif opening and action.app.lower() not in self.apps():
                reason = "This application is outside the desktop allowlist."
            elif not opening and not r.seen:
                reason = "Observe the current window before sending input."
            elif r.metrics.attempted > self.limit:
                reason = f"Action limit reached ({self.limit})."
            elif r.blocked(action):
                r.stalled = True
                reason = f"No visible change after {r.idle} inputs. Check the window before continuing."
            if reason:
                r.metrics.rejected += 1
                r.trace(action, "blocked")
                raise Halt(reason)
            # Opening an app replaces the target window, so no old image applies.
            ref = None if opening else r.seen
        order = p.Order(
            v=1,
            session_id=self.source.session_id,
            run_id=r.id,
            action_id=uuid4().hex,
            reference=ref,
            action=action,
        )
        future = asyncio.get_running_loop().create_future()
        r.pending = (order, future, self.latest.frame.sample if self.latest else 0)
        r.trace(action, "requested")
        try:
            self.out.put_nowait(order)
            wait = self.open_timeout if action.kind == "open_app" else self.timeout
            picture = await asyncio.wait_for(future, wait)
            if self.run is not r:
                raise Halt("Cancelled.")
            ack = picture.frame.receipt
            assert ack
            if ack.outcome in ("stale", "unsupported"):
                # The window changed first, or the target cannot take the input.
                # The client sent nothing and returned the current image so the
                # model can decide again.
                r.metrics.rejected += 1
            else:
                if action.kind != "observe":
                    r.metrics.confirmed += 1
                if ack.outcome == "unchanged":
                    r.idle += 1
                    r.tried.add(input_target(action))
                elif action.kind != "observe" or (
                    r.seen and r.seen.content != picture.frame.content
                ):
                    r.idle = 0
                    r.tried.clear()
            r.seen = picture.reference()
            r.trace(
                action,
                ack.outcome,
                ms=ack.elapsed_ms,
                sample=r.seen.sample,
            )
            return picture
        except TimeoutError:
            raise Halt(
                "Unknown action outcome. Inspect the window before continuing."
            ) from None
        finally:
            r.pending = None
