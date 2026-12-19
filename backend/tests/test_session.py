import asyncio
from pathlib import Path

import pytest

from app import protocol as p
from app.session import Halt, Session
from tests.smoke import picture


def fixture(name):
    return (
        Path(__file__).parents[2] / "protocol" / "fixtures" / (name + ".json")
    ).read_bytes()


def test_shared():
    assert p.Paired.model_validate_json(fixture("paired")) == p.Paired(
        v=1, session_id="s"
    )
    assert p.Order.model_validate_json(fixture("click")).action == p.Click(x=350, y=720)
    assert p.Status.model_validate_json(fixture("stale")).state == "stale"
    assert p.Frame.model_validate_json(fixture("frame")).width == 400
    with pytest.raises(ValueError):
        p.Click(x=True, y=5)
    with pytest.raises(ValueError):
        p.TypeText(text="a\nb")
    assert p.TypeText(text="Voilà").text == "Voilà"
    with pytest.raises(ValueError):
        p.decode(b"bad")
    with pytest.raises(ValueError):
        p.Scroll(amount=0)


def session():
    s = Session(timeout=0.03)
    s.connect(
        p.Hello(
            type="hello",
            session_id="s",
            secret="t",
            control=True,
            v=1,
            apps=["Calculator"],
        )
    )
    return s


def test_idle():
    s = session()
    o = p.Order.model_validate_json(fixture("click"))
    pic = picture(o, 2, "test")
    pic.frame.receipt = None
    s.receive(pic)
    assert not s.run and s.out.empty()
    with pytest.raises(ValueError):
        s.receive(pic)
    pic.frame.session_id = "other"
    with pytest.raises(ValueError):
        s.receive(pic)
    assert p.decode(pic.packet).sample == 2
    with pytest.raises(ValueError):
        p.decode(pic.packet.replace(b'"width":400', b'"width":401'))


async def test_timeout_and_late():
    s = session()
    r = s.start(p.Chat(mode="control", prompt="test"))
    with pytest.raises(Halt):
        s.start(r.chat)
    await s.out.get()
    r.ready.set()
    task = asyncio.create_task(s.perform(r, p.Observe()))
    order = await s.out.get()
    assert isinstance(order, p.Order)
    with pytest.raises(Halt):
        await s.perform(r, p.Observe())
    with pytest.raises(Halt, match="Unknown"):
        await task
    s.end(r, "error")
    s.receive(picture(order, 1, "late"))
    assert not s.latest


async def test_no_blind_click():
    s = session()
    r = s.start(p.Chat(mode="control", prompt="test"))
    r.ready.set()
    with pytest.raises(Halt):
        await s.perform(r, p.Click(x=2, y=3))
    assert r.metrics.rejected == 1
    r.used = False
    r.seen = p.Ref(sample=1, content=1, geometry=1)
    r.idle = 3
    with pytest.raises(Halt):
        await s.perform(r, p.Click(x=2, y=3))
    assert r.metrics.rejected == 2


async def test_open_app_is_allowlisted_and_needs_no_prior_image():
    s = Session(timeout=1)
    s.connect(
        p.Hello(
            type="hello",
            session_id="s",
            secret="t",
            control=True,
            v=1,
            apps=["Calculator"],
        )
    )
    r = s.start(p.Chat(mode="control", prompt="test"))
    await s.out.get()
    r.ready.set()
    with pytest.raises(Halt):
        await s.perform(r, p.OpenApp(app="TextEdit"))
    assert r.metrics.rejected == 1
    with pytest.raises(ValueError):
        p.OpenApp(app="../Calculator")
    r.used = False
    task = asyncio.create_task(s.perform(r, p.OpenApp(app="calculator")))
    order = await s.out.get()
    assert isinstance(order, p.Order) and order.reference is None
    s.receive(picture(order, 1, "OPENED"))
    pic = await task
    assert pic.frame.receipt and pic.frame.receipt.outcome == "opened"
    assert r.seen == pic.reference() and r.metrics.confirmed == 1


async def test_observe_mode_cannot_open_apps():
    s = session()
    r = s.start(p.Chat(mode="observe", prompt="test"))
    r.ready.set()
    with pytest.raises(Halt):
        await s.perform(r, p.OpenApp(app="Calculator"))


async def test_open_app_has_its_own_longer_deadline():
    s = Session(timeout=0.01, open_timeout=0.5)
    s.connect(
        p.Hello(
            type="hello",
            session_id="s",
            secret="t",
            control=True,
            v=1,
            apps=["Calculator"],
        )
    )
    r = s.start(p.Chat(mode="control", prompt="test"))
    await s.out.get()
    r.ready.set()
    task = asyncio.create_task(s.perform(r, p.OpenApp(app="Calculator")))
    order = await s.out.get()
    assert isinstance(order, p.Order)
    await asyncio.sleep(0.1)
    assert not task.done()
    s.receive(picture(order, 1, "OPENED"))
    receipt = (await task).frame.receipt
    assert receipt and receipt.outcome == "opened"


async def test_enter_after_typing_requires_a_new_turn_and_uses_the_typed_image():
    from app.agent import Limits, tools

    s = session()
    r = s.start(p.Chat(mode="control", prompt="Search for a test query"))
    await s.out.get()
    r.ready.set()
    r.seen = p.Ref(sample=1, content=1, geometry=1)
    actions = {t.tool_name: t for t in tools(s, r, Limits(r, 5))}
    press = actions["press_key"]
    keys = press.tool_spec["inputSchema"]["json"]["properties"]["key"]["enum"]
    assert "enter" in keys

    typing = asyncio.create_task(actions["type_text"](text="example"))
    order = await asyncio.wait_for(s.out.get(), 1)
    assert isinstance(order, p.Order) and order.action == p.TypeText(text="example")
    typed = picture(order, 2, "example")
    s.receive(typed)
    assert (await typing)["status"] == "success"
    skipped = await press(key="enter")
    assert "Enter was never sent" in skipped["content"][0]["text"]
    assert s.out.empty()

    r.used = False  # Next inference, after inspecting the field.
    pressing = asyncio.create_task(press(key="enter"))
    order = await asyncio.wait_for(s.out.get(), 1)
    assert isinstance(order, p.Order) and order.action == p.Press(key="enter")
    assert order.reference == typed.reference()
    s.receive(picture(order, 3, "RESULT"))
    assert (await pressing)["status"] == "success"
    assert s.out.empty()


async def test_stale_receipt_returns_the_new_image_and_keeps_the_task():
    s = Session(timeout=1)
    s.connect(
        p.Hello(type="hello", session_id="s", secret="t", control=True, v=1, apps=[])
    )
    r = s.start(p.Chat(mode="control", prompt="test"))
    await s.out.get()
    r.ready.set()
    r.seen = p.Ref(sample=1, content=1, geometry=1)
    task = asyncio.create_task(s.perform(r, p.Press(key="enter")))
    order = await s.out.get()
    assert isinstance(order, p.Order)
    pic = picture(order, 2, "NEW")
    assert pic.frame.receipt
    pic.frame.receipt.outcome = "stale"
    s.receive(pic)
    got = await task
    assert got.frame.receipt and got.frame.receipt.outcome == "stale"
    assert r.seen == got.reference()
    assert (r.metrics.confirmed, r.metrics.rejected) == (0, 1)
    assert s.run is r


async def test_unsupported_receipt_keeps_the_task():
    s = session()
    assert s.source
    s.source.background = True
    r = s.start(p.Chat(mode="background", prompt="test"))
    await s.out.get()
    r.ready.set()
    r.seen = p.Ref(sample=1, content=1, geometry=1)
    task = asyncio.create_task(s.perform(r, p.Click(x=500, y=500)))
    order = await s.out.get()
    assert isinstance(order, p.Order)
    pic = picture(order, 2, "NEW")
    assert pic.frame.receipt
    pic.frame.receipt.outcome = "unsupported"
    s.receive(pic)
    got = await task
    assert got.frame.receipt and got.frame.receipt.outcome == "unsupported"
    assert r.seen == got.reference()
    assert (r.metrics.confirmed, r.metrics.rejected) == (0, 1)
    assert s.run is r


async def test_background_requires_support_and_limits_tools():
    from app.agent import Limits, tools

    chat = p.Chat(mode="background", prompt="Open Calculator and click seven")
    s = session()
    with pytest.raises(Halt, match="Background requires"):
        s.start(chat)
    assert s.run is None and s.out.empty()
    assert s.source
    s.source.background = True
    r = s.start(chat)
    start = await s.out.get()
    assert isinstance(start, p.Start) and start.mode == "background"
    r.ready.set()
    actions = {t.tool_name: t for t in tools(s, r, Limits(r, 5))}
    assert set(actions) == {
        "observe_window",
        "open_app",
        "click",
        "type_text",
        "press_key",
    }

    for index, action in enumerate(
        [p.OpenApp(app="Calculator"), p.Click(x=300, y=400)], 1
    ):
        r.used = False
        sending = asyncio.create_task(s.perform(r, action))
        order = await asyncio.wait_for(s.out.get(), 1)
        assert isinstance(order, p.Order) and order.action == action
        assert order.reference == r.seen
        s.receive(picture(order, index, "TEST"))
        await sending
    assert r.metrics.confirmed == 2

    for blocked in (p.OpenApp(app="Other"), p.Press(key="delete"), p.Scroll(amount=1)):
        r.used = False
        with pytest.raises(Halt):
            await s.perform(r, blocked)
        assert s.out.empty()
    s.receive(p.Status(v=1, type="status", session_id="s", run_id=r.id, state="denied"))
    assert s.state == "paused"
    events = []
    while not r.events.empty():
        events.append(r.events.get_nowait())
    assert "Background action unavailable" in events[-1]["reason"]


async def test_background_open_without_visible_window_pauses():
    s = session()
    assert s.source
    s.source.background = True
    r = s.start(p.Chat(mode="background", prompt="Open Calculator"))
    await s.out.get()
    r.ready.set()
    opening = asyncio.create_task(s.perform(r, p.OpenApp(app="Calculator")))
    order = await asyncio.wait_for(s.out.get(), 1)
    assert isinstance(order, p.Order)
    s.receive(p.Status(v=1, type="status", session_id="s", run_id=r.id, state="denied"))
    with pytest.raises(asyncio.CancelledError):
        await opening
    assert isinstance(await s.out.get(), p.Finish)
    assert s.out.empty()
    while not r.events.empty():
        event = r.events.get_nowait()
        if event["type"] == "end":
            assert event["state"] == "paused"
            assert "current desktop" in event["reason"]
            return
    pytest.fail("No pause message")


@pytest.mark.parametrize("mode", ["control", "background"])
async def test_calculator_to_textedit_uses_the_new_window_for_click_and_text(mode):
    s = session()
    assert s.source
    s.source.apps.append("TextEdit")
    s.source.background = True
    r = s.start(p.Chat(mode=mode, prompt="Calculate and document the result"))
    await s.out.get()
    r.ready.set()
    sequence = [
        (p.OpenApp(app="Calculator"), "5 + 2"),
        (p.Click(x=850, y=900), "7"),
        (p.OpenApp(app="TextEdit"), "Blank editor"),
        (p.Click(x=500, y=500), "Blank editor"),
        (p.TypeText(text="5 + 2 = 7"), "5 + 2 = 7"),
    ]
    for sample, (action, label) in enumerate(sequence, 1):
        r.used = False
        sending = asyncio.create_task(s.perform(r, action))
        order = await asyncio.wait_for(s.out.get(), 1)
        assert isinstance(order, p.Order)
        if isinstance(action, p.OpenApp):
            assert order.reference is None
        else:
            assert order.reference and order.reference.sample == sample - 1
            assert order.reference.geometry == (2 if sample > 3 else 1)
        image = picture(order, sample, label)
        image.frame.geometry = 2 if sample >= 3 else 1
        if sample == 4:
            assert image.frame.receipt
            image.frame.receipt.outcome = "unchanged"
        s.receive(image)
        await sending
    assert r.metrics.confirmed == len(sequence)
    assert r.metrics.rejected == 0


async def test_background_arrow_tool_sends_one_move_per_observation():
    from app.agent import Limits, tools

    s = session()
    assert s.source
    s.source.apps = ["Safari"]
    s.source.background = True
    r = s.start(p.Chat(mode="background", prompt="Use the arrow keys"))
    await s.out.get()
    r.ready.set()
    r.seen = p.Ref(sample=1, content=1, geometry=1)
    actions = {t.tool_name: t for t in tools(s, r, Limits(r, 10))}
    press = actions["press_key"]
    schema = press.tool_spec["inputSchema"]["json"]["properties"]["key"]
    assert set(schema["enum"]) == {"enter", "up", "down", "left", "right"}
    moves: tuple[p.BackgroundKey, ...] = ("up", "left", "down", "right")
    for sample, key in enumerate(moves, 2):
        r.used = False
        sending = asyncio.create_task(press(key=key))
        order = await asyncio.wait_for(s.out.get(), 1)
        assert isinstance(order, p.Order) and order.action == p.Press(key=key)
        assert order.reference and order.reference.sample == sample - 1
        s.receive(picture(order, sample, "NEXT MOVE"))
        assert (await sending)["status"] == "success"
        assert (await press(key=key))["status"] == "error"
        assert s.out.empty()
    assert r.metrics.confirmed == 4


async def test_arrows_command_only_allows_observations_and_direction_keys():
    from app.agent import Limits, tools

    s = session()
    assert s.source
    s.source.apps = ["Safari"]
    s.source.background = True
    chat = p.Chat(mode="background", prompt="/arrows Play two moves")
    with pytest.raises(Halt, match="Open Safari"):
        s.start(chat)
    s.latest = picture(p.Order.model_validate_json(fixture("click")), 1, "BOARD")
    for mode in ("observe", "control"):
        with pytest.raises(Halt, match="Background"):
            s.start(p.Chat(mode=mode, prompt=chat.prompt))
    with pytest.raises(Halt, match="instruction"):
        s.start(p.Chat(mode="background", prompt="/arrows "))
    assert s.out.empty()
    r = s.start(chat)
    assert r.prompt == "Play two moves"
    await s.out.get()
    r.ready.set()
    actions = {t.tool_name: t for t in tools(s, r, Limits(r, 10))}
    assert set(actions) == {"observe_window", "press_key"}
    schema = actions["press_key"].tool_spec["inputSchema"]["json"]["properties"]["key"]
    assert set(schema["enum"]) == {"left", "right", "up", "down"}

    for sample, (tool, args, expected) in enumerate(
        [
            ("observe_window", {}, p.Observe()),
            ("press_key", {"key": "left"}, p.Press(key="left")),
            ("press_key", {"key": "down"}, p.Press(key="down")),
        ],
        2,
    ):
        r.used = False
        sending = asyncio.create_task(actions[tool](**args))
        order = await asyncio.wait_for(s.out.get(), 1)
        assert isinstance(order, p.Order) and order.action == expected
        if sample > 2:
            assert order.reference and order.reference.sample == sample - 1
        s.receive(picture(order, sample, "BOARD"))
        assert (await sending)["status"] == "success"
    events = [r.events.get_nowait() for _ in range(r.events.qsize())]
    assert [e["direction"] for e in events if "direction" in e] == [
        "left",
        "left",
        "down",
        "down",
    ]
    for action in [
        p.Click(x=300, y=400),
        p.Press(key="enter"),
        p.TypeText(text="test"),
        p.OpenApp(app="Safari"),
    ]:
        r.used = False
        with pytest.raises(Halt, match="Not allowed"):
            await s.perform(r, action)
        assert s.out.empty()


def test_history_is_bounded_and_only_completed_answers_are_kept():
    s = session()

    def finish(chat_id, text, state="completed"):
        r = s.start(p.Chat(mode="observe", chat_id=chat_id, prompt=text))
        s.out.get_nowait()
        r.seen = p.Ref(sample=1, content=1, geometry=1)
        s.end(r, state, answer="x" * 2500 + text)
        s.out.get_nowait()

    for n in range(7):
        finish("first", str(n))
    for state in ("cancelled", "paused", "error"):
        finish("first", "partial", state)
    assert [prompt for prompt, _ in s.history["first"]] == list("123456")
    assert s.history["first"][-1][1] == "x" * 1999 + "6"
    for i in range(8):
        finish(str(i), "test")
    assert len(s.history) == 8
    assert "first" not in s.history


@pytest.mark.parametrize("outcome", ["recover", "repeat", "limit"])
async def test_control_recovers_from_an_unchanged_form_or_pauses_with_context(outcome):
    s = session()
    r = s.start(p.Chat(mode="control", prompt="Play chess as White"))
    await s.out.get()
    r.ready.set()

    async def perform(action, result):
        r.used = False
        sending = asyncio.create_task(s.perform(r, action))
        order = await asyncio.wait_for(s.out.get(), 1)
        assert isinstance(order, p.Order)
        pic = picture(order, r.seen.sample + 1 if r.seen else 1, "BOARD")
        assert pic.frame.receipt
        pic.frame.receipt.outcome = result
        pic.frame.content = 2 if result == "changed" else 1
        s.receive(pic)
        await sending

    field = p.Click(x=725, y=768)
    submit = p.Click(x=946, y=768)
    await perform(p.Observe(), "observed")
    for action in (field, p.TypeText(text="e4"), submit):
        await perform(action, "unchanged")
    await perform(p.Observe(), "observed")
    assert r.idle == 3
    assert r.blocked(p.TypeText(text="e4"))
    assert r.blocked(p.Press(key="enter"))
    if outcome == "recover":
        await perform(p.Click(x=300, y=595), "changed")
        assert r.idle == 0 and not r.tried
        await perform(p.Click(x=300, y=454), "changed")
        assert r.metrics.confirmed == 5
        return

    if outcome == "limit":
        await perform(p.Click(x=300, y=595), "unchanged")
        await perform(p.Click(x=400, y=595), "unchanged")
    r.used = False
    with pytest.raises(Halt, match="No visible change") as exc:
        await s.perform(r, submit if outcome == "repeat" else p.Click(x=500, y=595))
    assert s.out.empty()
    s.end(r, "error", str(exc.value))
    assert s.state == "paused"
    assert isinstance(await s.out.get(), p.Finish)
    goal, note = s.history["default"][-1]
    assert goal == "Play chess as White"
    assert "unverified" in note
    assert "e4" not in note
    follow_up = s.start(p.Chat(mode="control", prompt="continue"))
    assert follow_up.seen is None and not follow_up.tried
