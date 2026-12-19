# Window Lab demo

A 70-second English product animation in Remotion. The interface, example task and activity trace are staged. Rendering uses local React components, bundled fonts and an original synthesized soundtrack. It never connects to Bedrock or controls a desktop application.

## Render locally

Use Node 24 and pnpm 11. From the repository root run

```sh
cd video
pnpm install --frozen-lockfile
pnpm run check
pnpm run render
```

The output is `out/window-lab.mp4` at 1920 × 1080 and 60 fps. For a live preview run `pnpm run studio`. For the title image run `pnpm run still`.

To use an existing Chrome executable behind a corporate proxy, set `REMOTION_BROWSER_EXECUTABLE` before rendering. For example, on macOS run

```sh
export REMOTION_BROWSER_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
```

## Edit the film

| Time | Scene | Source |
| --- | --- | --- |
| 0–10 s | Opening question and title | `src/index.tsx` |
| 10–17.5 s | Chat request in Background mode | `src/Demo.tsx` |
| 17.5–31.25 s | Calculator and button presses | `src/Demo.tsx` |
| 31.25–42.5 s | TextEdit handoff | `src/Demo.tsx` |
| 42.5–52.5 s | Editor and preview side by side | `src/Demo.tsx` |
| 52.5–62.5 s | Screenshot and action paths | `src/index.tsx` |
| 62.5–70 s | Closing identity and stack | `src/index.tsx` |

Shared artwork and motion helpers live in `src/art.tsx`. The timing functions use seconds. The score runs at 96 BPM and each bar lasts 2.5 seconds. The render and preview commands regenerate `public/score.wav` from `score.mjs`. Keep button sound cues in sync with the tap times when changing the demo.

Generated media stays in the ignored `out/` and `public/score.wav` paths.
