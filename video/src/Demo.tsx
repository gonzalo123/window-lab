import {
	at,
	lin,
	ease,
	move,
	reveal,
	show,
	Mark,
	Dot,
	Pulse,
	Cursor,
	Label,
	title,
	mint,
	muted,
	warm,
	type,
} from "./art";

const prompt =
	"Calculate the cost of 48 licenses at $125 each. Then document the calculation in TextEdit.";
const tap = [19.375, 20.625, 21.875, 23.125, 24.375, 25.625, 26.875];
const keys = [
	"⌫",
	"AC",
	"%",
	"÷",
	"7",
	"8",
	"9",
	"×",
	"4",
	"5",
	"6",
	"−",
	"1",
	"2",
	"3",
	"+",
	"±",
	"0",
	".",
	"=",
];
const sequence = ["4", "8", "×", "1", "2", "5", "="];
const values = ["0", "4", "48", "48", "1", "12", "125", "6,000"];
const steps = [
	"",
	"4",
	"48",
	"48 ×",
	"48 × 1",
	"48 × 12",
	"48 × 125",
	"48 × 125 =",
];
const dark = "#115c4b";
const panelShadow = "0 24px 44px #173a302b,0 6px 15px #21372e18";
function Lights() {
	return (
		<div className="row" style={{ gap: 9 }}>
			{["#ff6257", "#ffbd32", "#26c840"].map((c) => (
				<span
					key={c}
					style={{ width: 15, height: 15, borderRadius: 20, background: c }}
				/>
			))}
		</div>
	);
}
function Calc({ t }: { t: number }) {
	const s = tap.filter((n) => t >= n).length;
	return (
		<div
			style={{
				position: "relative",
				width: 326,
				height: 572,
				borderRadius: 38,
				background: "linear-gradient(140deg,#323330,#201f1e 74%)",
				color: "white",
				boxShadow: panelShadow,
			}}
		>
			<div style={at(22, 25)}>
				<Lights />
			</div>
			<div
				style={{
					...at(0, 59, 304),
					textAlign: "right",
					fontWeight: 440,
					fontSize: 25,
					color: "#b7b7b5",
				}}
			>
				{steps[s]}
			</div>
			<div
				style={{
					...at(0, 87, 305),
					textAlign: "right",
					fontSize: 66,
					letterSpacing: "-.05em",
					fontWeight: 400,
					color: s === 7 ? mint : "white",
				}}
			>
				{values[s]}
			</div>
			{keys.map((k, i) => {
				const x = 13 + (i % 4) * 77,
					y = 176 + Math.floor(i / 4) * 78,
					d = t - tap[sequence.indexOf(k)];
				const active = d >= 0 && d < 0.19;
				const op = i % 4 === 3;
				return (
					<div
						key={i}
						style={{
							...at(x, y, 69, 69),
							transform: active ? "scale(.93)" : "",
							background: active
								? "#ffebc5"
								: op
									? "#f68e21"
									: i < 3
										? "#646462"
										: "#41413f",
							borderRadius: 80,
							fontSize: op ? 43 : i < 3 ? 30 : 37,
							fontWeight: 440,
							color: active ? "#212321" : "white",
						}}
						className="middle"
					>
						{k}
					</div>
				);
			})}
			{sequence.map((k, j) => {
				const i = keys.indexOf(k);
				return (
					<Pulse
						key={j}
						d={t - tap[j]}
						orange
						x={47 + (i % 4) * 77}
						y={210 + Math.floor(i / 4) * 78}
					/>
				);
			})}
		</div>
	);
}
const lines = [
	{ a: 34.125, b: 36.1, line: "Software License Cost Summary" },
	{ a: 37, b: 38.65, line: "Number of licenses: 48" },
	{ a: 39, b: 40.9, line: "Cost per license: $125" },
	{ a: 43.75, b: 45.7, line: "48 × $125 = $6,000" },
	{ a: 46.5, b: 48.6, line: "Total cost: $6,000" },
];
function Note({ t }: { t: number }) {
	return (
		<div
			style={{
				position: "relative",
				width: 690,
				height: 548,
				borderRadius: 19,
				background: "#fff",
				overflow: "hidden",
				border: "1px solid #c8d0ce",
				boxShadow: panelShadow,
			}}
		>
			<div
				className="middle"
				style={{
					position: "relative",
					height: 55,
					background: "#efefef",
					fontSize: 21,
					fontWeight: 580,
				}}
			>
				<div style={at(19, 20)}>
					<Lights />
				</div>
				Untitled {t > 34.2 ? " — Edited" : ""}
			</div>
			<div
				className="row"
				style={{
					height: 48,
					background: "#f7f7f7",
					padding: "0 26px",
					gap: 23,
					fontSize: 19,
					letterSpacing: 0,
					borderBottom: "1px solid #dadada",
				}}
			>
				<span>Helvetica　⌄</span>
				<span>Regular　⌄</span>18　 <b>B</b> <i>I</i> <u>U</u>　≡　☰
			</div>
			<div
				style={{
					padding: "41px 39px",
					fontFamily: "Helvetica, Arial, sans-serif",
					color: "#171919",
					letterSpacing: "-.015em",
					fontWeight: 400,
					fontSize: 31,
				}}
			>
				{lines.map(({ a, b, line }, i) => (
					<div
						key={i}
						style={{
							height: 47,
							whiteSpace: "pre",
							marginBottom: i === 0 || i === 2 ? 28 : 0,
						}}
					>
						<span
							style={{
								background:
									i === 4
										? `rgba(145,246,195,${lin(t, 48.55, 49.12) * 0.62})`
										: undefined,
							}}
						>
							{type(t, a, b, line)}
						</span>
						{t >= a - 0.18 && t < (lines[i + 1]?.a ?? 50) - 0.18 && (
							<span
								style={{
									borderRight: "2px solid #1581db",
									opacity: t <= b || Math.sin(8 * t) > 0 ? 1 : 0,
								}}
							/>
						)}
					</div>
				))}
			</div>
			<Pulse x={44} y={166} d={t - 33.125} />
		</div>
	);
}
function Chat({ t }: { t: number }) {
	const pressed = t >= 16.875;
	const calcSteps = tap.filter((n) => t >= n).length;
	const logs = [
		[18.1, "open_app", "Calculator"],
		...tap.map((n, i) => [n, "click", sequence[i]]),
		[31.25, "open_app", "TextEdit"],
		[33.125, "click", "editor"],
		[34.1, "type_text", "writing"],
		[49, "observe", "complete"],
	] as const;
	return (
		<div className="sheet" style={at(28, 114, 548, 712)}>
			<div className="bar">
				Agent chat{" "}
				<span
					style={{
						background: "#fff1ef",
						color: "#b6514c",
						fontSize: 20,
						padding: "10px 19px",
						borderRadius: 10,
						opacity: pressed ? 1 : 0.46,
					}}
				>
					▪　Stop
				</span>
			</div>
			{!pressed ? (
				<div style={{ padding: "55px 32px" }}>
					<div
						className="mono"
						style={{ color: dark, fontSize: 18, letterSpacing: 3 }}
					>
						GET STARTED
					</div>
					<div style={{ fontWeight: 680, fontSize: 34, margin: "17px 0" }}>
						What’s on the screen?
					</div>
					<div className="light" style={{ fontSize: 24, lineHeight: 1.55 }}>
						Choose Background to operate supported macOS controls while you keep
						working.
					</div>
				</div>
			) : (
				<div style={{ padding: "26px 26px", ...reveal(t, 16.85) }}>
					<div
						style={{
							borderRadius: 18,
							background: "#e7f2ee",
							fontSize: 25,
							lineHeight: 1.44,
							padding: "20px 24px",
						}}
					>
						{prompt}
					</div>
					<div
						className="mono"
						style={{ padding: "20px 0 0 16px", fontSize: 20, color: "#61716c" }}
					>
						{logs
							.filter(([a]) => t >= Number(a))
							.slice(-4)
							.map(([a, k, v]) => (
								<div
									key={a}
									style={{ ...reveal(t, Number(a), 10), lineHeight: "39px" }}
								>
									{" "}
									<span style={{ color: dark }}>✓</span> {k} · {v}
								</div>
							))}
					</div>
					{calcSteps === 7 && (
						<div
							style={{
								fontSize: 25,
								marginTop: 17,
								color: dark,
								...reveal(t, 27),
							}}
						>
							48 × $125 = $6,000
						</div>
					)}
				</div>
			)}
			<div
				style={{
					...at(23, pressed ? 520 : 437, 500, pressed ? 166 : 249),
					border: "2px solid " + (t < 16.9 ? "#479380" : "#d6e0db"),
					borderRadius: 18,
					background: "white",
					padding: 22,
					fontSize: 25,
					lineHeight: 1.4,
				}}
			>
				{pressed ? (
					<span className="light">Ask about this window…</span>
				) : (
					<>
						{type(t, 11, 15.42, prompt)}
						<span
							style={{
								borderLeft: "2px solid #0a6e57",
								opacity: Math.sin(t * 7) > 0 || t < 15.42 ? 1 : 0,
							}}
						/>
					</>
				)}
				<div
					className="row"
					style={{
						...at(20, pressed ? 88 : 170, 457, 54),
						justifyContent: "space-between",
						fontSize: 21,
					}}
				>
					<div
						style={{
							borderRadius: 10,
							padding: "11px 16px",
							background: "#eef6f3",
							border: "1px solid #cad7d1",
							color: dark,
							boxShadow: `0 0 0 ${show(t, 10.2, 12.7, 0.4) * 5}px #66d3a355`,
						}}
					>
						Background　⌄
					</div>
					<div
						className="agent"
						style={{
							padding: "12px 19px",
							opacity: t < 11 || pressed ? 0.48 : 1,
						}}
					>
						Send ↑
					</div>
				</div>
			</div>
		</div>
	);
}
export function Viewer({ t }: { t: number }) {
	const note = t >= 31.25;
	const running = t < 49.5;
	const z = note
		? ease(t, 31.25, 32)
		: ease(t, 17.98, 18.75) * (1 - ease(t, 30.42, 31.24));
	return (
		<div
			className="sheet"
			style={{ width: 760, height: 712, color: "#192c28" }}
		>
			<div className="bar">
				Window preview{" "}
				<div
					className="row"
					style={{ gap: 12, fontSize: 21, fontWeight: 530, color: dark }}
				>
					<Dot color="#1aaa78" />
					{t < 17.5 || !running ? "Observing" : "Running"}
				</div>
			</div>
			<div className="middle stage" style={{ height: 622 }}>
				{t >= 17.5 && t < 18 && (
					<div style={{ fontSize: 26, fontWeight: 570, color: "#627870" }}>
						Waiting for a window
					</div>
				)}
				<div
					style={{
						position: "absolute",
						opacity: z,
						transform: `translateY(${(1 - z) * 25}px) scale(${0.9 + 0.1 * z})`,
					}}
				>
					{note ? <Note t={t} /> : <Calc t={t} />}
				</div>
			</div>
		</div>
	);
}
function Product({ t }: { t: number }) {
	// The frame opens from the chat to the complete UI, then follows
	// the preview as the agent moves between applications.
	const cropChat = 1 - move(t, [16.88, 18.3], [0, 1]);
	const focusCalc = move(t, [19.45, 20.55, 29.52, 30.85], [0, 1, 1, 0]);
	const focusText = move(t, [32, 33.05, 42, 42.85], [0, 1, 1, 0]);
	const focus = focusCalc + focusText;
	const scale = 0.96 + 0.18 * focus + 0.21 * cropChat;
	const x =
		290 + 672 * cropChat - 21 * focus + 340 * (1 - ease(t, 9.86, 10.96));
	const y = 119 - 110 * cropChat - 116 * focus;
	const inset = (s: number) => s.toFixed(2) + "px";
	const clipPath =
		"inset(" +
		[
			114 * (cropChat + focus),
			816 * cropChat + 28 * focus,
			68 * (cropChat + focus),
			28 * cropChat + 604 * focus,
		]
			.map(inset)
			.join(" ") +
		" round 22px)";
	return (
		<div
			className="app"
			style={{
				...at(x, y, 1392, 894),
				clipPath,
				transformOrigin: "top left",
				transform: `scale(${scale})`,
				opacity: show(t, 9.85, 42.7, 0.58),
			}}
		>
			<div className="row" style={{ ...at(31, 26), gap: 17 }}>
				<Mark size={65} dark />
				<div style={{ fontSize: 34, fontWeight: 710 }}>
					Window Lab
					<div className="light" style={{ fontSize: 19 }}>
						Desktop agent playground
					</div>
				</div>
			</div>
			<div
				style={{
					position: "absolute",
					top: 43,
					right: 37,
					color: dark,
					fontSize: 21,
				}}
			>
				✓　Paired locally
			</div>
			<Chat t={t} />
			<div style={at(604, 114)}>
				<Viewer t={t} />
			</div>
			<div
				className="row light"
				style={{
					...at(35, 841, 1322),
					justifyContent: "space-between",
					fontSize: 19,
				}}
			>
				Task images and prompts go to Amazon Bedrock.
				<span>Local stop　Control + Option + X</span>
			</div>
			{t < 17.45 && (
				<>
					<Pulse x={487} y={749} d={t - 16.875} />
					<div style={{ opacity: show(t, 15.05, 17.45, 0.29) }}>
						<Cursor
							x={move(t, [15.15, 16.6], [552, 493])}
							y={move(t, [15.15, 16.6], [778, 751])}
							scale={move(t, [16.74, 16.87, 17.03], [1, 0.8, 1])}
						/>
					</div>
				</>
			)}
		</div>
	);
}
function Code({ t }: { t: number }) {
	const code =
		'const budget = 7500;|const seats = 48;||function remaining(total) {|  return budget - total;|}||const report = {|  seats,|  currency: "USD",|  approved: true,|};';
	const lines = type(t, 43.25, 50.7, code).split("|");
	return (
		<div
			style={{
				width: 880,
				height: 644,
				borderRadius: 21,
				overflow: "hidden",
				background: "#102321",
				border: "2px solid #28443e",
				boxShadow: "0 40px 130px #0005",
			}}
		>
			<div
				className="middle"
				style={{ height: 70, background: "#1c3430", fontSize: 22 }}
			>
				<div style={at(26, 27)}>
					<Lights />
				</div>
				budget.ts
			</div>
			<div
				className="mono"
				style={{ padding: "28px 33px", lineHeight: "38px", fontSize: 25 }}
			>
				{lines.map((l, i) => (
					<div key={i} style={{ whiteSpace: "pre" }}>
						<span
							style={{ display: "inline-block", width: 53, color: "#65847e" }}
						>
							{String(i + 1).padStart(2, "0")}
						</span>
						{l.split(/(const|return|function|true|\d+|"USD")/g).map((w, j) => (
							<span
								key={j}
								style={{
									color: j % 2 ? (/\d|USD/.test(w) ? warm : mint) : "#d5e5e1",
								}}
							>
								{w}
							</span>
						))}
						{i === lines.length - 1 && (
							<span
								style={{
									borderLeft: "3px solid #acffdb",
									opacity: t < 50.7 || Math.sin(t * 7) > 0 ? 1 : 0,
								}}
							/>
						)}
					</div>
				))}
			</div>
			<Cursor
				x={move(t, [42.65, 45, 48, 50], [693, 557, 705, 620])}
				y={move(t, [42.65, 45, 48, 50], [453, 264, 307, 365])}
				scale={0.8}
			/>
		</div>
	);
}
export function Demo({ t }: { t: number }) {
	return (
		<>
			{t < 42.7 && <Product t={t} />}
			{t >= 19.45 && t < 30.85 && (
				<div
					style={{ ...at(118, 232, 800), opacity: show(t, 19.86, 30.51, 0.45) }}
				>
					<Label>01　/　Calculator</Label>
					<div
						style={{
							...title,
							fontSize: 104,
							marginTop: 40,
							...reveal(t, 20.06),
						}}
					>
						48 licenses.
						<br />
						<span style={{ color: mint }}>$125 each.</span>
					</div>
					<div
						style={{
							marginTop: 65,
							width: 620,
							height: 2,
							background: "#578477",
							transformOrigin: "left",
							transform: "scaleX(" + ease(t, 20.5, 22) + ")",
						}}
					/>
					<div
						style={{
							fontSize: 34,
							color: muted,
							marginTop: 36,
							...reveal(t, 21),
						}}
					>
						Total cost
					</div>
					<div style={{ ...title, fontSize: 116, marginTop: 9, color: warm }}>
						{t < 26.875 ? (
							<span style={{ opacity: 0.35 + Math.sin(5.03 * t) * 0.2 }}>
								···
							</span>
						) : (
							<div style={reveal(t, 26.875)}>$6,000</div>
						)}
					</div>
				</div>
			)}
			{t >= 32.3 && t < 42.4 && (
				<div
					style={{ ...at(118, 276, 790), opacity: show(t, 32.45, 42.38, 0.55) }}
				>
					<Label>02　/　TextEdit</Label>
					<div
						style={{
							...title,
							fontSize: 108,
							marginTop: 40,
							...reveal(t, 32.58),
						}}
					>
						From numbers
						<br />
						to <span style={{ color: mint }}>a note.</span>
					</div>
					<div
						style={{
							fontSize: 40,
							letterSpacing: "-.036em",
							lineHeight: 1.35,
							color: muted,
							marginTop: 44,
							...reveal(t, 33.2),
						}}
					>
						The agent carries the result
						<br />
						into a new document.
					</div>
				</div>
			)}
			<div
				style={{
					...at(116, 281, 760),
					opacity: show(t, 10, 17.55),
					transform: `translateX(${-170 * ease(t, 16.94, 17.9)}px)`,
				}}
			>
				<Label>Background mode</Label>
				<div
					style={{
						...title,
						fontSize: 109,
						marginTop: 38,
						...reveal(t, 10.28),
					}}
				>
					Give it
					<br />
					<span style={{ color: mint }}>one task.</span>
				</div>
				<div
					style={{
						fontSize: 39,
						letterSpacing: "-.04em",
						lineHeight: 1.36,
						color: muted,
						marginTop: 40,
						...reveal(t, 11),
					}}
				>
					Calculate a cost.
					<br />
					Write up the result.
				</div>
			</div>
			{t >= 42 && (
				<div style={{ opacity: show(t, 42, 52.6, 0.6) }}>
					<div
						style={{
							...at(100, 136, 1720),
							textAlign: "center",
							...title,
							fontSize: 83,
							...reveal(t, 42.22),
						}}
					>
						Keep working.{" "}
						<span style={{ color: mint }}>Your cursor stays yours.</span>
					</div>
					<div style={{ ...at(134, 282), ...reveal(t, 42.55) }}>
						<Label>Your editor</Label>
					</div>
					<div style={{ ...at(1092, 282), ...reveal(t, 42.65) }}>
						<Label>Agent preview</Label>
					</div>
					<div style={{ ...at(132, 335), ...reveal(t, 42.55) }}>
						<Code t={t} />
					</div>
					<div style={{ ...at(1086, 335), ...reveal(t, 42.4) }}>
						<div
							style={{
								transformOrigin: "top left",
								transform: "scale(.905)",
								color: "#192c28",
							}}
						>
							<Viewer t={t} />
						</div>
					</div>
				</div>
			)}
		</>
	);
}
