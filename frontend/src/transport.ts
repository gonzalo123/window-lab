export type Mode = "observe" | "control" | "background";
export type Source = {
	type: "source";
	state: string;
	connected: boolean;
	marker: null | { sample: number; x: number; y: number };
	stats: null | { captured: number; transmitted: number; bytes: number };
};
type Metrics = {
	calls: number;
	input_tokens: number | null;
	output_tokens: number | null;
	inference_ms: number | null;
	attempted: number;
	confirmed: number;
	rejected: number;
};
export type ChatEvent =
	| { type: "delta"; text: string }
	| { type: "state"; state: string }
	| {
			type: "tool";
			name: string;
			direction?: "left" | "right" | "up" | "down";
			result: string;
			sample?: number;
			ms?: number;
	  }
	| {
			type: "end";
			state: string;
			reason: string;
			metrics: Metrics;
			ms: number;
	  };
export function unpack(buffer: ArrayBuffer) {
	const n = new DataView(buffer).getUint32(0);
	if (n > 2048 || buffer.byteLength > 4000000 || buffer.byteLength <= n + 4)
		throw Error("Invalid frame");
	const f = JSON.parse(new TextDecoder().decode(buffer.slice(4, 4 + n)));
	const bytes = new Uint8Array(buffer, n + 4);
	if (
		f.type !== "frame" ||
		f.v !== 1 ||
		!Number.isInteger(f.width) ||
		!Number.isInteger(f.height) ||
		f.width < 1 ||
		f.height < 1 ||
		f.width > 4096 ||
		f.height > 4096 ||
		f.width * f.height > 5000000 ||
		bytes[0] !== 255 ||
		bytes[1] !== 216
	)
		throw Error("Invalid image");
	return {
		sample: Number(f.sample),
		width: Number(f.width),
		height: Number(f.height),
		blob: new Blob([bytes], { type: "image/jpeg" }),
	};
}
async function post(
	path: string,
	secret: string,
	body: object,
	signal?: AbortSignal,
) {
	const response = await fetch(`/api/${path}`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${secret}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(body),
		signal,
		cache: "no-store",
	});
	if (!response.ok) {
		const problem = await response.json().catch(() => ({}));
		throw Error(
			typeof problem.detail === "string"
				? problem.detail
				: "Request failed. Check pairing and retry.",
		);
	}
	return response;
}
export function stop(secret: string) {
	return post("stop", secret, {});
}
export async function chat(
	secret: string,
	chatId: string,
	prompt: string,
	mode: Mode,
	emit: (event: ChatEvent) => void,
	signal: AbortSignal,
) {
	const response = await post(
		"chat",
		secret,
		{ chat_id: chatId, prompt, mode },
		signal,
	);
	const reader = response.body
		?.pipeThrough(new TextDecoderStream())
		.getReader();
	let pending = "";
	if (reader)
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			pending += value;
			const parts = pending.split("\n\n");
			pending = parts.pop() ?? "";
			for (const part of parts) {
				if (!part.startsWith("data: ")) continue;
				const event: ChatEvent = JSON.parse(part.slice(6));
				emit(event);
				if (event.type === "end") return;
			}
		}
	throw Error("Chat interrupted. Check the window before retrying.");
}
