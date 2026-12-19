import { memo, useEffect, useState } from "react";
import { type Source, unpack } from "./transport";
export const Viewer = memo(function Viewer({
	secret,
	onPair,
}: {
	secret: string;
	onPair: (ok: boolean) => void;
}) {
	const [frame, setFrame] = useState<{
		url: string;
		sample: number;
		width: number;
		height: number;
	}>();
	const [source, setSource] = useState<Source>();
	useEffect(() => {
		if (!secret) return;
		let url = "";
		const socket = new WebSocket("ws://127.0.0.1:5173/api/view");
		socket.binaryType = "arraybuffer";
		socket.onopen = () => socket.send(secret);
		socket.onmessage = ({ data }) => {
			try {
				if (typeof data === "string") {
					const msg: Source | { type: "clear" } = JSON.parse(data);
					if (msg.type === "source") {
						setSource(msg);
						onPair(true);
					} else {
						URL.revokeObjectURL(url);
						setFrame(undefined);
					}
					return;
				}
				const next = unpack(data);
				if (url) URL.revokeObjectURL(url);
				url = URL.createObjectURL(next.blob);
				setFrame({
					url,
					sample: next.sample,
					width: next.width,
					height: next.height,
				});
			} catch {
				socket.close();
			}
		};
		socket.onclose = () => {
			setSource(undefined);
			onPair(false);
		};
		return () => {
			socket.onclose = socket.onmessage = socket.onopen = null;
			socket.close();
			if (url) URL.revokeObjectURL(url);
			setFrame(undefined);
			setSource(undefined);
		};
	}, [secret, onPair]);
	const stats = source?.stats;
	const marker = source?.marker;
	return (
		<section className="panel viewer">
			<div className="bar">
				<h2>Preview</h2>
				<span className={source?.connected ? "live" : "muted"}>
					<i className="dot" />
					{source?.connected ? source.state : "Disconnected"}
				</span>
			</div>
			<div className="stage">
				{frame ? (
					<>
						<img src={frame.url} alt="Selected application window" />
						{marker && marker.sample === frame.sample && (
							<svg
								aria-hidden="true"
								className="absolute inset-0 w-full h-full pointer-events-none"
								viewBox={`0 0 ${frame.width} ${frame.height}`}
							>
								<g
									transform={`translate(${(marker.x * (frame.width - 1)) / 1000} ${(marker.y * (frame.height - 1)) / 1000})`}
									stroke="#f5a524"
									strokeWidth="2"
								>
									<circle r={Math.max(6, frame.width / 60)} fill="#f5a52440" />
									<path
										d={`M${-Math.max(12, frame.width / 30)} 0h${Math.max(24, frame.width / 15)}M0 ${-Math.max(12, frame.width / 30)}v${Math.max(24, frame.width / 15)}`}
									/>
								</g>
							</svg>
						)}
					</>
				) : (
					<div className="empty">
						<h3>NO SIGNAL</h3>
						<p>
							Waiting for a window. Enter the desktop pairing code, then
							<br />
							ask the agent to open an app in Background or Control.
						</p>
					</div>
				)}
			</div>
			<footer>
				{stats ? (
					<span>
						{stats.captured} captured · {stats.transmitted} sent ·{" "}
						{(stats.bytes / 1024).toFixed(1)} KiB
					</span>
				) : (
					"Session statistics appear here"
				)}
				<span>
					{frame && (source?.connected ? "Sample " : "Last sample ")}
					{frame?.sample}
				</span>
			</footer>
		</section>
	);
});
