# Can an AI Agent Control a Desktop App Just by Looking at It?

**Window Lab** · [Gonzalo Ayuso](https://gonzalo123.com/) · [Setup](docs/setup.md) · [Watch the demo](https://gonzalo123.github.io/window-lab/) · [Chess in Safari](https://www.youtube.com/watch?v=kF68iMSoqwA)

It took me 14 seconds and nine calls to Amazon Bedrock to multiply 137 by 24.

I’ve been working on a small optimization.

```python
print(137 * 24)
```

The problem with this version is that it passes the test even if I uninstall Calculator.

A few months ago I [gave a Strands agent an OpenAPI specification](https://gonzalo123.com/2026/08/28/what-if-an-ai-agent-could-build-its-own-api-tools-meta-tooling-with-python-openapi-strands-agents-and-bedrock/) and let it build its own tools. This time I wanted to try the same experiment with a desktop application the agent had never used. What could I give it instead of an OpenAPI file?

A JPEG.

I called the PoC **Window Lab**. A Rust client captures one window and sends the image to a Python backend. A multimodal model on Amazon Bedrock looks at the image and decides where to click, what to type or which key to press. Then it gets another JPEG.

![Gonzalo watches a tiny robot inspect Calculator screenshots after multiplying 137 by 24 in 14 seconds.](docs/assets/window-lab-cover.png)

I made this [animation with Remotion](video/) to show how it works across two applications. In this example the agent uses Calculator to work out the cost of 48 licenses at $125 each and writes the result in TextEdit.

[![Window Lab multiplying 48 by 125 in Calculator](docs/assets/window-lab.gif)](https://gonzalo123.github.io/window-lab/)

[Watch the full 70-second animation with sound](https://gonzalo123.github.io/window-lab/)

## What does a click return?

Back to my 14-second multiplication. Here’s the prompt I used.

> Use the calculator to multiply 137 by 24. Click the buttons with the mouse. Read the result from the display.

If the agent answers `3288`, how do I know it used Calculator?

I wanted to be able to follow the calculation on the display, one digit at a time.

The Python backend runs a Strands agent inside FastAPI. Here’s the tool I wrote for clicking anywhere in the window.

```python
@tool
async def click(x: int, y: int):
    """Click a point normalized horizontally (x) and vertically (y), each 0..1000."""
    return await perform(p.Click(x=x, y=y))
```

The coordinates are relative to the whole window, including the title bar. The model can ask for `click(500, 500)` to click in the middle, regardless of where I put Calculator on my desktop.

The interesting bit is at the end of [`perform`](backend/app/agent.py). The screenshot is part of the return value of the tool.

```python
return {
    "status": "success",
    "content": [
        *note,
        {"text": pic.frame.model_dump_json()},
        {"image": {"format": "jpeg", "source": {"bytes": pic.jpeg()}}},
    ],
}
```

After clicking on the first digit I expect to see a **1** on the display. If I see a **7**, I’d quite like the agent to know about it before it carries on with the multiplication.

```mermaid
sequenceDiagram
    participant M as Model on Bedrock
    participant A as Strands / FastAPI
    participant R as Rust client
    participant W as Calculator
    M-->>A: observe_window()
    A->>R: Request an observation
    R->>W: Capture the window
    W-->>R: Pixels
    R->>A: JPEG over WebSocket
    A->>M: Tool result with window image
    loop One action at a time
        M-->>A: click(x, y)
        A->>R: Click and image reference
        R->>R: Check the window again
        R->>W: Click if still valid
        W-->>R: Updated display
        R-->>A: Receipt and fresh JPEG
        A->>M: Tool result including the image
    end
    M-->>A: Result read from the display
```

I included “Use exactly one tool per turn” in the system prompt. In the [137 × 24 run](docs/verification.md#results-recorded-on-macos-2673-arm64) the model proposed an extra tool call anyway. Apparently we had different interpretations of “exactly”.

The backend ran the first tool and marked the extra one as `skipped`. Seven clicks changed the display, and the agent read `3288` from the last image. That’s where the 14 seconds came from. In that early version I’d already opened Calculator. Today the agent can also call `open_app` with an application from a local allowlist.

## What if I move the window?

Imagine I send the agent a screenshot of Calculator. While Bedrock is deciding where to click, I move the window to the other side of the screen.

If I capture just the window, both screenshots can be identical. My desktop, on the other hand, now has something else where the button used to be.

This reminded me of optimistic locking. When I update a row I can check that I’m still working with the version I read. What’s the equivalent of a version for a window?

Here’s part of an actual [protocol fixture](protocol/fixtures/click.json).

```json
{
  "reference": { "sample": 4, "content": 1, "geometry": 2 },
  "action": { "kind": "click", "x": 350, "y": 720 }
}
```

The Rust client increments `sample` every time it captures the window. At ten captures per second, requiring a match on `sample` alone would give Bedrock about 100 milliseconds to think. So I keep two more counters. `content` tracks significant visual changes and `geometry` tracks changes in the position and dimensions of the window.

The backend attaches the reference of the image the model actually saw. A more recent frame in the React preview has no say in this.

```mermaid
flowchart LR
    A[Before the click] --> B{Same content<br/>and geometry?}
    B -->|No| C[Skip the click]
    C --> D[stale]
    B -->|Yes| E[Check permissions<br/>and send click if allowed]
    E -->|Sent| F{Visible change?}
    F -->|Yes| G[changed]
    F -->|No| H[unchanged]
```

A `stale` click never reached the application. An `unchanged` click did go out. If I can’t tell whether a form was submitted, automatically clicking Submit again seems a particularly bad idea.

There’s a small detail in [the Rust code](desktop/src/control.rs) that I particularly like.

```rust
let Some(r) = self.seen.take() else {
    return Ok(false);
};
```

`take()` leaves the option empty. Even if the window looks exactly the same afterwards, a second click needs another observation.

There’s still a race between the last check and sending a mouse event. For one of the macOS tests I brought a second window to the front while the model was thinking. The task paused. The client sent zero clicks. Probably my favorite result of the PoC.

## Can I keep using my mouse?

On macOS I use ScreenCaptureKit to capture a single window. In **Control** mode the agent uses the mouse and keyboard in the foreground. This is quite entertaining for a while, especially if you happen to need the mouse.

In **Background** mode a Swift helper uses macOS Accessibility to find the control at the coordinates proposed by the model. If it’s a button, the helper can press it while I work in another application. The model sees the pixels. The Accessibility tree stays on the Mac.

There’s a catch. A perfectly visible chess piece may be part of a drawing. As far as Accessibility is concerned, there may be nothing there to press.

## So I asked it to play chess

This is the prompt I used in the video.

```text
Open the following link Safari:
https://chess.gunnie.nl/
and start playing chess.
Play autonomously
```

[![Window Lab running in Background mode beside Safari. The move list shows 1. e4 e6 2. d4 Nf6.](docs/assets/window-lab-chess.jpg)](https://www.youtube.com/watch?v=kF68iMSoqwA)

[Watch the agent play chess in Safari on YouTube](https://www.youtube.com/watch?v=kF68iMSoqwA)

Have a look at the log on the left. Sample `#169` says `click · unchanged`. The next one, `#186`, says `type_text · changed`. A text field can be ready to accept input even if it looks exactly as it did before the click.

Now look at the bottom right corner of Safari. There’s a little field called **Type a move** and an **Add** button.

I gave the agent a hint in the [Background system prompt](backend/app/agent.py) to use that field. It still has to read the position, decide whose turn it is, choose a move and check the reply. There’s no chess API in Window Lab.

In a [separate test of the native client](docs/verification.md#chess-input-and-recovery), without Bedrock, I typed `e4` and pressed Enter. The field contained `e4`. The pawn was still on e2. I clicked **Add** and the move list showed `1. e4 e5`.

That little text field is a very good example of why I wanted a screenshot after each action. I could verify that I’d typed a perfectly legal move and still be waiting for my opponent to reply to a move I’d never played.

## Where would I use it?

I’d like to try this with one of those desktop applications where the only integration documentation available is a colleague saying “Let me share my screen”.

Suppose I ask the agent to change a customer’s delivery address. I can see the new address in the form. I can even see a message saying “Saved”. What would my colleague do if I asked them to make sure? Close the form, open the customer again and read the address back to me.

That’s the bit I’d put in the acceptance test.

I’ve only verified the full demo on **macOS**. The Windows adapter still expects me to select a window by hand. The Rust client now asks the adapter to open an application, so that part of the Windows integration is still pending.

I use disposable data. The prompt and the window images used for inference go to Bedrock, and an allowed application can act without asking me to approve each click. There’s more detail in the [setup notes](docs/setup.md) and the [wire protocol](docs/protocol.md).

For years, whenever someone asked me to integrate two applications, my first question was always the same.

“Do you have an API?”

I still think it’s a good first question. But I now have a rather entertaining plan B.
