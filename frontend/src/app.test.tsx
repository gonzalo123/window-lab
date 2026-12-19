// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import header from "../../protocol/fixtures/frame.json";
import { Chat } from "./Chat";
import { unpack } from "./transport";
import { Viewer } from "./Viewer";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function frame() {
	const json = new TextEncoder().encode(JSON.stringify(header));
	const data = new Uint8Array(4 + json.byteLength + 2);
	new DataView(data.buffer).setUint32(0, json.byteLength);
	data.set(json, 4);
	data.set([255, 216], 4 + json.byteLength);
	return data.buffer;
}
it("reads the shared header and rejects invalid packets", () => {
	expect(unpack(frame()).sample).toBe(5);
	expect(() => unpack(new ArrayBuffer(6))).toThrow();
});
it("pairs and replaces binary preview URLs", async () => {
	class TestSocket {
		send = vi.fn();
		close = vi.fn();
		onmessage = (_e: { data: unknown }) => {};
		constructor() {
			socket = this;
		}
	}
	let socket!: TestSocket;
	vi.stubGlobal("WebSocket", TestSocket);
	const revoke = vi.fn();
	vi.stubGlobal("URL", {
		createObjectURL: () => "blob:preview",
		revokeObjectURL: revoke,
	});
	const pair = vi.fn();
	const view = render(<Viewer secret="code" onPair={pair} />);
	expect(screen.getByText(/Disconnected/)).toBeTruthy();
	socket.onmessage({
		data: JSON.stringify({
			type: "source",
			connected: true,
			state: "observing",
		}),
	});
	expect(await screen.findByText(/observing/)).toBeTruthy();
	socket.onmessage({ data: frame() });
	expect(await screen.findByRole("img")).toBeTruthy();
	socket.onmessage({ data: frame() });
	expect(revoke).toHaveBeenCalledOnce();
	view.unmount();
	expect(revoke).toHaveBeenCalledTimes(2);
	expect(socket.close).toHaveBeenCalledOnce();
});
function send() {
	render(<Chat secret="code" paired />);
	fireEvent.change(screen.getByRole("textbox"), { target: { value: "test" } });
	fireEvent.click(screen.getByText(/Send/));
}
it("displays split SSE chunks before completion and posts Stop", async () => {
	let writer!: ReadableStreamDefaultController<Uint8Array>;
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			writer = controller;
		},
	});
	const fetcher = vi
		.fn()
		.mockResolvedValueOnce(new Response(stream))
		.mockResolvedValue(new Response());
	vi.stubGlobal("fetch", fetcher);
	send();
	const write = (text: string) =>
		writer.enqueue(new TextEncoder().encode(text));
	write('data: {"type":"state","state":"sampling"}\n\n');
	expect(await screen.findByText(/fresh sample/)).toBeTruthy();
	write(
		'data: {"type":"tool","name":"press_key","direction":"left","result":"changed","sample":13}\n\n',
	);
	expect(
		await screen.findByText(/press_key left · changed · #13/),
	).toBeTruthy();
	write('data: {"type":"del');
	write('ta","text":"Hello"}\n\n');
	expect(await screen.findByText("Hello")).toBeTruthy();
	fireEvent.click(screen.getByText(/Stop/));
	await waitFor(() =>
		expect(fetcher).toHaveBeenCalledWith(
			"/api/stop",
			expect.objectContaining({ method: "POST" }),
		),
	);
	write(
		'data: {"type":"end","state":"cancelled","reason":"Stopped","metrics":{},"ms":8}\n\n',
	);
	writer.close();
	expect(await screen.findByText("Stopped")).toBeTruthy();
});
it("shows server errors", async () => {
	vi.stubGlobal(
		"fetch",
		vi
			.fn()
			.mockResolvedValue(
				new Response('{"detail":"No source"}', { status: 409 }),
			),
	);
	send();
	expect(await screen.findByText("No source")).toBeTruthy();
});

it("sends background mode only after explicit selection", async () => {
	const fetcher = vi
		.fn()
		.mockResolvedValue(
			new Response(
				'data: {"type":"end","state":"completed","reason":"","metrics":{},"ms":0}\n\n',
			),
		);
	vi.stubGlobal("fetch", fetcher);
	render(<Chat secret="code" paired />);
	const mode = screen.getByRole("combobox") as HTMLSelectElement;
	expect(mode.value).toBe("observe");
	fireEvent.change(mode, { target: { value: "background" } });
	fireEvent.change(screen.getByRole("textbox"), {
		target: { value: "Open Calculator" },
	});
	fireEvent.click(screen.getByText(/Send/));
	expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
		chat_id: expect.any(String),
		prompt: "Open Calculator",
		mode: "background",
	});
	await waitFor(() => expect(mode.disabled).toBe(false));
});

it("continues the current chat until New chat starts a fresh one", async () => {
	const fetcher = vi.fn(
		async (_url: string, _init: RequestInit) =>
			new Response(
				'data: {"type":"end","state":"completed","reason":"","metrics":{},"ms":0}\n\n',
			),
	);
	vi.stubGlobal("fetch", fetcher);
	render(<Chat secret="code" paired />);
	const submit = async (value: string) => {
		fireEvent.change(screen.getByRole("textbox"), { target: { value } });
		fireEvent.click(screen.getByText(/Send/));
		const button = screen.getByRole("button", {
			name: "New chat",
		}) as HTMLButtonElement;
		await waitFor(() => expect(button.disabled).toBe(false));
		const body = fetcher.mock.calls.at(-1)?.[1].body as string;
		return JSON.parse(body).chat_id;
	};
	const first = await submit("Play chess");
	expect(first).toBeTruthy();
	expect(await submit("sí")).toBe(first);
	fireEvent.click(screen.getByText("New chat"));
	expect(screen.queryByText("Play chess")).toBeNull();
	expect(await submit("Read the screen")).not.toBe(first);
});
