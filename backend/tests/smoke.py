"""Explicit paid Bedrock smoke test with a synthetic window, no desktop input."""

import asyncio
import os
from io import BytesIO

from PIL import Image, ImageDraw

from app import protocol as p
from app.agent import bedrock, execute
from app.session import Picture, Session


def picture(order: p.Order, sample: int, label: str) -> Picture:
    im = Image.new("RGB", (400, 200), "white")
    ImageDraw.Draw(im).text((200, 100), label, fill="black", font_size=44, anchor="mm")
    out = BytesIO()
    im.save(out, "JPEG")
    f = p.Frame(
        v=1,
        type="frame",
        session_id=order.session_id,
        width=400,
        height=200,
        sample=sample,
        geometry=1,
        content=sample,
        receipt=p.Receipt(
            run_id=order.run_id,
            action_id=order.action_id,
            outcome="observed"
            if order.action.kind == "observe"
            else "opened"
            if order.action.kind == "open_app"
            else "changed",
            elapsed_ms=1,
        ),
    )
    header = f.model_dump_json().encode()
    return Picture(f, len(header).to_bytes(4, "big") + header + out.getvalue())


async def main():
    s = Session()
    s.connect(
        p.Hello(
            v=1,
            type="hello",
            session_id="demo",
            control=True,
            secret="test",
            apps=["Calculator"],
        )
    )
    r = s.start(
        p.Chat(
            mode="control",
            prompt="Click the word START once. Read the new code on screen.",
        )
    )
    await s.out.get()
    r.ready.set()
    r.task = asyncio.create_task(
        execute(
            s,
            r,
            lambda: bedrock(os.environ["AWS_REGION"], os.environ["MODEL_ID"]),
            5,
            60,
        )
    )
    for sample, label in enumerate(["START", "PLUM"], 1):
        order = await asyncio.wait_for(s.out.get(), 65)
        assert isinstance(order, p.Order), r.metrics
        print(order.action)
        if sample == 2:
            assert (
                isinstance(order.action, p.Click)
                and abs(order.action.x - 500) < 150
                and abs(order.action.y - 500) < 120
            )
        s.receive(picture(order, sample, label))
    await r.task
    answer = ""
    while not r.events.empty():
        event = r.events.get_nowait()
        if event["type"] == "delta":
            answer += event["text"]
        if event["type"] == "end":
            print(event)
    assert "PLUM" in answer.upper() and s.state == "completed"
    print("New code read correctly.")


if __name__ == "__main__":
    asyncio.run(main())
