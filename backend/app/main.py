import asyncio
import json
import logging
import secrets
from collections.abc import Callable
from contextlib import suppress

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings
from strands.models import Model

from . import protocol as p
from .agent import bedrock, execute
from .session import Halt, Picture, Session

WEB = "127.0.0.1:5173"
LOCAL = "127.0.0.1:8765"


class Settings(BaseSettings):
    web_secret: SecretStr = Field(min_length=24)
    desktop_secret: SecretStr = Field(min_length=24)
    aws_region: str = Field(min_length=1)
    model_id: str = Field(min_length=1)
    max_actions: int = Field(default=50, ge=1, le=50)
    max_calls: int = Field(default=100, ge=1, le=100)
    task_seconds: int = Field(default=300, ge=1, le=300)


def valid(value: str, secret: SecretStr) -> bool:
    return value.isascii() and secrets.compare_digest(value, secret.get_secret_value())


def create(
    settings: Settings | None = None, factory: Callable[[], Model] | None = None
) -> FastAPI:
    cfg = settings or Settings()
    if cfg.web_secret == cfg.desktop_secret:
        raise ValueError("Use separate pairing codes.")
    logging.getLogger("strands").setLevel(logging.CRITICAL)
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    session = Session(cfg.max_actions)
    make = factory or (lambda: bedrock(cfg.aws_region, cfg.model_id))

    @app.middleware("http")
    async def protect(req: Request, next_handler):
        headers = req.headers
        if (
            headers.get("host") != WEB
            or headers.get("origin") != "http://" + WEB
            or not valid(
                headers.get("authorization", "").removeprefix("Bearer "), cfg.web_secret
            )
        ):
            return JSONResponse({"detail": "Pair again."}, 403)
        if (
            not headers.get("content-length", "0").isdigit()
            or int(headers.get("content-length", "0")) > 16384
        ):
            return JSONResponse({"detail": "Request too large."}, 413)
        return await next_handler(req)

    @app.post("/api/stop")
    async def stop():
        if session.run:
            session.end(session.run, "cancelled", "Stopped.")
        return {"stopped": True}

    @app.post("/api/chat")
    async def chat(body: p.Chat):
        try:
            r = session.start(body)
        except Halt as e:
            raise HTTPException(409, str(e)) from None

        async def stream():
            r.task = asyncio.create_task(
                execute(session, r, make, cfg.max_calls, cfg.task_seconds)
            )
            try:
                while True:
                    event = await r.events.get()
                    yield "data: " + json.dumps(event) + "\n\n"
                    if event["type"] == "end":
                        return
            finally:
                session.end(r, "cancelled", "Chat disconnected.")

        return StreamingResponse(
            stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @app.websocket("/api/desktop")
    async def desktop(ws: WebSocket):
        if ws.headers.get("host") != LOCAL or "origin" in ws.headers:
            await ws.close()
            return
        await ws.accept()
        sender = None
        connected = False
        code = 1000
        try:
            hello = p.Hello.model_validate_json(
                await asyncio.wait_for(ws.receive_text(), 5)
            )
            if not valid(hello.secret, cfg.desktop_secret):
                code = 4401
                return
            if session.source is not None:
                code = 4409
                return
            hello.secret = ""
            session.connect(hello)
            connected = True
            paired = p.Paired(v=1, session_id=hello.session_id)
            await asyncio.wait_for(ws.send_text(paired.model_dump_json()), 2)

            async def send():
                while True:
                    command = await session.out.get()
                    if isinstance(command, p.Order) and (
                        not session.run or command.run_id != session.run.id
                    ):
                        continue
                    await asyncio.wait_for(ws.send_text(command.model_dump_json()), 2)

            sender = asyncio.create_task(send())
            while not sender.done():
                msg = await asyncio.wait_for(ws.receive(), 6)
                if msg["type"] == "websocket.disconnect":
                    break
                if (packet := msg.get("bytes")) is not None:
                    session.receive(
                        Picture(await asyncio.to_thread(p.decode, packet), packet)
                    )
                else:
                    session.receive(p.incoming.validate_json(msg["text"]))
        except TimeoutError:
            code = 4408
        except (ValueError, KeyError, OSError):
            code = 4400
        except WebSocketDisconnect:
            pass
        finally:
            if connected:
                session.disconnect()
            if sender:
                sender.cancel()
                with suppress(asyncio.CancelledError, Exception):
                    await sender
            with suppress(RuntimeError, OSError, WebSocketDisconnect):
                await ws.close(code=code)

    @app.websocket("/api/view")
    async def preview(ws: WebSocket):
        if ws.headers.get("host") != WEB or ws.headers.get("origin") != "http://" + WEB:
            await ws.close()
            return
        await ws.accept()
        try:
            if not valid(await asyncio.wait_for(ws.receive_text(), 5), cfg.web_secret):
                return
            prev = last = None
            while True:
                data = {
                    "type": "source",
                    "connected": session.source is not None,
                    "state": session.state,
                    "marker": session.marker(),
                    "stats": session.stats.model_dump(
                        include={"captured", "transmitted", "bytes"}
                    )
                    if session.stats
                    else None,
                }
                if data != prev:
                    await ws.send_json(data)
                    prev = data
                if session.latest is not last:
                    last = session.latest
                    if last:
                        await ws.send_bytes(last.packet)
                    else:
                        await ws.send_json({"type": "clear"})
                try:
                    await asyncio.wait_for(ws.receive(), 0.05)
                    break
                except TimeoutError:
                    pass
        except (TimeoutError, WebSocketDisconnect, OSError, KeyError):
            pass
        finally:
            with suppress(RuntimeError, OSError, WebSocketDisconnect):
                await ws.close()

    return app
