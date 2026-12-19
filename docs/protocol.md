# Local protocol v1

The launcher creates independent Web and Desktop secrets per backend process. Traffic uses cleartext loopback only. No cookies, URL credentials, persisted pairing or cross-origin access. The trusted local user and OS are part of the trust boundary.

## Desktop WebSocket

Connect directly to `ws://127.0.0.1:8765/api/desktop` without Origin. The Host must match this address. All JSON objects below carry `v: 1`, `type` and `session_id`. IDs contain 1–64 ASCII letters, digits, underscores or hyphens. The client generates a new opaque session ID. The backend generates run and action IDs. The model supplies only tool arguments. See [click](../protocol/fixtures/click.json) and [stale](../protocol/fixtures/stale.json).

| Direction | Type | Additional fields and meaning |
| --- | --- | --- |
| Client → API | hello | First text message within 5 s. Desktop `secret`, boolean `control`, optional boolean `background` (defaults to false) and `apps`, the local allowlist of up to 16 application names. There is no window until the agent opens one. |
| API → Client | paired | [Confirmation](../protocol/fixtures/paired.json) with the same session ID. The desktop waits for it before capturing. |
| Client → API | stats | Once per second. Cumulative `captured` samples, `transmitted` binary messages and `bytes` of binary payload including headers. |
| API → Client | start | `run_id` and `mode` of observe, background or control. |
| Client → API | status | `run_id`, `state`. The client sends `ready` before inference. Terminal failures are `denied`, `stale` and `paused`. An input whose reference no longer matches the window is not sent. When the window is still focused the client answers with a fresh frame whose receipt outcome is `stale` instead of failing the task, up to three times per task. |
| API → Client | action | `run_id`, `action_id`, `reference` and `action`. Only one outstanding request. |
| Client → API | frame | Binary packet described below. An embedded receipt resolves exactly one request. |
| API → Client | finish | `run_id`. End permission on success, error, pause, timeout or Stop. |

Background and Control require the desktop control capability and have no local approval step. The client checks its own allowlist before opening an application. Input requires a previously returned reference, fresh geometry, current ownership and an active task. The client deduplicates action IDs within each run. The hard deadline is 120 seconds. The local emergency stop exits the native helper independently of the WebSocket.

Control activates the target. Loss of focus pauses the task. Background additionally requires the desktop background capability. It opens without requesting activation and uses macOS Accessibility actions in the selected window. The four Safari arrows use process-targeted key events after checking the captured window against the browser’s main and focused windows. Global keyboard events are never used in background mode. A text click selects a field until another click, a new target or a new task. A field selection can return `unchanged`. An unsupported action or ambiguous window ends the run without switching to global input.

### Actions

| Kind | Arguments | Allowed modes |
| --- | --- | --- |
| observe | No arguments, null reference | all |
| open_app | `app`, a name from the client allowlist, null reference. Receipt outcome `opened` | background, control |
| click | Integer x and y, each 0 through 1000 | background, control |
| type_text | 1–64 printable characters without embedded controls | background, control |
| press_key | key is left, right, up, down, backspace, delete or enter | background (enter, plus four arrows in Safari), control |
| scroll | Nonzero integer amount, −5 through 5 lines at window center, positive up | control |

The normalized image includes title bar and window borders. For each axis use `origin + floor((value * (extent - 1) + 500) / 1000)`. Zero and 1000 map to the first and last valid positions. The origin may be negative. macOS uses the captured window's logical points and Retina pixel scale. Windows uses per-monitor-aware physical pixels and visible DWM bounds. Resizing preserves aspect ratio. CSS dimensions never enter the calculation.

### Frame envelope

One WebSocket binary message, up to 4,000,000 bytes, contains an unsigned 32-bit big-endian JSON byte length, that many bytes of UTF-8 JSON (1–2048), then a complete JPEG. The [example header](../protocol/fixtures/frame.json) includes `width` and `height` in pixels. Each must be 1–4096, with at most 5 million pixels. The API decodes and checks the JPEG before accepting it.

Every frame contains three counters. Together they are the exact `reference` used for an action.

- `sample` increases on every capture, including identical samples. Gaps are normal.
- `content` increases for a significant block difference or geometry change. Filtering operates on RGB before compression. Very thin caret changes are suppressed.
- `geometry` increases on a change of position, extent or native pixel dimensions.

For Background arrows in Safari, the client tracks the last `content` version that changed the top 10% of the window or the active area. It looks for a large square panel in the earlier image by matching two long horizontal edges across the middle column and verifying both sides. Comparing the earlier bounds catches movement or disappearance of the panel. If detection fails, landscape images use the central area down to 85% of the image height and portrait images use the whole frame. Images smaller than 320 × 240 always use the whole frame.

The same area determines freshness and the `changed` or `unchanged` outcome. Changes outside it can be missed. The exact action reference, geometry and native window checks still apply. Other inputs require the full content version to match.

Each sample can be sent only once. If a local check detects a changed window before input, the client can return that sample with a `stale` receipt. It sends no input and skips the separate preview for that sample.

Ordinary preview frames have a null `receipt` and use a replaceable latest-frame slot. Observations and action results force a complete packet on the priority queue even when unchanged. The embedded receipt carries `run_id`, `action_id`, `outcome` (`observed`, `opened`, `changed`, `unchanged` or `stale`) and client monotonic `elapsed_ms` from handling the order through capture. After input the client looks for two stable samples following a change, with an approximately 850 ms sampling budget plus capture overhead. An event receipt does not prove task success.

The API accepts the matching receipt only with a newer sample than the one available at dispatch. A preview never resolves a pending tool. A later preview never replaces the image used to authorize the next click. An old observation remains usable if a fresh local sample confirms identical content and geometry. Tools execute sequentially. Extra proposals in one model response are skipped and the model receives the first result before deciding again.

Close code 4401 indicates an invalid Desktop code. Only this error prompts for a new code without reselecting the window. Code 4409 means another client is already paired. Code 4400 covers malformed messages, invalid sessions, out-of-order frames and invalid receipts. Code 4408 signals a timeout (5 s for hello or 6 s for a silent source). An 8 s action timeout produces an unknown outcome and ends the run without retries. Stop invalidates the run before awaiting any inference. Late replies cannot rearm it. Reconnect by starting the desktop client again. The last preview may remain visible as disconnected until a new connection replaces it.

## Web channels

Use Host `127.0.0.1:5173` and Origin `http://127.0.0.1:5173` through Vite or nginx. The browser has no endpoint for input orders. All web POSTs use `Authorization: Bearer <web code>` and JSON.

- `/api/view` is a WebSocket. Send the Web code as the first text message within 5 s. The server sends `source` JSON with `connected`, `state`, nullable `stats` and nullable `marker` containing sample, x and y. A marker is rendered only over its matching preview. Binary messages use the same frame format. The optional `clear` event resets the viewer. Further client messages close the socket.
- `POST /api/chat` accepts `{"prompt":"Describe this window","mode":"observe"}` with 1–2000 prompt characters. Bad pairing returns 403, unavailable source or busy session 409, oversized bodies 413 and invalid shapes 422. Success streams UTF-8 SSE with one JSON object per `data` record. A disconnected chat cancels the run.
- The optional `chat_id` uses the ID format above and defaults to `default`. The browser generates a random ID per chat. **New chat** changes that ID. A chat ID groups messages within the paired desktop session and grants no permissions.
- In Background, a leading `/arrows` followed by an instruction restricts the task to `observe` and the four directional keys on an existing window. The backend strips the prefix before inference and enforces the restriction on outgoing orders. An empty instruction, missing preview or incompatible mode returns 409. The native helper still requires Safari for Background arrows.
- `POST /api/stop` with `{}` cancels the active run and returns `{"stopped":true}`. An already submitted OS event may still complete.

| SSE type | Payload |
| --- | --- |
| state | state is sampling, authorizing, focus or running |
| tool | name and result (requested, observed, changed, unchanged, skipped or a rejection). Arrow events include `direction`. Receipts add sample and ms. |
| delta | text streamed from visible assistant output after observation. Reasoning blocks are omitted. |
| end | state is completed, paused, cancelled or error. Includes reason, duration in ms and metrics. |

Session state also includes disconnected and observing. Per-run metrics include model calls, reported input/output tokens, summed model latency in milliseconds and attempted, confirmed and rejected inputs. Unavailable provider data is null. The backend retains one latest frame. Each request starts a fresh agent. Before inference, older tool images become text placeholders without removing tool call/result pairs.

The backend seeds the agent with at most six text pairs for the current chat. Each completed reply retains its last 2,000 characters. A pause for lack of visible progress stores the prompt and a fixed note that the outcome is unverified. Other pauses, errors, cancelled runs, tool calls, images, input references and permissions do not carry over. Up to eight chats stay in memory, evicting the least recently updated first. A desktop disconnect clears all chat histories. The next request requires a new observation before window input.

Three consecutive unchanged inputs restrict the next input. If at least two distinct targets were tried, the agent can try up to two new click targets or arrow directions. Click targets are grouped in 20 × 20 cells in normalized coordinates. The client never retries automatically. A visible change or an observation with a new content version clears the counter. A blocked input emits `blocked` and ends the run with a specific reason.
