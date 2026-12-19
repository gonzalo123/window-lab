# Window Lab setup and troubleshooting

**Only use disposable test data.** The preview stays on loopback. Chat prompts, tool inputs and the window images used for reasoning leave the computer for Bedrock. In Background and Control modes the agent can open the applications listed in `ALLOWED_APPS` and operate them without any local approval. Inference costs money. Keep secrets and personal windows out of the experiment. Never share terminals, password managers, personal browser sessions, privileged apps or documents you care about. A selected window is not a security sandbox.

## Requirements

- Python 3.12 or 3.13, uv, Node 24, pnpm 11.1.1 and stable Rust with Cargo. Docker Compose can replace the web and backend toolchains. The launcher still needs Python.
- macOS 15+ on Apple Silicon with Xcode command line tools. Grant Screen Recording and Accessibility to the terminal or host app running the client in System Settings → Privacy & Security. Run `cargo run --release --locked -- --permissions` in `desktop` to request access. Restart the host app after granting it.
- Windows 11 x64 24H2+ (not adapted to the application-opening protocol yet, so the Windows helper does not build against this version) with a graphics session, the MSVC Rust toolchain, Visual Studio C++ desktop tools and Windows SDK 10.0.26100 or newer. Run Cargo in an x64 Native Tools command prompt without elevation. Allow Windows Graphics Capture. The helper requires [secondary window exclusion](https://learn.microsoft.com/en-us/uwp/api/windows.graphics.capture.graphicscapturesession.includesecondarywindows?view=winrt-26100).
- A local AWS credential chain with access to a Bedrock model or inference profile supporting streamed Converse, tool use and JPEG images inside tool results. The backend uses the [Strands Bedrock provider](https://strandsagents.com/docs/user-guide/concepts/model-providers/amazon-bedrock/). No cloud provisioning is required.

## Run locally

Start three terminals at the repository root. Set AWS variables only in the first. Replace the sample profile and use a region and model available to you. The launcher reads exported environment variables. See [.env.example](../.env.example) for names.

**1. Start the API.**

```sh
export AWS_PROFILE=my-test-profile
export AWS_REGION=eu-central-1
export MODEL_ID=eu.anthropic.claude-sonnet-5-5
python3 run.py
```

In Windows PowerShell use the following equivalent.

```powershell
$env:AWS_PROFILE = "my-test-profile"
$env:AWS_REGION = "eu-central-1"
$env:MODEL_ID = "eu.anthropic.claude-sonnet-5-5"
py run.py
```

The foreground launcher generates two random pairing codes for this process. Keep that terminal private. Restarting generates new codes. Leave the API on a single worker without reload.

**2. Start the web app.**

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

Open [Window Lab](http://127.0.0.1:5173) and enter the **Web** code. Use this exact numeric host. Requests from other origins are rejected. Vite proxies WebSockets and streaming HTTP and has hot reload disabled. Use one browser tab.

**3. Start the desktop client.** No window needs to be open. The client starts without a target and asks only for the **Desktop** code.

```sh
cd desktop
cargo run --release --locked
```

The agent opens applications itself, but only those named in `ALLOWED_APPS` (comma separated, default `Calculator,TextEdit,Safari`), for example `ALLOWED_APPS=Calculator cargo run --release --locked`. Applications are looked up in `/System/Applications` and `/Applications`. The window of the application it opens becomes the only captured window. Text drawn inside it, including the title bar, can be visible in the image. Never paste either code into the chat.

## Continuing a conversation

Follow up in the same chat with “yes” or “continue” after the agent asks whether to keep going. For example, when playing chess, the agent can use its previous answer to identify the game and check a fresh image for the opponent's move. Use **Background** for a supported Safari page. The `/arrows` command excludes clicks and typing.

The backend sends up to six recent exchanges to Bedrock as text. For a completed task it keeps the prompt and final answer. If the task pauses for lack of visible progress, it keeps the prompt and a note that the outcome is unverified. Inspect the window before asking to continue. Each turn gets new observations, permissions and action limits. **New chat** starts with empty context in **Observe only**. Reloading the page also starts a fresh chat. Disconnecting the desktop or restarting the backend clears all conversation memory.

## Background control on macOS

Select **Background** in the chat and ask “Open Calculator, click 5 + 4 = and read the display.” Keep Window Lab in front. You can cover the target completely. Keep it open on the same desktop and avoid editing the target yourself. Minimized windows and other Spaces are unsupported.

ScreenCaptureKit captures the selected window. The desktop client resolves the agent’s coordinates inside that application and sends Accessibility actions directly to controls in the captured window. It never falls back to global input. An application can still raise its own windows or dialogs.

- Buttons, checkboxes and radio buttons support a press when exposed by the app.
- A click selects a text field for this task. Single-line fields replace their contents. Text areas such as a blank TextEdit document insert at the existing selection, independently of the exact click position.
- Enter requests confirmation on the selected field. For Safari use a disposable profile with a single test window and an explicit destination. Only confirm the address typed in this task.
- In Safari, use the four arrow keys directly on the page. Keep the captured window selected within Safari and leave the address bar and other fields alone. The helper sends a key pair to the Safari process only when its main and focused windows match the capture. A different application can remain in front. The page may scroll if it does not handle arrow keys.
- Unsupported actions pause the task. For scrolling, other keys or apps without suitable controls, inspect the window first and explicitly choose **Control** for a new task. **Observe only** remains the default.

For a keyboard-driven page, try these two messages in **Background**.

1. “Open Safari and go to https://play2048.co. Stop when you see the board.”
2. “/arrows Continue the current game. Make eight legal moves and report the score.”

If the board is already in the preview, start with the second message. The `/arrows` prefix restricts that task to observation and the four arrow keys. The agent cannot click New Game, type, submit or open another app. Each move takes one model turn. The trace shows the direction and result, for example `press_key left · changed`.

Keep the whole board visible. For Background arrows, the client looks for a large square panel and checks that panel and the top strip of the window. Animated sidebars and banners outside the panel can keep playing. Detection depends on visible edges. An overlay on the board or a change to the browser controls can still cause `stale`. The agent and preview still receive the full window. Avoid overlapping Safari windows with identical bounds because Accessibility cannot distinguish them reliably.

## Try it

1. Select **Control** and send “Open the calculator and add 5 plus 4. Click the buttons. Read the result from the display.” The trace shows `open_app · opened`, then the clicks. Check for **9** in the final image. The number alone is insufficient evidence.
2. Select **Observe only** and ask “What number is displayed?” Observe cannot open applications. It reads the window the last Control task opened. Without one it reports that no window is open.
3. With Calculator and TextEdit in `ALLOWED_APPS`, ask “Calculate five plus two in Calculator. Document the operation and the displayed result in TextEdit.” On macOS, opening TextEdit uses an empty unsaved document or creates one through Accessibility. The file chooser never becomes the shared window. To continue editing the current document, ask the agent to use the shared window without reopening TextEdit.

In **Control**, avoid using other applications while a task runs. They can take focus and the task pauses.

**Stop immediately with Ctrl+Alt+X** (Control+Option+X on macOS). The registered global shortcut ends the native helper. Ctrl+C in the terminal also disconnects. The web **Stop** button cancels the run. Losing focus pauses **Control**. Start a new task to continue. An event already submitted to the OS cannot be recalled. Never retry an uncertain input without checking the actual window.

## Docker Compose

Keep the native client on the graphical host. From the root use the AWS CLI to export temporary credentials in a subshell. Use a short-lived role or SSO profile. The example uses a POSIX shell.

```sh
(
  export AWS_REGION=eu-central-1 MODEL_ID=eu.anthropic.claude-sonnet-5-5
  eval "$(aws configure export-credentials --profile my-test-profile --format env)"
  python3 run.py --compose
)
```

Open the same web address and follow step 3. Only the backend service receives AWS variables. Never save credentials in a build context, source file, frontend environment or image. Docker administrators can inspect container environments. Use Ctrl+C and `docker compose down` when done. Renew expired credentials by restarting the stack. Both ports are published only on 127.0.0.1.

For a TLS-inspecting proxy, set `PROXY_CA_FILE` to the absolute path of a trusted PEM bundle containing public roots and your proxy CA before running the Compose launcher. It adds [compose.ca.yaml](../compose.ca.yaml), mounting the bundle as a BuildKit secret and for the runtime AWS client. Keep TLS verification enabled. Configure Docker's network proxy separately if needed and exclude 127.0.0.1 and localhost from proxying. For native tools use the appropriate trust store or `AWS_CA_BUNDLE`, `SSL_CERT_FILE` and `NODE_EXTRA_CA_CERTS` in their respective shells.

## Limits and troubleshooting

- The example environment sets `MAX_ACTIONS` to 20, `MAX_CALLS` to 30 and `TASK_SECONDS` to 120. Lower them for cheaper tests. After three unchanged inputs across different targets, the agent can try up to two new click targets or arrow directions. Repeated attempts at a single target stop after three. Observation streams alone incur no inference calls. There is no automatic model fallback.
- The client accepts `CAPTURE_FPS` (10, max 30), `CAPTURE_WIDTH` (1280, max 4096) and `JPEG_QUALITY` (80, max 100). These are targets. Capture, scaling, JPEG and network overhead affect throughput.
- Background and Control have no local approval step. Anything sent from the paired web page can open the allowed applications and operate their windows. Keep `ALLOWED_APPS` short and use disposable data.
- If a Control task pauses at once, the window probably lost focus. Other apps can take it back during a run, including an IDE or a browser. Do not interact with them until the task ends.
- If pairing fails, check ports 5173 and 8765, the numeric browser host and the two separate codes. If the desktop is view-only or a task is denied, check accessibility and conflicts with the stop shortcut. If the window disappears, avoid changing Spaces or minimizing it and reselect explicitly.
- On macOS, `Paired` confirms the connection and `Observing` confirms a first frame. The client retries transient ScreenCaptureKit errors up to three times for the same window and process. If it stops, check the reported stage and error code. After a pause, inspect the window before starting another task.
- macOS uses ScreenCaptureKit and [shadow exclusion](https://developer.apple.com/documentation/screencapturekit/scstreamconfiguration/ignoreshadowssinglewindow). Windows uses a per-window capture item and requires an exact match to visible DWM bounds. Unsupported surfaces, fractional bounds, moving windows and overlays can interrupt control. No desktop-crop fallback is used.
- Control uses global OS events. Checks immediately before injection cannot make input atomic with focus, geometry or overlay changes. Tiny changes can escape the noise filter. Some applications ignore synthetic input. Stop if anything unexpected happens.
- A model error usually warrants checking AWS session expiry, region and streaming access. A completed run does not certify a correct answer. Inspect the final image.

## Verification

| Platform | Model | Observed result |
| --- | --- | --- |
| macOS 26.7.3 arm64 | `eu.anthropic.claude-sonnet-5-5` | Native observation, two calculator runs, literal text, Unicode and focus loss |
| macOS 26.7.3 arm64 | `eu.anthropic.claude-sonnet-4-6` | Bedrock with synthetic tool images only |
| Windows 11 x64 | None tested | Adapter implemented. Native build and interactive test pending |

See [verification](verification.md) for tests, expected evidence and scope. See the [wire protocol](protocol.md) for message shapes, authorization and cancellation.
