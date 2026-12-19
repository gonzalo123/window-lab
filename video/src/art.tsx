import React from "react";
import { AbsoluteFill, interpolate, Easing } from "remotion";

export const mint = "#9ff7d4",
	pale = "#dcfce9",
	muted = "#a5bdb4",
	warm = "#ffbe75";
export const at = (
	left: number,
	top: number,
	width?: number,
	height?: number,
): React.CSSProperties => ({ position: "absolute", left, top, width, height });
export const lin = (t: number, a: number, b: number) =>
	Math.min(1, Math.max(0, (t - a) / (b - a)));
export const ease = (t: number, a: number, b: number) =>
	Easing.bezier(0.22, 0.85, 0.29, 1)(lin(t, a, b));
export const move = (t: number, times: number[], values: number[]) =>
	interpolate(t, times, values, {
		easing: Easing.bezier(0.58, 0, 0.24, 1),
		extrapolateLeft: "clamp",
		extrapolateRight: "clamp",
	});
export const show = (t: number, a: number, b: number, d = 0.5) =>
	lin(t, a, a + d) * (1 - lin(t, b - d, b));
export const reveal = (t: number, start: number, dy = 35) => ({
	opacity: lin(t, start, start + 0.35),
	transform: "translateY(" + dy * (1 - ease(t, start, start + 0.75)) + "px)",
});
export const type = (t: number, a: number, b: number, text: string) =>
	text.slice(0, Math.floor(lin(t, a, b) * text.length));
export function Mark({
	size = 72,
	dark = false,
}: {
	size?: number;
	dark?: boolean;
}) {
	return (
		<svg width={size} height={size} viewBox="0 0 100 100">
			<rect width="100" height="100" rx="26" fill={dark ? "#115c4b" : mint} />
			<rect
				x="34"
				y="23"
				width="47"
				height="36"
				rx="6"
				fill={dark ? mint : "#228767"}
			/>
			<rect
				x="21"
				y="35"
				width="48"
				height="36"
				rx="6"
				fill={dark ? "#115c4b" : mint}
				stroke={dark ? "white" : "#073a2c"}
				strokeWidth="5"
			/>
		</svg>
	);
}
export function Dot({ color = mint }: { color?: string }) {
	return (
		<span
			style={{
				display: "inline-block",
				width: 12,
				height: 12,
				borderRadius: 12,
				background: color,
				boxShadow: "0 0 20px " + color + "70",
			}}
		/>
	);
}
export function Cursor({
	x,
	y,
	scale = 1,
}: {
	x: number;
	y: number;
	scale?: number;
}) {
	return (
		<svg
			width={47}
			height={56}
			viewBox="0 0 47 56"
			style={{
				...at(x, y),
				transformOrigin: "top left",
				transform: "scale(" + scale + ")",
				filter: "drop-shadow(0 3px 4px #0004)",
			}}
		>
			<path
				d="M3 3 L41 30 L25 31 L33 48 L24 52 L16 35 L3 47 Z"
				fill="#121c19"
				stroke="white"
				strokeWidth="3"
				strokeLinejoin="round"
			/>
		</svg>
	);
}
export function Pulse({
	x,
	y,
	d,
	orange = false,
}: {
	x: number;
	y: number;
	d: number;
	orange?: boolean;
}) {
	const p = ease(d, 0, 0.58),
		r = 18 + 52 * p;
	return d < 0 || d > 0.58 ? null : (
		<div
			style={{
				...at(x - r, y - r, 2 * r, 2 * r),
				border: "4px solid " + (orange ? "#ff8b38" : "#30dca6"),
				background: orange ? "#ff913355" : "#87ffd652",
				borderRadius: "100%",
				opacity: 1 - lin(d, 0.04, 0.58),
			}}
		/>
	);
}
export function Label({ children }: { children: React.ReactNode }) {
	return (
		<div
			className="mono row"
			style={{
				fontSize: 21,
				color: mint,
				letterSpacing: 2.1,
				gap: 16,
				textTransform: "uppercase",
			}}
		>
			<span style={{ width: 44, height: 2, background: mint }} />
			{children}
		</div>
	);
}
export const title: React.CSSProperties = {
	fontSize: 100,
	fontWeight: 610,
	letterSpacing: "-.068em",
	lineHeight: 1.04,
};
export function Backdrop({ t }: { t: number }) {
	return (
		<AbsoluteFill
			style={{
				background:
					"radial-gradient(ellipse at " +
					(71 + 12 * Math.sin(t * 0.24)) +
					"% " +
					(35 + 18 * Math.sin(t * 0.11)) +
					"%,#15473a 0%,#0b2922 33%,#071712 69%,#05110f)",
			}}
		>
			<div
				className="cover"
				style={{
					opacity: 0.21,
					background:
						"radial-gradient(#80b3a5 1px, transparent 1.4px) 0 0 / 40px 40px",
					maskImage: "linear-gradient(125deg,#000,transparent 52%,#000)",
				}}
			/>
			<svg className="cover" width="1920" height="1080" opacity=".17">
				{Array.from({ length: 11 }, (_, i) => (
					<path
						key={i}
						d={`M-300 ${820 + i * 40} C 520 ${1360 + i * 15} 1080 ${1060 + i * 24 + 75 * Math.sin(t * 0.3)} 2200 ${-100 + i * 33}`}
						fill="none"
						stroke="#72b99f"
						strokeWidth="1.5"
					/>
				))}
			</svg>
		</AbsoluteFill>
	);
}
export const Chrome = ({ t }: { t: number }) => (
	<div style={{ opacity: show(t, 9.5, 62.5) }}>
		<div
			className="row"
			style={{
				...at(78, 48),
				gap: 16,
				fontSize: 30,
				fontWeight: 640,
				letterSpacing: "-.045em",
			}}
		>
			<Mark size={42} />
			Window Lab
		</div>
		<div
			className="row mono"
			style={{
				position: "absolute",
				right: 85,
				top: 58,
				gap: 15,
				fontSize: 18,
				letterSpacing: 2,
				color: muted,
			}}
		>
			<Dot />
			{t < 52.5 ? "ANIMATED DEMO" : "UNDER THE HOOD"}
		</div>
		<div style={{ ...at(80, 1014, 1760, 2), background: "#ffffff1c" }}>
			<div
				style={{
					width: 100 * lin(t, 10, 62.2) + "%",
					height: "100%",
					background: mint,
				}}
			/>
		</div>
	</div>
);
