"""Run a real Strands loop against an in-memory model and a socket desktop."""

import asyncio
import json
import socket
from contextlib import asynccontextmanager

import httpx
import pytest
import uvicorn
import websockets
from pydantic import SecretStr
from strands.models import Model

from app import protocol as p
from app.main import WEB, Settings, create
from tests.smoke import picture


class Scripted(Model):
    def __init__(self):
        self.images = []
        self.initial_messages = []
        self.reply = "Read new image."
        self.batch = False
        self.thinking = asyncio.Event()
        self.resume = asyncio.Event()

    def get_config(self):
        return {"model_id": "test-only"}

    def update_config(self, **kwargs):
        raise AssertionError

    async def structured_output(self, *args, **kwargs):
        raise AssertionError
        yield

    async def stream(self, messages, *args, **kwargs):
        if not self.images:
            self.initial_messages = [(m["role"], m["content"]) for m in messages]
        self.images.append(
            [
                b["image"]["source"]["bytes"]
                for m in messages
                for part in m["content"]
                for b in part.get("toolResult", {}).get("content", [])
                if "image" in b
            ]
        )
        turn = len(self.images)
        if turn == 2:
            self.thinking.set()
            await self.resume.wait()
        yield {"messageStart": {"role": "assistant"}}
        if turn <= 2:
            name = "observe_window" if turn == 1 else "click"
            yield {
                "contentBlockStart": {
                    "contentBlockIndex": 0,
                    "start": {"toolUse": {"name": name, "toolUseId": str(turn)}},
                }
            }
            delta = {"toolUse": {"input": "{}" if turn == 1 else '{"x":300,"y":400}'}}
        else:
            delta = {"text": self.reply}
        yield {"contentBlockDelta": {"contentBlockIndex": 0, "delta": delta}}
        yield {"contentBlockStop": {"contentBlockIndex": 0}}
        if turn == 2 and self.batch:
            yield {
                "contentBlockStart": {
                    "contentBlockIndex": 1,
                    "start": {"toolUse": {"name": "click", "toolUseId": "extra"}},
                }
            }
            yield {"contentBlockDelta": {"contentBlockIndex": 1, "delta": delta}}
            yield {"contentBlockStop": {"contentBlockIndex": 1}}
        yield {"messageStop": {"stopReason": "tool_use" if turn <= 2 else "end_turn"}}
        yield {
            "metadata": {
                "usage": {"inputTokens": 10, "outputTokens": 5, "totalTokens": 15},
                "metrics": {"latencyMs": 1},
            }
        }


@asynccontextmanager
async def server(model):
    cfg = Settings(
        web_secret=SecretStr("w" * 32),
        desktop_secret=SecretStr("d" * 32),
        aws_region="test",
        model_id="test",
    )
    srv = uvicorn.Server(
        uvicorn.Config(
            create(cfg, lambda: model), log_level="error", ws="websockets-sansio"
        )
    )
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        job = asyncio.create_task(srv.serve(sockets=[sock]))
        try:
            while not srv.started:
                await asyncio.sleep(0.01)
            async with (
                httpx.AsyncClient(
                    base_url=f"http://127.0.0.1:{port}",
                    trust_env=False,
                    headers={
                        "Host": WEB,
                        "Origin": "http://" + WEB,
                        "Authorization": "Bearer " + "w" * 32,
                    },
                ) as client,
                websockets.connect(
                    "ws://127.0.0.1:8765/api/desktop", port=port, proxy=None
                ) as ws,
            ):
                await ws.send(
                    json.dumps(
                        {
                            "v": 1,
                            "type": "hello",
                            "secret": "d" * 32,
                            "session_id": "s",
                            "control": True,
                            "background": True,
                        }
                    )
                )
                assert p.Paired.model_validate_json(await ws.recv()) == p.Paired(
                    v=1, session_id="s"
                )
                yield client, ws
        finally:
            srv.should_exit = True
            await job


@pytest.mark.parametrize(
    "case",
    ["success", "background", "batch", "stale", "recover", "cancel", "disconnect"],
)
async def test_loop(case):
    model = Scripted()
    model.batch = case == "batch"
    async with asyncio.timeout(10), server(model) as (client, ws):
        assert (
            await client.post("/api/stop", headers={"Origin": "http://bad.invalid"})
        ).status_code == 403
        assert (
            await client.post(
                "/api/stop", headers={"Authorization": "Bearer " + "d" * 32}
            )
        ).status_code == 403
        assert not model.images
        # A shared window streams previews before any task starts.
        seed = picture(
            p.Order(
                v=1,
                session_id="s",
                run_id="seed",
                action_id="seed",
                reference=None,
                action=p.Observe(),
            ),
            0,
            "SEED",
        )

        async def send_frame(pic, receipt=None):
            frame = pic.frame.model_copy(update={"receipt": receipt})
            header = frame.model_dump_json().encode()
            await ws.send(len(header).to_bytes(4, "big") + header + pic.jpeg())

        await send_frame(seed)
        await asyncio.sleep(0.2)
        mode = "background" if case in ("background", "recover") else "control"
        post = asyncio.create_task(
            client.post("/api/chat", json={"prompt": "test", "mode": mode})
        )
        start = p.Start.model_validate_json(await ws.recv())
        assert start.mode == mode

        def status(state):
            return json.dumps(
                {
                    "type": "status",
                    "v": 1,
                    "state": state,
                    "session_id": "s",
                    "run_id": start.run_id,
                }
            )

        await ws.send(status("ready"))
        observe = p.Order.model_validate_json(await ws.recv())
        initial = picture(observe, 1, "INITIAL")
        await ws.send(initial.packet)
        await model.thinking.wait()
        assert model.images == [[], [initial.jpeg()]]
        if case == "cancel":
            assert (await client.post("/api/stop")).status_code == 200
            model.resume.set()
        elif case == "disconnect":
            await ws.close()
        else:
            if case in ("stale", "recover"):
                await send_frame(picture(observe, 2, "NEW"))
                await asyncio.sleep(0.05)
            model.resume.set()
            action = p.Order.model_validate_json(await ws.recv())
            assert action.reference == initial.reference()
            assert action.action == p.Click(x=300, y=400)
            if case == "stale":
                await ws.send(status("stale"))
            elif case == "recover":
                # The pre-action capture is sent once, with the stale receipt.
                result = picture(action, 3, "CURRENT")
                receipt = result.frame.receipt
                assert receipt
                await send_frame(
                    result, receipt.model_copy(update={"outcome": "stale"})
                )
                await send_frame(picture(action, 4, "LATER"))
            else:
                result = picture(action, 3, "RESULT")
                await ws.send(result.packet)
        if case != "disconnect":
            assert p.Finish.model_validate_json(await ws.recv()).run_id == start.run_id
        response = await post
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line]
        end = events[-1]
        assert (
            end["state"]
            == {
                "success": "completed",
                "background": "completed",
                "batch": "completed",
                "cancel": "cancelled",
                "stale": "paused",
                "recover": "completed",
                "disconnect": "error",
            }[case]
        ), events
        if case in ("success", "background", "batch", "recover"):
            assert end["metrics"]["rejected"] == int(model.batch or case == "recover")
            assert end["metrics"]["calls"] == 3
            assert model.images[2] == [result.jpeg()]
            assert end["metrics"]["confirmed"] == int(case != "recover")
            assert any(e.get("text") == "Read new image." for e in events)
        else:
            assert end["metrics"]["confirmed"] == 0


async def test_pairing_errors_do_not_disconnect_existing_client():
    async with asyncio.timeout(10), server(Scripted()) as (client, ws):
        for secret, expected in [("w" * 32, 4401), ("d" * 32, 4409)]:
            async with websockets.connect(
                "ws://127.0.0.1:8765/api/desktop", port=ws.remote_address[1], proxy=None
            ) as other:
                msg = p.Hello(
                    v=1,
                    type="hello",
                    session_id="another",
                    control=False,
                    secret=secret,
                )
                await other.send(msg.model_dump_json())
                await other.wait_closed()
                assert other.close_code == expected
        post = asyncio.create_task(
            client.post("/api/chat", json={"prompt": "test", "mode": "control"})
        )
        assert p.Start.model_validate_json(await ws.recv()).session_id == "s"
        await client.post("/api/stop")
        assert (await post).status_code == 200


class Talker(Scripted):
    async def stream(self, messages, *args, **kwargs):
        yield {"messageStart": {"role": "assistant"}}
        yield {
            "contentBlockDelta": {
                "contentBlockIndex": 0,
                "delta": {"text": "No puedo abrir eso."},
            }
        }
        yield {"contentBlockStop": {"contentBlockIndex": 0}}
        yield {"messageStop": {"stopReason": "end_turn"}}
        yield {
            "metadata": {
                "usage": {"inputTokens": 1, "outputTokens": 1, "totalTokens": 2},
                "metrics": {"latencyMs": 1},
            }
        }


async def test_text_without_observation_is_only_an_error_reason():
    from app.agent import execute
    from app.session import Session

    s = Session()
    s.connect(p.Hello(v=1, type="hello", session_id="s", secret="t", control=True))
    r = s.start(p.Chat(mode="control", prompt="open it"))
    r.ready.set()
    await execute(s, r, lambda: Talker())
    events = []
    while not r.events.empty():
        events.append(r.events.get_nowait())
    assert not [e for e in events if e["type"] == "delta"]
    end = events[-1]
    assert end["state"] == "error"
    assert "No observation received" in end["reason"]
    assert "No puedo abrir eso." in end["reason"]
    assert not s.history


async def test_follow_up_gets_text_pairs_but_needs_a_new_image():
    from app.agent import execute
    from app.session import Session

    s = Session()
    s.connect(
        p.Hello(
            v=1, type="hello", session_id="s", secret="t", control=True, background=True
        )
    )
    seed = p.Order(
        v=1,
        session_id="s",
        run_id="seed",
        action_id="seed",
        reference=None,
        action=p.Observe(),
    )
    s.latest = picture(seed, 1, "BOARD")

    async def turn(chat_id, prompt, reply):
        model = Scripted()
        model.resume.set()
        model.reply = reply
        r = s.start(p.Chat(mode="background", chat_id=chat_id, prompt=prompt))
        assert not r.seen
        assert isinstance(await s.out.get(), p.Start)
        r.ready.set()
        async with asyncio.timeout(5):
            task = asyncio.create_task(execute(s, r, lambda: model))
            for kind in ("observe", "click"):
                order = await s.out.get()
                assert isinstance(order, p.Order) and order.action.kind == kind
                assert s.latest
                if kind == "click":
                    assert order.reference == s.latest.reference()
                else:
                    assert order.reference is None
                s.receive(picture(order, s.latest.frame.sample + 1, kind))
            await task
            assert s.state == "completed"
            assert isinstance(await s.out.get(), p.Finish)
        assert model.images[0] == []
        return model.initial_messages

    question = "Play chess as White"
    answer = "I played Nf3. Should I continue?"
    await turn("board", question, answer)
    assert await turn("another-tab", "test", "OK") == [("user", [{"text": "test"}])]
    assert await turn("board", "sí", "I played d4.") == [
        ("user", [{"text": question}]),
        ("assistant", [{"text": answer}]),
        ("user", [{"text": "sí"}]),
    ]
    s.disconnect()
    assert not s.history
