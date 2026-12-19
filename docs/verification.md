# Verification

## Automated checks

From the repository root in a POSIX shell, or run the commands inside each directory in a native tools terminal.

```sh
(cd desktop && cargo fmt --check && cargo clippy --locked --all-targets -- -D warnings && cargo test --locked && cargo build --locked --release)
(cd backend && uv sync --frozen && uv run ruff format --check . ../run.py && uv run ruff check . ../run.py && uv run ty check . ../run.py && uv run pytest -q)
(cd frontend && pnpm install --frozen-lockfile && pnpm lint && pnpm test && pnpm build)
docker compose config --quiet
```

The Python integration test starts a real loopback Uvicorn server, WebSocket, HTTP chat, SSE and Strands agent. Only the model and desktop are test doubles. It checks pairing confirmation, wrong codes and busy sessions. It exercises success, a proposed batch, stale content, cancellation during inference and disconnect. Unit tests cover shared fixtures, image validation, timeout, late replies and exclusion. Rust tests use a spy to assert that rejected inputs are never dispatched. Browser unit tests cover binary URL replacement, connection state, split SSE, errors and Stop.

For a **paid** Bedrock check with synthetic images, set the backend AWS variables as in the [setup guide](setup.md) and run `cd backend && uv run --frozen python -m tests.smoke`. This explicitly simulates the desktop. It checks the observation, click coordinates and reading the second image. It cannot certify native control.

## Interactive acceptance checklist

Use only an empty disposable test app on an unlocked desktop. Follow the [startup instructions](setup.md). Never test on a personal window. Check Ctrl+Alt+X before the first task and restart the client. If the shortcut is unavailable, stay in observation mode.

1. On macOS use basic Calculator and a new unsaved TextEdit document. On Windows use standard Calculator and a blank Notepad window. Disable any restored history, saved tabs or unrelated documents. Verify the preview contains only the selected app. Partially cover it and confirm the covering window never appears in the image.
2. Enter a test number manually, ask for a reading, change one digit and ask again. Leave it static for several seconds. The capture counter should rise while the preview send count stays nearly constant. No model invocation should occur during idle streaming.
3. Clear the display. Close Calculator, select **Control** and send “Open Calculator and multiply 137 by 24. Click the buttons and read the result from the display.” The agent must open it itself. Check each requested click against a receipt, the changing display and the final reply after the final receipt. Expect 3288. Repeat with 46 multiplied by 13, expecting 598. Try another position or monitor. Operands and expected results belong only to the tests.
4. During another Control task, change focus during inference. Expect pause or disconnect and no further events. Repeat with web Stop, local shortcut and Ctrl+C. Ask for an application outside `ALLOWED_APPS` and check that nothing opens. Try moving, resizing, covering and minimizing the window. A previous reference must not authorize input on a changed target. Never automatically repeat an input after an uncertain result.
5. In **Control** with `ALLOWED_APPS=Calculator,TextEdit` try “Type Hello from the desktop agent in the focused editor and verify the text.” In a second blank document try “Type ¡Hola, café! and verify the text.” Check exact characters and discard documents. Verify the small key allowlist and scrolling on expendable content if needed.
6. With a disposable Safari profile and no personal tabs, run the client with `ALLOWED_APPS=Safari`. Ask the agent to navigate to a local test page with a known title. Check that the address stays in the field for several blinks without repeated `stale` receipts. Expect a single executed `press_key` for Enter and confirm the page title. An actual edit or focus loss before Enter must block the input.

### Calculator to TextEdit on macOS

1. Start with TextEdit closed. Allow Calculator and TextEdit. Run the [two-app task](setup.md#try-it) in both **Control** and **Background**.
2. Verify that the second `open_app` returns the blank editor. The file chooser must never appear in the preview. Check that the subsequent click and text entry target the same window and the document shows `5 + 2 = 7`.
3. Repeat with that document still open. Check that the original remains untouched and the agent writes in a fresh document. Discard both test documents without saving.

### Background control on macOS

Keep a separate window in front on the same desktop and cover the target. Select **Background**. Verify that clicks, text and confirmation never reach the covering window. Check its focus after each action.

1. Open a disposable Calculator and click a digit. Compare the display with the preview.
2. Select a blank TextEdit document. Click its text area and type “Window Lab ¡Sí!”. Verify the exact text. Discard the document.
3. In a disposable Safari window, navigate between two local test URLs. Verify a request for the destination and check the new image. A reload of the initial page counts as a failure.
4. Cancel a pending task and check that no new events arrive. Try an unsupported control and verify that the task pauses. Switching back to Control must require an explicit new task.
5. On a local Safari test page that logs keydown events, cover Safari with another app. Send up, left, down and right one turn at a time. Expect exactly four arrow events in order and no focus change. A different main window must block delivery. Confirm that Backspace and Delete are unavailable in Background mode.
6. With a landscape window, animate only the sidebars and bottom banner. An arrow that leaves the center unchanged should return `unchanged`. Change the center during inference and expect a single `stale` image and no key event. Check that the next turn can use the updated image on the same connection.

### Conversation continuity

An integration test checked that a follow-up received the previous question and final answer, with no tool blocks or images from the previous request. Another chat ID started empty and disconnect cleared the histories. In a separate Bedrock Sonnet 5.5 test with a fictional chess exchange, replying “si” led to an observation and a click proposal referencing the new sample. The test stopped before any desktop input.

### Chess input and recovery

On chess.gunnie.nl, a local Control test used the native helper restricted to a new Safari window. The move field displayed `e4`. Enter did not visibly play the move. Clicking Add produced `1. e4 e5` on the board and move list. The live test used no Bedrock calls.

Session tests simulated an unchanged field click, text insertion and submit click. A different target could make progress. Repeated targets and the sixth unchanged input were blocked. With a simulated pause and fictional screen, Sonnet 5.5 responded to “continua” by observing the current window and proposing a click on the new sample.

### Live Safari arrow check

On play2048.co, a local test connected the Python session to a release build of the Rust client with a test port and a native helper restricted to the new Safari window. The test supplied directions locally without Bedrock. At 1462 × 947 and 961 × 1005, four consecutive arrows per size returned `changed`. Image comparisons confirmed changes inside the board after all eight moves despite animated ads. An earlier run had one `stale` result during a browser toolbar transition. Two windows with identical bounds also produced a native denial.

### Local regression check with synthetic frames

With the `/arrows` prefix and a synthetic Safari image showing two tiles, a zero score and a New Game label, Bedrock Sonnet 5.5 requested an observation, then one left arrow. The model finished after receiving the simulated result. This checks tool selection only. No live website received input.

A loopback test connected the Rust client to the Python session with a simulated window helper and scripted actions. A center change blocked one arrow. The next four arrows reached the helper exactly once each while both sidebars and the footer animated. Three returned `changed` and one returned `unchanged`. All 28 received samples were strictly increasing. This check did not use live Safari or Bedrock.

## Results recorded on macOS 26.7.3 arm64

The click and type trials below predate the open_app protocol and the removal of the local approval shortcut.

The native trials used the release Rust client, Swift helper, actual FastAPI chat endpoint, Strands 1.70.0 and Bedrock `eu.anthropic.claude-sonnet-5-5` in eu-central-1. A local harness selected only newly opened test windows, supplied the terminal challenge after explicit authorization and consumed SSE. Those trials preceded the move from a terminal challenge to a shortcut. Browser interaction was checked separately. No screenshots were retained.

| Native trial | Evidence |
| --- | --- |
| Temporary AppKit button | Initial label read correctly. One click changed ORANGE to VIOLET. The model reported the new label. |
| Basic Calculator, 137 × 24 | Report contained 3288. Seven changed click receipts, final sample 142, one extra proposal skipped, nine model calls, 14,021 ms. |
| Basic Calculator, 46 × 13 | Report contained 598. Seven confirmed clicks including one unchanged clear, final sample 152, one extra proposal skipped, nine model calls, 15,066 ms. |
| Empty unsaved native NSTextView | Separate runs verified both strings above against actual editor content. One type_text receipt and three model calls each. |
| Second temporary window took focus after observation | Paused with zero confirmed inputs. Moving to another Space also caused a safe disconnect in earlier trials. |
| Control mode, Calculator closed, `open_app` (macOS, Sonnet 5.5) | The agent opened Calculator and read 9 for 5 + 4 and 42 for 7 × 6, with `opened` and `changed` receipts. A first attempt on a cold start returned `stale` and was not diagnosed. A request for TextEdit outside the allowlist opened nothing. |

An earlier run stopped on batched tool calls. The agent now skips remaining proposals and checks the image before continuing. That path has a regression test. The paid synthetic check passed with both Sonnet 5.5 and `eu.anthropic.claude-sonnet-4-6`. No Windows or other model results are inferred from these trials.

- Rust format, Clippy, release build and 12 tests passed locally. Regression tests cover focus, interrupted captures, stale clicks and one-task approval. A macOS probe registered both shortcuts and delivered synthetic Carbon events locally with simulated focus. It verified single-use approval and rejection of old events. Python Ruff, ty and 10 tests passed. Frontend Biome, 4 tests, strict TypeScript and Vite production build passed.
- A headless Chromium check used the real Vite proxy and API with test doubles. It verified pairing, preview decoding, chat completion and narrow viewport width. Docker Compose configuration, both image builds with a trusted CA bundle, browser and desktop sockets, unbuffered chat and Stop were checked locally without AWS credentials in Docker.
- [GitHub Actions](https://github.com/gonzalo123/window-lab/actions/runs/50493204358) passed formatting, Clippy, Rust tests and release builds on macOS and Windows. These checks do not interact with desktop applications.
- Pending checks include the Windows interactive run after the helper supports `open_app`, combined browser plus native Bedrock demo, manual single-digit change on Calculator, relocation across monitors, physical approval and emergency shortcuts, editing keys and scroll. Native CI compiles and tests without desktop interaction when run. No cloud resources or permissions are provisioned.
