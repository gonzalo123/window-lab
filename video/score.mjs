// An original 96 BPM electronic score. One bar is 150 frames at 60 fps.
// Synthesize the stems offline so the same mix plays in Studio and the export.
import { mkdirSync, writeFileSync } from "node:fs";
const sr = 48000,
	n = sr * 70,
	tau = 2 * Math.PI;
const l = new Float32Array(n),
	r = new Float32Array(n);
let seed = 78;
function noise() {
	seed = (1664525 * seed + 1013904223) >>> 0;
	return seed / 2147483648 - 1;
}
function mix(time, duration, pan, signal) {
	const start = Math.round(time * sr);
	const g1 = Math.sqrt((1 - pan) * 0.5),
		g2 = Math.sqrt((1 + pan) * 0.5);
	for (let i = 0; i < sr * duration && i + start < n; i++) {
		const x = signal(i / sr, i / (sr * duration));
		l[i + start] += x * g1;
		r[i + start] += x * g2;
	}
}
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const sin = Math.sin;
function bell(t, key, amp, pan = 0) {
	const f = tau * hz(key);
	mix(
		t,
		1.52,
		pan,
		(s, q) =>
			amp *
			(1 - Math.exp(-s * 280)) *
			Math.exp(-5.4 * s) *
			(sin(s * f + 0.8 * Math.exp(-14 * s) * sin(s * f * 2)) +
				0.28 * sin(s * f * 2.002) +
				0.085 * sin(s * f * 3.007)),
	);
}
function kick(t) {
	mix(
		t,
		0.44,
		0,
		(s, q) =>
			0.45 *
			Math.exp(-10 * s) *
			Math.min(s * 700, 1) *
			sin(tau * (49 * s + 1.65 * (1 - Math.exp(-s * 64)))),
	);
}
function tick(t, amp, pan = 0, d = 0.064) {
	let prev = 0;
	mix(t, d, pan, (s, q) => {
		const a = noise();
		const y = a - prev;
		prev = a;
		return amp * Math.exp(-q * 6) * (0.58 * y + 0.35 * sin(tau * 1930 * s));
	});
}
function whoosh(at) {
	let v = 0;
	mix(at - 0.68, 1.05, 0, (s, q) => {
		v += 0.085 * (noise() - v);
		return 0.37 * v * Math.exp(-65 * (q - 0.62) ** 2);
	});
}
const chords = [
	[35, 54, 57, 62, 64],
	[31, 55, 59, 62, 66],
	[38, 54, 57, 61, 64],
	[33, 52, 59, 61, 64],
];
for (let bar = 0; bar < 28; bar++) {
	const at = bar * 2.5;
	const [root, ...chord] = bar >= 25 ? [38, 54, 57, 61, 64] : chords[bar % 4];
	const groove = bar >= 4 && bar < 25;
	if (bar < 27) {
		chord.forEach((key, i) => {
			const f = tau * hz(key);
			mix(
				at,
				3.54,
				(i - 1.5) * 0.37,
				(s, q) =>
					0.041 *
					Math.min(1, s * 2.7) *
					Math.min(1, (1 - q) * 3.1) *
					(sin(f * s) + 0.56 * sin(f * s * 1.004) + 0.17 * sin(f * s * 2.002)) *
					(1 - 0.18 * Math.cos((tau * s) / 0.625)),
			);
		});
		for (const beat of groove ? [0, 1.5, 2.5] : [0]) {
			const f = tau * hz(root);
			mix(
				at + beat * 0.625,
				groove ? 0.65 : 2.35,
				0,
				(s, q) =>
					0.22 *
					(1 - Math.exp(-s * 35)) *
					Math.exp(-3.3 * q) *
					(1 - q * q) *
					(sin(f * s) + 0.24 * sin(2 * f * s)),
			);
		}
	}
	if (groove && bar !== 12) {
		for (const beat of [0, 2, 3.5]) kick(at + beat * 0.625);
		for (const b of [1, 3]) {
			tick(at + b * 0.625, 0.112, 0.14, 0.17);
			tick(at + b * 0.625 + 0.018, 0.081, -0.17, 0.145);
		}
		for (let i = 0; i < 4; i++)
			tick(at + (i + 0.5) * 0.625, 0.066, -0.28, 0.092);
	}
	if (bar > 0 && bar < 26) {
		const pattern =
			bar % 2 ? [2, 1, 0, 1, 3, 2, 1, 0] : [0, 2, 1, 3, 2, 1, 0, 2];
		pattern.forEach((j, i) => {
			if ((bar < 4 || bar > 20) && i % 2 === 1) return;
			if (i === 2 && bar % 2 === 1) return;
			const key = chord[j] + (i === 3 ? 12 : 0);
			bell(
				at + i * 0.3125,
				key,
				0.102 * (i % 2 ? 0.59 : 1),
				i % 2 ? 0.38 : -0.32,
			);
			bell(at + i * 0.3125 + 0.46875, key, 0.024, i % 2 ? -0.4 : 0.4);
		});
	}
}
for (const t of [4.375, 10, 17.5, 30.9, 42.5, 52.5, 62.5]) whoosh(t);
for (const [t, k] of [
	[0.45, 69],
	[1.04, 73],
	[1.65, 76],
	[5, 69],
	[5.3, 74],
	[5.62, 78],
	[27, 74],
	[27.16, 78],
	[27.32, 81],
	[31.25, 69],
	[31.49, 76],
	[49, 74],
	[49.17, 78],
	[49.36, 81],
	[62.5, 69],
	[62.8, 74],
	[63.12, 78],
	[65, 81],
	[65.625, 78],
	[66.25, 74],
]) {
	bell(t, k, 0.155);
	bell(t + 0.27, k, 0.039, -0.52);
	bell(t + 0.52, k, 0.027, 0.56);
}
for (const t of [
	4.375, 16.875, 19.375, 20.625, 21.875, 23.125, 24.375, 25.625, 26.875, 33.125,
]) {
	tick(t, 0.17, 0.22);
	tick(t + 0.043, 0.098, -0.2);
	mix(
		t,
		0.1,
		0.25,
		(s) =>
			0.23 *
			Math.exp(-66 * s) *
			sin(2 * Math.PI * (780 * s + 3 * (1 - Math.exp(-70 * s)))),
	);
}
for (const [a, b] of [
	[11, 15.42],
	[34.125, 36.1],
	[37, 38.65],
	[39, 40.9],
	[43.5, 48.55],
]) {
	for (let t = a; t < b; t += 0.082 + 0.032 * noise())
		tick(t, 0.044 + noise() * 0.014, noise() * 0.42, 0.041);
}
const buf = Buffer.alloc(44 + 4 * n);
buf.write("RIFF");
buf.writeUInt32LE(buf.length - 8, 4);
buf.write("WAVEfmt ", 8);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(sr, 24);
buf.writeUInt32LE(sr * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write("data", 36);
buf.writeUInt32LE(n * 4, 40);
for (let i = 0; i < n; i++) {
	const gain = 28500 * Math.min(1, i / (0.2 * sr), (n - i) / (2.9 * sr));
	buf.writeInt16LE(Math.round(gain * Math.tanh(l[i] * 1.87)), 44 + i * 4);
	buf.writeInt16LE(Math.round(gain * Math.tanh(r[i] * 1.87)), 46 + i * 4);
}
mkdirSync("public", { recursive: true });
writeFileSync("public/score.wav", buf);
