import { useEffect, useRef, useState } from "react";
import { type ChatEvent, chat, type Mode, stop } from "./transport";

type Turn = {
	id: number;
	prompt: string;
	answer: string;
	events: (ChatEvent & { id: number })[];
	error?: string;
};
const modifier = /Mac/.test(navigator.platform) ? "Option" : "Alt";
const labels: Record<string, string> = {
	running: "Running",
	sampling: "Waiting for a fresh sample…",
};
function Trace({ event: e }: { event: ChatEvent }) {
	if (e.type === "tool")
		return (
			<div className="trace">
				{e.name}
				{e.direction && ` ${e.direction}`} · {e.result}{" "}
				{e.sample && ` · #${e.sample}`} {e.ms !== undefined && ` · ${e.ms} ms`}
			</div>
		);
	if (e.type !== "end") return null;
	const m = e.metrics;
	return (
		<>
			<p>{e.reason}</p>
			<div className="trace">
				{e.state} · {e.ms} ms · {m.calls} calls · {m.inference_ms ?? "—"} ms
				inference
				<br />
				{m.input_tokens ?? "—"} in / {m.output_tokens ?? "—"} out ·{" "}
				{m.attempted} attempted / {m.confirmed} confirmed / {m.rejected}{" "}
				rejected
			</div>
		</>
	);
}
export function Chat({ secret, paired }: { secret: string; paired: boolean }) {
	const [chatId, setChatId] = useState(() => crypto.randomUUID());
	const [turns, setTurns] = useState<Turn[]>([]);
	const [prompt, setPrompt] = useState("");
	const [mode, setMode] = useState<Mode>("observe");
	const [state, setState] = useState("");
	const current = useRef<AbortController | null>(null);
	const log = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (log.current && (turns.length || state))
			log.current.scrollTop = log.current.scrollHeight;
	}, [turns, state]);
	useEffect(() => () => current.current?.abort(), []);
	const busy = !!state;
	function newChat() {
		setChatId(crypto.randomUUID());
		setTurns([]);
		setPrompt("");
		setMode("observe");
	}
	function update(fn: (t: Turn) => Turn) {
		setTurns((list) => [...list.slice(0, -1), fn(list[list.length - 1])]);
	}
	async function send() {
		if (!paired || current.current || !prompt.trim()) return;
		const controller = new AbortController();
		current.current = controller;
		setTurns((list) => [
			...list,
			{ prompt, id: list.length, answer: "", events: [] },
		]);
		setState("Connecting…");
		setPrompt("");
		try {
			await chat(
				secret,
				chatId,
				prompt,
				mode,
				(e) => {
					if (e.type === "state") setState(labels[e.state] ?? e.state);
					else if (e.type === "delta")
						update((t) => ({ ...t, answer: t.answer + e.text }));
					else
						update((t) => ({
							...t,
							events: [...t.events, { ...e, id: t.events.length }],
						}));
				},
				controller.signal,
			);
		} catch (error) {
			update((t) => ({
				...t,
				error: error instanceof Error ? error.message : "Chat interrupted.",
			}));
		} finally {
			current.current = null;
			setState("");
		}
	}
	async function cancel() {
		try {
			await stop(secret);
		} catch {
			setState(`Stop failed. Use Ctrl+${modifier}+X immediately.`);
		}
	}
	return (
		<section className="panel">
			<div className="bar">
				<h2>Agent / log</h2>
				<div className="flex items-center gap-2">
					{turns.length > 0 && (
						<button
							type="button"
							className="link"
							disabled={busy}
							onClick={newChat}
						>
							New chat
						</button>
					)}
					<button
						className="stop"
						type="button"
						disabled={!busy}
						onClick={cancel}
					>
						Stop
					</button>
				</div>
			</div>
			<div ref={log} className="history" aria-live="polite">
				{!turns.length && (
					<div className="intro">
						<h3>What’s on the screen?</h3>
						<p>
							Background operates supported macOS controls while you keep
							working. Control brings the app to the front.
						</p>
						<button
							type="button"
							className="example"
							onClick={() =>
								setPrompt("What can you see in the shared window?")
							}
						>
							&gt; describe this window
						</button>
					</div>
				)}
				{turns.map((t) => (
					<article key={t.id}>
						<div className="question">{t.prompt}</div>
						{t.events.map((e) => (
							<Trace key={e.id} event={e} />
						))}
						<p className="answer">{t.answer}</p>
						<p role="alert">{t.error}</p>
					</article>
				))}
				{state && (
					<p className="live pt-3">
						<i className="dot" />
						{state}
					</p>
				)}
			</div>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void send();
				}}
				className="composer"
			>
				<textarea
					value={prompt}
					maxLength={2000}
					aria-label="Message"
					placeholder="Ask about this window…"
					onChange={(e) => setPrompt(e.target.value)}
					onKeyDown={(e) => {
						if (
							e.key === "Enter" &&
							!e.shiftKey &&
							!e.nativeEvent.isComposing
						) {
							e.preventDefault();
							void send();
						}
					}}
				/>
				<div className="flex items-center justify-between">
					<select
						aria-label="Permission mode"
						value={mode}
						disabled={busy}
						onChange={(e) => setMode(e.target.value as Mode)}
					>
						<option value="observe">Observe only</option>
						<option value="background">Background</option>
						<option value="control">Control</option>
					</select>
					<button
						type="submit"
						className="primary"
						disabled={!paired || busy || !prompt.trim()}
					>
						Send ⏎
					</button>
				</div>
			</form>
		</section>
	);
}
