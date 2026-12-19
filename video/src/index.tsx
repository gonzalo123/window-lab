import React from "react";
import {
	registerRoot,
	Composition,
	AbsoluteFill,
	Audio,
	staticFile,
	useCurrentFrame,
} from "remotion";
import {
	Backdrop,
	Mark,
	Label,
	title,
	at,
	move,
	show,
	lin,
	ease,
	mint,
	muted,
	warm,
	reveal,
	Cursor,
	Pulse,
	Chrome,
} from "./art";
import { Demo } from "./Demo";
import "./base.css";

function Intro({ t }: { t: number }) {
	const collapse = ease(t, 4.36, 5.25);
	const iconText = ["7", "8", "9", "×", "4", "5", "6", "=", "1", "2", "3", "+"];
	return (
		<AbsoluteFill style={{ opacity: 1 - lin(t, 4.88, 5.33) }}>
			<div
				style={{
					...at(123, 287, 1000),
					transform: `translateX(${-190 * collapse}px)`,
					opacity: 1 - collapse,
				}}
			>
				<div style={reveal(t, 0.05)}>
					<Label>Desktop automation</Label>
				</div>
				<div style={{ ...title, fontSize: 124, marginTop: 41 }}>
					{["Can an AI", "use your", "desktop apps?"].map((l, i) => (
						<div
							key={l}
							style={{
								overflow: "hidden",
								paddingBottom: 10,
								marginBottom: -10,
							}}
						>
							<div
								style={{
									color: i === 2 ? mint : "inherit",
									transform: `translateY(${(1 - ease(t, 0.26 + i * 0.23, 1.14 + i * 0.23)) * 115}%)`,
								}}
							>
								{l}
							</div>
						</div>
					))}
				</div>
			</div>
			<div
				style={{
					...at(1055 - 275 * collapse, 270 + 35 * collapse, 615, 520),
					perspective: 1600,
					transform: `scale(${1 - 0.59 * collapse})`,
				}}
			>
				{Array.from({ length: 6 }, (_, i) => {
					const enter = ease(t, 0.23 + i * 0.106, 1.65 + i * 0.106);
					const offset = (i - 2.5) * (1 - collapse);
					return (
						<div
							key={i}
							style={{
								...at(0, 0, 586, 498),
								border: "2px solid " + (i === 5 ? "#b8ffe1" : "#62c6a9"),
								borderRadius: 42,
								opacity: enter * (i === 5 ? 1 : 0.25 + 0.12 * i),
								background:
									i === 5
										? "linear-gradient(145deg,#216a56,#0d322c 90%)"
										: i === 2
											? "#39917455"
											: "#83f9ce0d",
								boxShadow: "0 28px 48px #05251c46",
								transform: `translate3d(${-offset * 45 + 250 * (1 - enter)}px,${offset * 60 + Math.sin(t * 1.6 + i * 0.27) * 11}px,0) rotateY(${-23 * (1 - collapse)}deg) rotateX(${18 * (1 - collapse)}deg) rotateZ(${9 * (1 - collapse)}deg)`,
							}}
						>
							<div className="row" style={{ padding: 30, gap: 12 }}>
								{[0, 1, 2].map((n) => (
									<span
										key={n}
										style={{
											background: mint,
											width: 13,
											height: 13,
											borderRadius: 20,
										}}
									/>
								))}
							</div>
							{i === 5 && (
								<div style={{ margin: "1px 41px", opacity: 1 - collapse }}>
									<div
										className="mono"
										style={{
											textAlign: "right",
											fontSize: 75,
											lineHeight: "90px",
											letterSpacing: -4,
										}}
									>
										48 × 125
									</div>
									<div
										style={{
											display: "grid",
											gridTemplateColumns: "repeat(4,1fr)",
											gap: 12,
											marginTop: 16,
										}}
									>
										{iconText.map((k, j) => (
											<div
												key={k}
												className="middle"
												style={{
													height: 83,
													fontSize: 41,
													borderRadius: 19,
													background:
														j === 7
															? warm
															: j % 4 === 3
																? "#8cffcd33"
																: "#e5fff014",
													color: j === 7 ? "#15332c" : mint,
												}}
											>
												{k}
											</div>
										))}
									</div>
								</div>
							)}
						</div>
					);
				})}
			</div>
			<div style={{ opacity: show(t, 2.1, 4.9, 0.35) }}>
				<Cursor
					x={move(t, [2.1, 3.8, 4.35], [1800, 1530, 1410])}
					y={move(t, [2.1, 3.8, 4.35], [888, 750, 787])}
					scale={move(t, [4.18, 4.38, 4.57], [1.5, 1.16, 1.5])}
				/>
				<Pulse x={1410} y={787} d={t - 4.375} />
			</div>
		</AbsoluteFill>
	);
}
function Brand({ t, end }: { t: number; end: boolean }) {
	const a = end ? 62.5 : 5,
		u = t - a;
	const fade = end ? show(t, 62.12, 70, 0.49) : show(t, 4.86, 10.06, 0.5);
	return (
		<AbsoluteFill style={{ opacity: fade }}>
			<div
				className="middle cover"
				style={{ transform: `scale(${1 + 0.05 * lin(u, 0, 6)})` }}
			>
				{Array.from({ length: 9 }, (_, i) => (
					<div
						key={i}
						style={{
							position: "absolute",
							width: 1100 + i * 116,
							height: 455 + i * 99,
							border: "1.5px solid #89f0c2",
							borderRadius: 100 + i * 11,
							transform: `rotate(${-9 + i * 1.35 + u * 0.36}deg) scale(${0.75 + 0.25 * ease(u, i * 0.06, 1.5 + i * 0.06)})`,
							opacity: (0.19 - 0.015 * i) * lin(u, i * 0.09, 1.5 + i * 0.09),
						}}
					/>
				))}
			</div>
			<div
				className="row"
				style={{
					...at(0, end ? 334 : 400, 1920),
					justifyContent: "center",
					gap: 41,
					transform: `translate(${440 * (1 - ease(u, 0.25, 1.08))}px,${(1 - ease(u, 0, 0.8)) * 40}px)`,
				}}
			>
				<div
					style={{
						display: "flex",
						transform: `scale(${0.56 + 0.44 * ease(u, -0.04, 0.64)})`,
					}}
				>
					<Mark size={158} />
				</div>
				<div
					style={{
						...title,
						fontSize: 169,
						letterSpacing: "-.077em",
						overflow: "hidden",
						whiteSpace: "nowrap",
						width: "max-content",
						clipPath: `inset(0 ${100 * (1 - ease(u, 0.25, 1.08))}% 0 0)`,
					}}
				>
					Window Lab
				</div>
			</div>
			<div
				style={{
					...at(0, end ? 560 : 619, 1920),
					textAlign: "center",
					fontSize: 49,
					letterSpacing: "-.045em",
					color: mint,
					...reveal(u, 1.04),
				}}
			>
				{end
					? "Give your agent a window into your desktop."
					: "An AI agent for your desktop."}
			</div>
			{end && (
				<div
					className="mono row"
					style={{
						...at(0, 805, 1920),
						justifyContent: "center",
						gap: 32,
						color: "#c0d8cf",
						fontSize: 24,
						...reveal(u, 1.8),
					}}
				>
					{["React", "Rust", "FastAPI", "Strands Agents", "Amazon Bedrock"].map(
						(a, i) => (
							<React.Fragment key={a}>
								{i > 0 && <span style={{ color: "#568775" }}>/</span>}
								{a}
							</React.Fragment>
						),
					)}
				</div>
			)}
		</AbsoluteFill>
	);
}
function Glyph({ i }: { i: number }) {
	return (
		<svg
			width={90}
			height={90}
			viewBox="0 0 90 90"
			fill="none"
			stroke={mint}
			strokeWidth={3.5}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{i === 0 ? (
				<>
					<rect x="11" y="13" width="68" height="62" rx="8" />
					<path d="M12 30H78M22 22h1m8 0h1M27 44h36M27 57h22" />
				</>
			) : i === 1 ? (
				<>
					<path d="M13 18h64v48H13zM4 75h82M32 43l9 9 18-19" />
				</>
			) : i === 2 ? (
				<>
					<rect x="10" y="14" width="70" height="25" rx="6" />
					<rect x="10" y="51" width="70" height="25" rx="6" />
					<path d="M23 26h3m12 0h23M23 64h3m12 0h23" />
				</>
			) : (
				<>
					{[0, 60, 120].map((a) => (
						<ellipse
							key={a}
							cx="45"
							cy="45"
							rx="36"
							ry="15"
							transform={`rotate(${a} 45 45)`}
						/>
					))}
					<circle cx="45" cy="45" r="4" fill={mint} />
				</>
			)}
		</svg>
	);
}
function Architecture({ t }: { t: number }) {
	const u = t - 52.5;
	const path = [291, 737, 1183, 1629];
	const returning = u >= 5;
	const pos = returning
		? move(
				u,
				[5.2, 6.1, 6.75, 7.65, 8.3, 9.2],
				[1629, 1183, 1183, 737, 737, 291],
			)
		: move(
				u,
				[1, 1.9, 2.55, 3.45, 3.95, 4.85],
				[291, 737, 737, 1183, 1183, 1629],
			);
	const color = returning ? warm : mint;
	return (
		<AbsoluteFill style={{ opacity: show(t, 52.13, 62.69, 0.55) }}>
			<div
				style={{
					...at(0, 165, 1920),
					textAlign: "center",
					...title,
					fontSize: 88,
					...reveal(u, 0.03),
				}}
			>
				How it works
			</div>
			<div
				style={{
					...at(0, 290, 1920),
					textAlign: "center",
					color: muted,
					fontSize: 38,
					...reveal(u, 0.3),
				}}
			>
				You send a request from the React chat.
			</div>
			<div style={{ ...at(291, 553, 1338, 3), background: "#375f53" }} />
			<div
				style={{
					...at(
						returning ? pos : 291,
						553,
						returning ? 1629 - pos : pos - 291,
						3,
					),
					background: color,
					boxShadow: "0 0 14px " + color,
				}}
			/>
			<div
				style={{
					...at(pos - 9, 545, 18, 18),
					background: color,
					borderRadius: 30,
					boxShadow: "0 0 28px " + color,
				}}
			/>
			{["App window", "Rust client", "FastAPI", "Amazon Bedrock"].map(
				(name, i) => {
					const glow = Math.max(0, 1 - Math.abs(path[i] - pos) / 290);
					return (
						<div
							key={name}
							className="column"
							style={{
								...at(path[i] - 210, 459, 420),
								alignItems: "center",
								...reveal(u, 0.1 + i * 0.11),
							}}
						>
							<div
								className="middle"
								style={{
									height: 191,
									width: 191,
									background: "#10332a",
									border: "2px solid " + (glow > 0.3 ? color : "#416557"),
									borderRadius: 45,
									boxShadow: `0 0 ${glow * 60}px ${glow * 2}px ${color}33`,
									transform: `scale(${1 + 0.06 * glow})`,
								}}
							>
								<Glyph i={i} />
							</div>
							<div
								style={{
									fontWeight: 610,
									marginTop: 40,
									fontSize: 41,
									letterSpacing: "-.05em",
								}}
							>
								{name}
							</div>
							<div style={{ color: muted, fontSize: 27, marginTop: 12 }}>
								{
									[
										"Selected on macOS",
										"Capture and input",
										"Strands Agents",
										"Claude",
									][i]
								}
							</div>
						</div>
					);
				},
			)}
			{[
				"The agent sees a screenshot of the selected window.",
				"The model proposes one action. The client checks it first.",
			].map((s, i) => (
				<div
					key={s}
					className="row"
					style={{
						justifyContent: "center",
						gap: 25,
						...at(0, 872, 1920),
						opacity: i ? show(u, 5, 10, 0.4) : show(u, 0.6, 5, 0.4),
						color: i ? warm : mint,
						fontSize: 36,
					}}
				>
					<b>{i ? "←" : "→"}</b>
					{s}
				</div>
			))}
		</AbsoluteFill>
	);
}
function Film() {
	const t = useCurrentFrame() / 60;
	return (
		<AbsoluteFill className="film">
			<Audio src={staticFile("score.wav")} />
			<Backdrop t={t} />
			<Chrome t={t} />
			{t < 5.4 && <Intro t={t} />}
			{t >= 4.8 && t < 10.1 && <Brand t={t} end={false} />}
			{t >= 9.8 && t < 52.65 && <Demo t={t} />}
			{t >= 52.1 && t < 62.7 && <Architecture t={t} />}
			{t >= 62.1 && <Brand t={t} end />}

			<AbsoluteFill
				style={{
					background: "#04100d",
					opacity: Math.max(1 - lin(t, 0, 0.45), lin(t, 69.25, 69.99)),
				}}
			/>
		</AbsoluteFill>
	);
}
const Root = () => (
	<Composition
		id="WindowLab"
		component={Film}
		durationInFrames={4200}
		fps={60}
		width={1920}
		height={1080}
	/>
);
registerRoot(Root);
