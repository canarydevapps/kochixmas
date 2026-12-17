import { r as __toESM } from "./rolldown-runtime-nwr4M8im.js";
import { f as useFrame, g as require_react, m as require_jsx_runtime, o as Canvas } from "./r3f-KJj2jny5.js";
import { t as require_client } from "./react-DZdFA0na.js";
import { A as DANCE_ZONE_CENTRE, C as JETTY, D as DJ_SEED, E as WALKWAY, F as SPEAKER_STACKS, I as suggestedCrowdCount, L as localPose, M as RAIN_TREE_CENTRE, N as RIG_FOOTPRINT, O as createBeatClock, P as RIG_ORIGIN, S as CHANNEL, T as TREE, _ as AvatarRig, a as decodeServerMessage, b as strideLengthFor, c as encodeHello, d as encodeVoice, f as toPlayerState, g as setJoystickAxes, h as releaseJoystick, i as STATE, j as DANCE_ZONE_POLYGON, k as CANOPY_HALF_SPREAD, l as encodeMove, m as computeDaylightForHour, n as PING_INTERVAL_MS, o as dequantPos, p as computeDaylight, s as dequantYaw, t as Scene, u as encodePing, v as GAIT_PARAM_DAMP, w as OPEN_WATER, x as BRIDGE, y as WALK_SPEED } from "./perf-CjMYqEmS.js";
// \0vite/modulepreload-polyfill.js
(function polyfill() {
	const relList = document.createElement("link").relList;
	if (relList && relList.supports && relList.supports("modulepreload")) return;
	for (const link of document.querySelectorAll("link[rel=\"modulepreload\"]")) processPreload(link);
	new MutationObserver((mutations) => {
		for (const mutation of mutations) {
			if (mutation.type !== "childList") continue;
			for (const node of mutation.addedNodes) if (node.tagName === "LINK" && node.rel === "modulepreload") processPreload(node);
		}
	}).observe(document, {
		childList: true,
		subtree: true
	});
	function getFetchOpts(link) {
		const fetchOpts = {};
		if (link.integrity) fetchOpts.integrity = link.integrity;
		if (link.referrerPolicy) fetchOpts.referrerPolicy = link.referrerPolicy;
		if (link.crossOrigin === "use-credentials") fetchOpts.credentials = "include";
		else if (link.crossOrigin === "anonymous") fetchOpts.credentials = "omit";
		else fetchOpts.credentials = "same-origin";
		return fetchOpts;
	}
	function processPreload(link) {
		if (link.ep) return;
		link.ep = true;
		const fetchOpts = getFetchOpts(link);
		fetch(link.href, fetchOpts);
	}
})();
// src/index.css
var import_react = /* @__PURE__ */ __toESM(require_react(), 1);
var import_client = /* @__PURE__ */ __toESM(require_client(), 1);
// src/audio/dsp.ts
/**
* The little DSP kit every synthesised sound in this engine is built from.
*
* Its own module, and not part of placeholders.ts, for one structural reason:
* placeholders.ts owns the registry of renderers, and the renderers
* (footstepSynth, ambienceSynth) need these helpers. Leaving them in the
* registry module made the import graph a cycle, which ES modules tolerate
* right up until someone moves a const to module scope and gets a temporal
* dead zone instead of a footstep.
*
* Deliberately dependency-free: the audio engine has to be able to boot from a
* tap on the entry screen, before the 3D world's module graph exists.
*/
/**
* Deterministic PRNG (mulberry32), mirroring `src/world/layout.ts` so the same
* trick is used in both halves of the project. Deliberately duplicated rather
* than imported: the audio engine must be able to boot before the 3D world
* module graph exists (it is unlocked from a tap on the entry screen).
*/
function createRng(seed) {
	let s = seed >>> 0;
	return () => {
		s = s + 0x6d2b79f5 >>> 0;
		let t = Math.imul(s ^ s >>> 15, 1 | s);
		t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
		return ((t ^ t >>> 14) >>> 0) / 4294967296;
	};
}
/** One-pole low-pass. `cutoff` in Hz. Cheap, stable, good enough for noise beds. */
function onePoleCoefficient(cutoffHz, sampleRate) {
	return Math.exp(-2 * Math.PI * cutoffHz / sampleRate);
}
/**
* Two-pole resonator — the voice-like formants in the crowd bed. Returns a
* stateful step function so each resonator keeps its own history.
*/
function createResonator(freqHz, q, sampleRate) {
	const w = 2 * Math.PI * freqHz / sampleRate;
	const r = Math.exp(-w / (2 * q));
	const a1 = 2 * r * Math.cos(w);
	const a2 = -(r * r);
	let y1 = 0;
	let y2 = 0;
	return (x) => {
		const y = x * (1 - r) + a1 * y1 + a2 * y2;
		y2 = y1;
		y1 = y;
		return y;
	};
}
/**
* Make a looping buffer seamless by crossfading its tail back over its head.
* Without this every loop point clicks, and a click every 8 seconds is exactly
* the kind of artefact that gets blamed on the panner instead of the asset.
* The buffer gets `fade` seconds shorter.
*/
function sealLoop(data, fadeSamples) {
	const out = new Float32Array(data.length - fadeSamples);
	out.set(data.subarray(0, out.length));
	for (let i = 0; i < fadeSamples; i++) {
		const t = i / fadeSamples;
		const a = Math.cos(t * Math.PI * .5);
		const b = Math.sin(t * Math.PI * .5);
		out[i] = (out[i] ?? 0) * b + (data[out.length + i] ?? 0) * a;
	}
	return out;
}
/** Peak-normalise to `peak` so placeholders do not blow the mix apart. */
function normalise(channels, peak) {
	let max = 0;
	for (const ch of channels) for (let i = 0; i < ch.length; i++) max = Math.max(max, Math.abs(ch[i] ?? 0));
	if (max <= 1e-6) return;
	const k = peak / max;
	for (const ch of channels) for (let i = 0; i < ch.length; i++) ch[i] = (ch[i] ?? 0) * k;
}
// src/audio/ambienceSynth.ts
/**
* AMBIENCE, SYNTHESISED — air, leaves and water.
*
* Like the footsteps, these three are sounds synthesis actually gets right:
* they are all filtered noise with structure, and none of them carries
* recognisable content that a listener could catch us faking. (A chenda or a
* vendor's call is the opposite, which is why neither is synthesised anywhere
* in this engine — see placeholders.ts.)
*
* All three are LOOPS, and the two rules every loop here obeys:
*
*  1. The modulation only uses periods that divide the loop exactly, so the
*     envelope is continuous across the splice as well as the noise.
*  2. Discrete events (a wave lapping) are never placed inside the crossfade
*     region, so no event is ever heard cut in half.
*/
/**
* The air of the place: the bed that plays everywhere, under everything.
*
* Mostly below 700 Hz with a thin top, and so slow that you stop hearing it
* within seconds — which is the point. Its job is to stop the world sounding
* like an anechoic chamber between the things you can actually name.
*/
function renderBreeze(sampleRate) {
	const loopSeconds = 9;
	const fade = Math.floor(sampleRate * 1.6);
	const n = Math.floor(sampleRate * loopSeconds) + fade;
	const period = sampleRate * loopSeconds;
	const out = [new Float32Array(n), new Float32Array(n)];
	for (let c = 0; c < 2; c++) {
		const rng = createRng(2578 + c * 4409);
		const bodyA = onePoleCoefficient(260, sampleRate);
		const topA = onePoleCoefficient(2600, sampleRate);
		let body = 0;
		let top = 0;
		const ch = out[c];
		for (let i = 0; i < n; i++) {
			const white = rng() * 2 - 1;
			body = body * bodyA + white * (1 - bodyA);
			top = top * topA + white * (1 - topA);
			const p = i % period / period;
			const swell = .6 + .26 * Math.sin(2 * Math.PI * p + c * 1.1) + .14 * Math.sin(4 * Math.PI * p + 2.3);
			ch[i] = body * 3.4 * swell + (white - top) * .06 * swell;
		}
	}
	const sealed = out.map((ch) => sealLoop(ch, fade));
	normalise(sealed, .5);
	return sealed;
}
/**
* The rain tree's canopy in the breeze.
*
* The tree is 69 m across with a 25 m apex, so what you hear standing under it
* is thousands of small leaves at once: a bright, dry rustle that comes in
* gusts, with the occasional low creak as a limb loads. The ~150 clay bells
* hung in it are NOT baked in here — a bell every eight seconds in a loop is
* the most obviously artificial sound a world can make. They are fired as
* one-shots from scattered points in the crown instead (see useSpatialAudio).
*/
function renderCanopy(sampleRate) {
	const loopSeconds = 10;
	const fade = Math.floor(sampleRate * 1.5);
	const n = Math.floor(sampleRate * loopSeconds) + fade;
	const period = sampleRate * loopSeconds;
	const out = [new Float32Array(n), new Float32Array(n)];
	for (let c = 0; c < 2; c++) {
		const rng = createRng(7855 + c * 6151);
		const leafA = onePoleCoefficient(5200, sampleRate);
		const dullA = onePoleCoefficient(1300, sampleRate);
		let leaf = 0;
		let dull = 0;
		let gust = 0;
		const gustA = onePoleCoefficient(.55, sampleRate);
		const creak = createResonator(148, 26, sampleRate);
		let creakDrive = 0;
		const creakA = onePoleCoefficient(2.2, sampleRate);
		const ch = out[c];
		for (let i = 0; i < n; i++) {
			const white = rng() * 2 - 1;
			leaf = leaf * leafA + white * (1 - leafA);
			dull = dull * dullA + white * (1 - dullA);
			gust = gust * gustA + white * (1 - gustA);
			creakDrive = creakDrive * creakA + white * (1 - creakA);
			const p = i % period / period;
			const breath = .55 + .45 * Math.sin(2 * Math.PI * p + c * .7);
			const g = Math.max(0, .35 + gust * 26) * breath;
			ch[i] = (leaf - dull) * 3.6 * g + creak(creakDrive * 12) * .5 * g * g;
		}
	}
	const sealed = out.map((ch) => sealLoop(ch, fade));
	normalise(sealed, .6);
	return sealed;
}
/**
* Water lapping a bank — the channel and the backwater edge, not surf.
*
* A backwater does not break: it slaps. So this is a quiet continuous wash
* with discrete LAP events scattered through it, each one a swell of
* mid-filtered noise with a small bright slap at its head. The gaps between
* laps are as much of the sound as the laps.
*
* MONO, unlike the breeze and the canopy, and for a reason rather than to save
* the 2 MB: the bank is a LINE of emitters every 18 m, each panned to where it
* actually is. A stereo buffer would give every one of them the same fake
* width on top of its real position, which is the sound of a wide recording
* being panned rather than the sound of a bank.
*/
function renderWaterLap(sampleRate) {
	const loopSeconds = 11;
	const fade = Math.floor(sampleRate * 1.3);
	const body = Math.floor(sampleRate * loopSeconds);
	const n = body + fade;
	const out = [new Float32Array(n)];
	const LAP_SECONDS = .75;
	for (let c = 0; c < out.length; c++) {
		const rng = createRng(425 + c * 2749);
		const env = new Float32Array(n);
		const latest = body - Math.floor(LAP_SECONDS * sampleRate);
		let at = Math.floor(rng() * 1.2 * sampleRate);
		while (at < latest) {
			const amp = .45 + .55 * rng();
			const length = (.3 + .45 * rng()) * sampleRate;
			for (let i = 0; i < length && at + i < n; i++) {
				const w = i / length;
				const shape = Math.pow(Math.sin(Math.PI * Math.pow(w, .55)), 1.6);
				env[at + i] += amp * shape;
			}
			at += Math.max(1, Math.floor((.7 + rng() * 2.1) * sampleRate));
		}
		const washA = onePoleCoefficient(420, sampleRate);
		const slapA = onePoleCoefficient(2300, sampleRate);
		const dullA = onePoleCoefficient(700, sampleRate);
		let wash = 0;
		let slap = 0;
		let dull = 0;
		const ch = out[c];
		for (let i = 0; i < n; i++) {
			const white = rng() * 2 - 1;
			wash = wash * washA + white * (1 - washA);
			slap = slap * slapA + white * (1 - slapA);
			dull = dull * dullA + white * (1 - dullA);
			const e = Math.min(env[i], 1.6);
			ch[i] = wash * (.55 + 2.8 * e) * 2.2 + (slap - dull) * e * e * 1.4;
		}
	}
	const sealed = out.map((ch) => sealLoop(ch, fade));
	normalise(sealed, .62);
	return sealed;
}
// src/audio/footstepSynth.ts
/**
* The six surfaces. Tuned by ear against what each place actually is:
*
*   grass   the festival ground itself — dry December grass over packed earth
*   stone   the promenade paving and the lanes
*   sand    the strip the water has wetted, where the ground gives
*   tar     metalled road (kept for when the streets come back)
*   wood    the jetty's planks, suspended over water
*   bridge  the arch bridge's deck — a hollow box that booms
*/
var RECIPES = {
	grass: {
		seconds: .24,
		peak: .5,
		thumpHz: 74,
		thumpDecay: .042,
		thumpAmp: .55,
		grainHz: 2600,
		grainQ: 1.6,
		grainAmp: 1,
		grains: 13,
		grainSpread: .055,
		grainDecay: .009,
		scuffHz: 1500,
		scuffDecay: .07,
		scuffAmp: .3,
		modes: []
	},
	stone: {
		seconds: .2,
		peak: .62,
		thumpHz: 96,
		thumpDecay: .028,
		thumpAmp: .4,
		grainHz: 4200,
		grainQ: 1.1,
		grainAmp: .85,
		grains: 4,
		grainSpread: .012,
		grainDecay: .006,
		scuffHz: 3200,
		scuffDecay: .022,
		scuffAmp: .22,
		modes: [{
			hz: 880,
			decay: .03,
			amp: .3
		}]
	},
	sand: {
		seconds: .32,
		peak: .42,
		thumpHz: 58,
		thumpDecay: .055,
		thumpAmp: .42,
		grainHz: 1500,
		grainQ: .8,
		grainAmp: .75,
		grains: 22,
		grainSpread: .1,
		grainDecay: .016,
		scuffHz: 900,
		scuffDecay: .14,
		scuffAmp: .6,
		modes: []
	},
	tar: {
		seconds: .21,
		peak: .55,
		thumpHz: 88,
		thumpDecay: .032,
		thumpAmp: .45,
		grainHz: 3100,
		grainQ: 1.2,
		grainAmp: .7,
		grains: 6,
		grainSpread: .02,
		grainDecay: .007,
		scuffHz: 2200,
		scuffDecay: .035,
		scuffAmp: .28,
		modes: []
	},
	wood: {
		seconds: .36,
		peak: .66,
		thumpHz: 110,
		thumpDecay: .05,
		thumpAmp: .5,
		grainHz: 3400,
		grainQ: 1.4,
		grainAmp: .5,
		grains: 3,
		grainSpread: .01,
		grainDecay: .005,
		scuffHz: 2600,
		scuffDecay: .03,
		scuffAmp: .18,
		modes: [
			{
				hz: 184,
				decay: .16,
				amp: .55
			},
			{
				hz: 327,
				decay: .1,
				amp: .3
			},
			{
				hz: 521,
				decay: .07,
				amp: .16
			}
		]
	},
	bridge: {
		seconds: .5,
		peak: .78,
		thumpHz: 62,
		thumpDecay: .09,
		thumpAmp: .72,
		grainHz: 5200,
		grainQ: 1.6,
		grainAmp: .5,
		grains: 3,
		grainSpread: .008,
		grainDecay: .004,
		scuffHz: 3600,
		scuffDecay: .03,
		scuffAmp: .2,
		modes: [
			{
				hz: 88,
				decay: .3,
				amp: .7
			},
			{
				hz: 139,
				decay: .19,
				amp: .4
			},
			{
				hz: 1840,
				decay: .05,
				amp: .1
			}
		]
	}
};
/**
* One footstep, mono. Mono deliberately: the engine's StereoPannerNode places
* it, and a step at your own feet has no stereo image of its own worth keeping.
*/
function renderFootstep(sampleRate, surface, variant) {
	const r = RECIPES[surface];
	const n = Math.max(1, Math.floor(sampleRate * r.seconds));
	const out = new Float32Array(n);
	const rng = createRng(61447 + variant * 7717 + surface.charCodeAt(0) * 131);
	const env = new Float32Array(n);
	const onsets = Math.max(1, Math.round(r.grains));
	for (let g = 0; g < onsets; g++) {
		const u = rng();
		const at = Math.floor(u * u * r.grainSpread * sampleRate);
		const amp = .35 + .65 * rng();
		const decay = r.grainDecay * (.6 + .8 * rng());
		for (let i = at; i < n; i++) {
			const e = amp * Math.exp(-(i - at) / (decay * sampleRate));
			if (e < 1e-4) break;
			env[i] += e;
		}
	}
	const grainBand = createResonator(r.grainHz, r.grainQ, sampleRate);
	const scuffA = onePoleCoefficient(r.scuffHz, sampleRate);
	const thumpA = onePoleCoefficient(r.thumpHz * 2.2, sampleRate);
	let scuff = 0;
	let thumpNoise = 0;
	for (let i = 0; i < n; i++) {
		const t = i / sampleRate;
		const white = rng() * 2 - 1;
		let v = grainBand(white) * Math.min(env[i], 3) * r.grainAmp;
		thumpNoise = thumpNoise * thumpA + white * (1 - thumpA);
		const pitchDrop = Math.exp(-t / (r.thumpDecay * .7));
		v += (thumpNoise * 4 + Math.sin(2 * Math.PI * r.thumpHz * (1 + .5 * pitchDrop) * t) * .5) * Math.exp(-t / r.thumpDecay) * r.thumpAmp;
		for (const m of r.modes) v += Math.sin(2 * Math.PI * m.hz * t + variant) * m.amp * Math.exp(-t / m.decay);
		scuff = scuff * scuffA + white * (1 - scuffA);
		const slide = Math.min(1, t / .012) * Math.exp(-t / r.scuffDecay);
		v += scuff * slide * r.scuffAmp * 3;
		out[i] = v * Math.min(1, t / .001);
	}
	const tail = Math.min(n, Math.floor(sampleRate * .008));
	for (let i = 0; i < tail; i++) out[n - 1 - i] *= i / tail;
	const channels = [out];
	normalise(channels, r.peak);
	return channels;
}
// src/audio/placeholders.ts
/**
* PLACEHOLDER — sea wash. Awaiting a real recording of the surf at Fort Kochi
* beach / the breakwater.
*
* Brown-ish noise for the body of the water, a band of hiss for the gravel
* rattle as a wave drains, and a swell envelope built only from LFO periods
* that divide the loop exactly — so the envelope, like the noise, is seamless.
*/
function renderSeaWash(sampleRate) {
	const loopSeconds = 9;
	const fade = Math.floor(sampleRate * 1.2);
	const n = Math.floor(sampleRate * loopSeconds) + fade;
	const out = [new Float32Array(n), new Float32Array(n)];
	const period = sampleRate * loopSeconds;
	for (let c = 0; c < 2; c++) {
		const rng = createRng(1514 + c * 977);
		const lowA = onePoleCoefficient(320, sampleRate);
		const hissA = onePoleCoefficient(1400, sampleRate);
		let low = 0;
		let hiss = 0;
		const ch = out[c];
		for (let i = 0; i < n; i++) {
			const white = rng() * 2 - 1;
			low = low * lowA + white * (1 - lowA);
			hiss = hiss * hissA + white * (1 - hissA);
			const high = white - hiss;
			const p = i % period / period;
			const s = (.45 * Math.sin(2 * Math.PI * p + c * .6) + .33 * Math.sin(4 * Math.PI * p + 1.7 + c * .4) + .22 * Math.sin(6 * Math.PI * p + 3.1) + 1) * .5;
			const breaking = s * s * s;
			ch[i] = low * (.35 + .65 * s) * 3.2 + high * breaking * .5;
		}
	}
	const sealed = out.map((ch) => sealLoop(ch, fade));
	normalise(sealed, .7);
	return sealed;
}
/**
* PLACEHOLDER — crowd murmur bed. Awaiting a real recording of a packed Parade
* Ground. One voice-shaped layer only: the engine stacks and pans several
* instances of this at the actual cluster centroids, so the "crowd" is made of
* many quiet beds rather than one loud loop (see useSpatialAudio).
*/
function renderCrowdMurmur(sampleRate) {
	const loopSeconds = 7;
	const fade = Math.floor(sampleRate * 1);
	const n = Math.floor(sampleRate * loopSeconds) + fade;
	const out = [new Float32Array(n), new Float32Array(n)];
	for (let c = 0; c < 2; c++) {
		const rng = createRng(0xc0ffee + c * 7919);
		const formants = [
			{
				res: createResonator(430, 7, sampleRate),
				amp: 1
			},
			{
				res: createResonator(820, 9, sampleRate),
				amp: .7
			},
			{
				res: createResonator(1320, 11, sampleRate),
				amp: .45
			},
			{
				res: createResonator(2100, 13, sampleRate),
				amp: .22
			}
		];
		const rumbleA = onePoleCoefficient(180, sampleRate);
		let rumble = 0;
		let flutter = 0;
		const flutterA = onePoleCoefficient(3.5, sampleRate);
		const ch = out[c];
		for (let i = 0; i < n; i++) {
			const white = rng() * 2 - 1;
			rumble = rumble * rumbleA + white * (1 - rumbleA);
			flutter = flutter * flutterA + white * (1 - flutterA);
			let v = 0;
			for (const f of formants) v += f.res(white) * f.amp;
			ch[i] = (v * 2.4 + rumble * 1.6) * (.75 + flutter * 9);
		}
	}
	const sealed = out.map((ch) => sealLoop(ch, fade));
	normalise(sealed, .55);
	return sealed;
}
/**
* PLACEHOLDER — bell. Stands in for the rain tree's clay bells and, pitched
* down by the engine, the Santa Cruz Basilica bells at midnight. Awaiting real
* recordings of both (they sound nothing alike; one stand-in is a stopgap).
*
* Additive inharmonic partials with per-partial decay, which is what makes a
* struck body sound struck rather than plucked, plus a short noise strike.
*/
function renderBell(sampleRate) {
	const n = Math.floor(sampleRate * 3.2);
	const out = [new Float32Array(n), new Float32Array(n)];
	const f0 = 1180;
	const partials = [
		{
			ratio: 1,
			amp: 1,
			decay: 1.9
		},
		{
			ratio: 2.76,
			amp: .62,
			decay: 1.1
		},
		{
			ratio: 5.4,
			amp: .34,
			decay: .6
		},
		{
			ratio: 8.93,
			amp: .18,
			decay: .33
		},
		{
			ratio: 13.34,
			amp: .08,
			decay: .19
		}
	];
	const rng = createRng(48657);
	for (let i = 0; i < n; i++) {
		const t = i / sampleRate;
		let v = 0;
		for (const p of partials) v += Math.sin(2 * Math.PI * f0 * p.ratio * t) * p.amp * Math.exp(-t / p.decay);
		const strike = (rng() * 2 - 1) * Math.exp(-t / .006) * .8;
		const s = v * .3 + strike;
		const a = out[0];
		const b = out[1];
		a[i] = s;
		if (i > 7) b[i] = (a[i - 7] ?? 0) * .95;
	}
	normalise(out, .8);
	return out;
}
/**
* PLACEHOLDER — firework report. Awaiting real recordings (ideally two: a close
* crack and a distant boom). The engine shapes this one buffer by distance:
* close plays it dry and bright, far plays it low-passed with an echo tail, so
* even a single stand-in exercises the distance-colour path properly.
*/
function renderFireworkBoom(sampleRate) {
	const n = Math.floor(sampleRate * 2.4);
	const out = [new Float32Array(n), new Float32Array(n)];
	for (let c = 0; c < 2; c++) {
		const rng = createRng(61886 + c * 331);
		const bodyA = onePoleCoefficient(140, sampleRate);
		const rumbleA = onePoleCoefficient(650, sampleRate);
		let body = 0;
		let rumble = 0;
		const ch = out[c];
		for (let i = 0; i < n; i++) {
			const t = i / sampleRate;
			const white = rng() * 2 - 1;
			body = body * bodyA + white * (1 - bodyA);
			rumble = rumble * rumbleA + white * (1 - rumbleA);
			const attack = Math.min(1, t / .002);
			const crack = white * Math.exp(-t / .035) * .9;
			const thump = body * Math.exp(-t / .28) * 7;
			const sweep = Math.sin(2 * Math.PI * (52 - 26 * Math.min(1, t / .5)) * t) * Math.exp(-t / .22) * .6;
			const tail = rumble * Math.exp(-t / 1.1) * 1.1;
			ch[i] = attack * (crack + thump + sweep + tail);
		}
	}
	normalise(out, .92);
	return out;
}
var RENDERERS = {
	sea_wash: renderSeaWash,
	crowd_murmur: renderCrowdMurmur,
	bell: renderBell,
	firework_boom: renderFireworkBoom,
	breeze: renderBreeze,
	canopy: renderCanopy,
	water_lap: renderWaterLap,
	step_grass: (sr, v) => renderFootstep(sr, "grass", v),
	step_stone: (sr, v) => renderFootstep(sr, "stone", v),
	step_sand: (sr, v) => renderFootstep(sr, "sand", v),
	step_tar: (sr, v) => renderFootstep(sr, "tar", v),
	step_wood: (sr, v) => renderFootstep(sr, "wood", v),
	step_bridge: (sr, v) => renderFootstep(sr, "bridge", v)
};
/** Which placeholders are safe to loop (the beds); the hits are one-shots. */
var PLACEHOLDER_LOOPS = {
	sea_wash: true,
	crowd_murmur: true,
	bell: false,
	firework_boom: false,
	breeze: true,
	canopy: true,
	water_lap: true,
	step_grass: false,
	step_stone: false,
	step_sand: false,
	step_tar: false,
	step_wood: false,
	step_bridge: false
};
/**
* How many independent renderings each id has. More than one only where the
* sound fires repeatedly and fast enough that a single buffer would be heard
* as a repeat — i.e. the footsteps. See footstepSynth.ts.
*/
function placeholderVariants(id) {
	return id.startsWith("step_") ? 6 : 1;
}
/**
* Render a placeholder into a buffer for `ctx`. Synchronous and pure given the
* sample rate and variant; the engine caches the result, since rendering nine
* seconds of noise is a few milliseconds of work we only want to do once.
*/
function renderPlaceholder(ctx, id, variant = 0) {
	const channels = RENDERERS[id](ctx.sampleRate, variant);
	const length = channels[0]?.length ?? 1;
	const buffer = ctx.createBuffer(channels.length, length, ctx.sampleRate);
	for (let c = 0; c < channels.length; c++) {
		const data = channels[c];
		if (data) buffer.getChannelData(c).set(data);
	}
	return buffer;
}
// src/audio/sources.ts
var FOOTSTEP_BY_SURFACE = {
	tar: "footstep_tar",
	sand: "footstep_sand",
	grass: "footstep_grass",
	stone: "footstep_stone",
	wood: "footstep_wood",
	bridge: "footstep_bridge"
};
/**
* The table.
*
* TODO(audio): every `url: null` below is awaiting a licensed recording. The
* ones marked SYNTHESISED are the exception — they are finished.
*/
var SOURCES = {
	bed_open: {
		id: "bed_open",
		url: null,
		placeholder: "breeze",
		near: 0,
		far: 0,
		loop: true,
		bus: "ambience",
		gain: .34,
		global: true,
		note: "SYNTHESISED. The air of the place, under everything. Its level is trimmed by zone (see zones.ts): quiet under the canopy where the leaves take over, up on the bridge where you are out over open water."
	},
	dj_stage: {
		id: "dj_stage",
		url: null,
		placeholder: null,
		near: 18,
		far: 260,
		loop: true,
		bus: "music",
		gain: .95,
		bassOnlyBeyond: 45,
		bassHz: 150,
		note: "SYNTHESISED (djMusic.ts), standing in for a licensed music bed — this one needs a sync licence, not a field recording. The near/far/bass numbers here are read by djMusic, so retuning the PA happens in this row."
	},
	sea_waves: {
		id: "sea_waves",
		url: null,
		placeholder: "sea_wash",
		near: 12,
		far: 110,
		loop: true,
		bus: "ambience",
		gain: .55,
		note: "PLACEHOLDER (sea_wash). The open backwater, which has fetch enough to wash rather than lap. Emitted every 18 m along the real water edge, never as one point source."
	},
	water_lap: {
		id: "water_lap",
		url: null,
		placeholder: "water_lap",
		near: 7,
		far: 62,
		loop: true,
		bus: "ambience",
		gain: .6,
		note: "SYNTHESISED. The 26 m channel under the bridge: enclosed water that slaps a bank rather than breaking. Emitted along the channel edge every 18 m."
	},
	rain_tree_bells: {
		id: "rain_tree_bells",
		url: null,
		placeholder: "canopy",
		near: 12,
		far: 85,
		loop: true,
		bus: "ambience",
		gain: .6,
		note: "SYNTHESISED (canopy). The crown of the rain tree in the breeze — 69 m of leaves, gusting. The ~150 clay bells are NOT in this loop; they are fired as one-shots from scattered points in the crown."
	},
	rain_tree_chime: {
		id: "rain_tree_chime",
		url: null,
		placeholder: "bell",
		near: 8,
		far: 55,
		loop: false,
		bus: "ambience",
		gain: .4,
		maxVoices: 8,
		note: "PLACEHOLDER (bell). One clay bell struck. Fired sparsely while you are near the tree, and in a flurry by pulse() when the light theme changes."
	},
	chenda_drums: {
		id: "chenda_drums",
		url: null,
		placeholder: null,
		near: 10,
		far: 100,
		loop: true,
		bus: "music",
		gain: .85,
		note: "SILENT. Chenda melam. AWAITING RECORDING — a chenda cannot be synthesised convincingly and a bad fake would be worse than the silence."
	},
	pappanji_fire: {
		id: "pappanji_fire",
		url: null,
		placeholder: null,
		near: 20,
		far: 90,
		loop: true,
		bus: "ambience",
		gain: .8,
		note: "SILENT. Pappanji burning, only after midnight. AWAITING RECORDING. (A large fire is one of the few beds synthesis could take on later; it is not attempted here.)"
	},
	vendor_chai: {
		id: "vendor_chai",
		url: null,
		placeholder: null,
		near: 3,
		far: 16,
		loop: true,
		bus: "voice",
		gain: .6,
		note: "SILENT. Chai stall: kettle, glasses, the call. AWAITING RECORDING."
	},
	vendor_snacks: {
		id: "vendor_snacks",
		url: null,
		placeholder: null,
		near: 3,
		far: 16,
		loop: true,
		bus: "voice",
		gain: .6,
		note: "SILENT. Fried snacks: oil, tongs, paper. AWAITING RECORDING."
	},
	vendor_fish: {
		id: "vendor_fish",
		url: null,
		placeholder: null,
		near: 3,
		far: 16,
		loop: true,
		bus: "voice",
		gain: .6,
		note: "SILENT. Fish grill: ice, haggling, the grill. AWAITING RECORDING."
	},
	vendor_balloons: {
		id: "vendor_balloons",
		url: null,
		placeholder: null,
		near: 3,
		far: 16,
		loop: true,
		bus: "voice",
		gain: .5,
		note: "SILENT. Balloon and whistle seller. AWAITING RECORDING."
	},
	vendor_trinkets: {
		id: "vendor_trinkets",
		url: null,
		placeholder: null,
		near: 3,
		far: 16,
		loop: true,
		bus: "voice",
		gain: .5,
		note: "SILENT. Trinket stall: light-up toys, bangles. AWAITING RECORDING."
	},
	vehicle_scooter: {
		id: "vehicle_scooter",
		url: null,
		placeholder: null,
		near: 5,
		far: 35,
		loop: true,
		bus: "sfx",
		gain: .7,
		doppler: true,
		note: "SILENT, and PARKED: the street network is not mounted, so nothing drives near the festival. AWAITING RECORDING. The Doppler path is kept wired for when traffic returns."
	},
	vehicle_auto: {
		id: "vehicle_auto",
		url: null,
		placeholder: null,
		near: 5,
		far: 35,
		loop: true,
		bus: "sfx",
		gain: .7,
		doppler: true,
		note: "SILENT, and PARKED with the traffic. AWAITING RECORDING."
	},
	vehicle_car: {
		id: "vehicle_car",
		url: null,
		placeholder: null,
		near: 5,
		far: 35,
		loop: true,
		bus: "sfx",
		gain: .6,
		doppler: true,
		note: "SILENT, and PARKED with the traffic. AWAITING RECORDING."
	},
	church_bells: {
		id: "church_bells",
		url: null,
		placeholder: "bell",
		near: 40,
		far: 400,
		loop: false,
		bus: "sfx",
		gain: 1,
		maxVoices: 4,
		note: "PLACEHOLDER (bell, pitched down). Midnight. No church is mounted on the composed site, so this only sounds if something calls churchBells()."
	},
	fishing_nets_creak: {
		id: "fishing_nets_creak",
		url: null,
		placeholder: null,
		near: 5,
		far: 22,
		loop: true,
		bus: "ambience",
		gain: .55,
		note: "SILENT. Timber creak, rope, pulley. AWAITING RECORDING. Not emitted on the composed site: there are no fishing nets in it."
	},
	crowd_murmur: {
		id: "crowd_murmur",
		url: null,
		placeholder: "crowd_murmur",
		near: 4,
		far: 70,
		loop: true,
		bus: "voice",
		gain: .5,
		maxVoices: 6,
		note: "PLACEHOLDER (crowd_murmur). Several quiet instances at the dance floor, the stall ring and the park rather than one loud loop, so the crowd has a shape you can walk into."
	},
	crowd_cheer: {
		id: "crowd_cheer",
		url: null,
		placeholder: null,
		near: 5,
		far: 90,
		loop: false,
		bus: "voice",
		gain: .8,
		maxVoices: 6,
		note: "SILENT. A cheer, spreading outward through the crowd. AWAITING RECORDING — a crowd cheer is the one crowd sound synthesis cannot carry."
	},
	footstep_tar: {
		id: "footstep_tar",
		url: null,
		placeholder: "step_tar",
		near: 1.5,
		far: 14,
		loop: false,
		bus: "sfx",
		gain: .55,
		maxVoices: 6,
		note: "SYNTHESISED. Metalled road. Unreachable on the composed site (no streets are mounted); kept for when they return."
	},
	footstep_sand: {
		id: "footstep_sand",
		url: null,
		placeholder: "step_sand",
		near: 1.5,
		far: 14,
		loop: false,
		bus: "sfx",
		gain: .5,
		maxVoices: 6,
		note: "SYNTHESISED. The wetted strip at the water line, which is also where the avatar slows down."
	},
	footstep_grass: {
		id: "footstep_grass",
		url: null,
		placeholder: "step_grass",
		near: 1.5,
		far: 14,
		loop: false,
		bus: "sfx",
		gain: .5,
		maxVoices: 6,
		note: "SYNTHESISED. The festival ground itself: dry December grass over packed earth. The default surface."
	},
	footstep_stone: {
		id: "footstep_stone",
		url: null,
		placeholder: "step_stone",
		near: 1.5,
		far: 16,
		loop: false,
		bus: "sfx",
		gain: .58,
		maxVoices: 6,
		note: "SYNTHESISED. The promenade paving."
	},
	footstep_wood: {
		id: "footstep_wood",
		url: null,
		placeholder: "step_wood",
		near: 1.5,
		far: 20,
		loop: false,
		bus: "sfx",
		gain: .62,
		maxVoices: 6,
		note: "SYNTHESISED. The jetty planks, suspended over water: a struck object with pitch."
	},
	footstep_bridge: {
		id: "footstep_bridge",
		url: null,
		placeholder: "step_bridge",
		near: 1.5,
		far: 26,
		loop: false,
		bus: "sfx",
		gain: .7,
		maxVoices: 6,
		note: "SYNTHESISED. The arch bridge deck — a hollow box over the channel, which answers every step. Carries further than any other footstep because the deck radiates it."
	},
	firework_crack: {
		id: "firework_crack",
		url: null,
		placeholder: "firework_boom",
		near: 40,
		far: 400,
		loop: false,
		bus: "sfx",
		gain: .9,
		omnipresent: true,
		maxVoices: 8,
		note: "PLACEHOLDER (firework_boom, played dry and bright). Close burst. Scheduled at distance / 343 s."
	},
	firework_boom: {
		id: "firework_boom",
		url: null,
		placeholder: "firework_boom",
		near: 200,
		far: 4e3,
		loop: false,
		bus: "sfx",
		gain: .8,
		omnipresent: true,
		maxVoices: 8,
		note: "PLACEHOLDER (firework_boom, low-passed with an echo tail). Distant burst, off the water."
	}
};
Object.keys(SOURCES);
function clamp(v, lo, hi) {
	return v < lo ? lo : v > hi ? hi : v;
}
/** 0 at `edge0`, 1 at `edge1`, smooth in between. Works in either direction. */
function smoothstep(edge0, edge1, v) {
	if (edge0 === edge1) return v < edge0 ? 0 : 1;
	const t = clamp((v - edge0) / (edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}
/** Decibels → linear gain. */
function dbToGain(db) {
	return Math.pow(10, db / 20);
}
/**
* Distance attenuation, 1 at `near` and 0 at `far`.
*
* The body of the curve is the physical inverse-distance law (-6 dB per
* doubling), which is what makes a 250 m stage still *feel* 250 m away rather
* than fading out like a video dissolve. The last 30 % of the range gets a
* smooth window on top, purely so the source reaches true silence at `far` and
* can be culled without a click. Without the window an inverse law never hits
* zero and every source in town would stay in the pool forever.
*/
function attenuation(dist, near, far) {
	if (dist >= far) return 0;
	if (near <= 0) return 1;
	if (dist <= near) return 1;
	return near / dist * smoothstep(1, .7, (dist - near) / Math.max(far - near, .001));
}
/**
* Where a source sits relative to the avatar's own facing.
* `forward` is 1 dead ahead, -1 dead behind; `right` is 1 to the avatar's right.
*/
function relativeDirection(listener, sx, sz) {
	const dx = sx - listener.x;
	const dz = sz - listener.z;
	const dist = Math.hypot(dx, dz);
	if (dist < 1e-4) return {
		forward: 1,
		right: 0,
		dist: 0
	};
	const s = Math.sin(listener.yaw);
	const c = Math.cos(listener.yaw);
	const nx = dx / dist;
	const nz = dz / dist;
	return {
		forward: nx * -s + nz * -c,
		right: nx * c + nz * -s,
		dist
	};
}
/**
* Stereo pan, -1..1. Capped at ±0.85 on purpose: a hard-panned source
* disappears for anyone on a single speaker, and inside `near` the pan is
* wound back towards centre so walking *through* a stall does not flick the
* sound from one ear to the other.
*/
function panFor(listener, sx, sz, near) {
	const d = relativeDirection(listener, sx, sz);
	const width = smoothstep(0, Math.max(near, 1.5), d.dist);
	return clamp(d.right, -1, 1) * .85 * width;
}
/**
* Low-pass cutoff for a source at `dist`.
*
* Two effects stack here. Air absorption kills treble over distance (why a far
* firework is a thud and a near one is a crack), and the spec's bass-only rule
* for the PA: past `bassOnlyBeyond` the cutoff slides down to `bassHz`, so from
* the far side of town you get the kick drum through the buildings and nothing
* else. A gentle head-shadow dulling for sources behind the avatar is folded in
* because we have no HRTF to do it for us, and front/back confusion on
* headphones is otherwise total.
*/
function distanceCutoffHz(dist, far, opts = {}) {
	const air = 18e3 * Math.pow(.5, dist / 120);
	let hz = Math.max(1400, air);
	const bassFrom = opts.bassOnlyBeyond;
	if (bassFrom !== void 0 && dist > bassFrom) {
		const bassHz = opts.bassHz ?? 180;
		const t = smoothstep(bassFrom, bassFrom + (Math.max(far, bassFrom + 2) - bassFrom) * .45, dist);
		hz = Math.exp(Math.log(Math.max(air, bassHz)) * (1 - t) + Math.log(bassHz) * t);
	}
	const forward = opts.forward;
	if (forward !== void 0) hz *= .62 + .38 * ((forward + 1) / 2);
	return clamp(hz, 90, 2e4);
}
/**
* Doppler shift as a playback-rate multiplier.
*
* Clamped hard to ±12 %: the textbook formula is correct but a scooter mover
* that teleports one frame (a network correction, say) would otherwise produce
* a comedy air-raid siren. Clamping is the difference between "a bike went
* past" and "something is broken".
*/
function dopplerRate(listener, sx, sz, svx, svz) {
	const dx = sx - listener.x;
	const dz = sz - listener.z;
	const dist = Math.hypot(dx, dz);
	if (dist < .5) return 1;
	const ux = dx / dist;
	const uz = dz / dist;
	const sourceToward = -(svx * ux + svz * uz);
	return clamp((343 + (listener.vx * ux + listener.vz * uz)) / (343 - sourceToward), .88, 1.12);
}
/**
* Spec: a building between avatar and source costs ~6–10 dB. One wall is 6 dB,
* stacked geometry tops out at 10 dB. We never go further than that, because
* the one thing worse than hearing the stage through a wall is a sound that
* vanishes entirely and makes the world feel broken.
*/
function occlusionDb(blocked) {
	if (blocked <= 0) return 0;
	return -(6 + 4 * clamp(blocked, 0, 1));
}
/**
* Occluded sound is muffled, not just quieter: brick eats treble first.
*
* The `min` is not decoration. Blending towards 700 Hz is right for a source
* that was open and bright, but a source already darker than that — the PA
* from 170 m away, collapsed to its 150 Hz bass-only cutoff — would be pulled
* UP by the blend, so putting a tree in front of it made it brighter. A wall
* cannot add treble. Occlusion only ever darkens.
*/
function occlusionCutoffHz(blocked, openHz) {
	if (blocked <= 0) return openHz;
	return Math.min(openHz, openHz * (1 - blocked) + 700 * blocked);
}
/**
* Exponential approach, frame-rate independent.
*
* This is how occlusion "restores over ~0.5 s" when you step round a corner:
* the geometry query flips from blocked to clear in a single frame, and this
* smooths that step into a half-second swell. tau 0.16 s reaches ~95 % in 0.5 s.
*/
var OCCLUSION_TAU = .16;
function approach(current, target, dt, tau) {
	if (tau <= 0) return target;
	return current + (target - current) * (1 - Math.exp(-dt / tau));
}
/**
* Write to an AudioParam without zipper noise. `setTargetAtTime` is the only
* automation that is cheap enough to call every tick on every voice.
*/
function rampParam$1(param, value, now, tau = .05) {
	if (!Number.isFinite(value)) return;
	param.setTargetAtTime(value, now, tau);
}
// src/audio/AudioEngine.ts
var DEFAULT_MIX = {
	music: .8,
	ambience: .85,
	voice: .9,
	muted: false
};
var MIX_STORAGE_KEY = "canarymas.audio.mix";
/** Mobiles get a hard voice cap; the spec's number, and a real GC/CPU limit. */
function voiceBudget() {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") return 24;
	return window.matchMedia("(pointer: coarse)").matches ? 24 : 48;
}
/**
* How long to wait for `AudioContext.resume()` before calling the unlock
* failed. See the note in `unlock`: the promise can stay pending forever.
*/
var RESUME_TIMEOUT_MS = 2e3;
var AudioEngine = class {
	ctx = null;
	master = null;
	buses = /* @__PURE__ */ new Map();
	echoSend = null;
	/** Keyed `sourceId` or `sourceId#variant` — see `bufferFor`. */
	buffers = /* @__PURE__ */ new Map();
	placeholders = /* @__PURE__ */ new Map();
	loading = /* @__PURE__ */ new Set();
	nodesLive = 0;
	nodesCreated = 0;
	/** Buffers still to be rendered, drained from idle time. See `prewarm`. */
	prewarmQueue = [];
	prewarmScheduled = false;
	voices = /* @__PURE__ */ new Map();
	oneShotCount = 0;
	emitters = [];
	listener = {
		x: 0,
		z: 0,
		yaw: 0,
		vx: 0,
		vz: 0
	};
	occlusionProbe = null;
	duckProbe = null;
	mix = DEFAULT_MIX;
	mixListeners = /* @__PURE__ */ new Set();
	lastUpdateMs = 0;
	detachGesture = null;
	maxVoices = voiceBudget();
	constructor() {
		this.mix = readStoredMix();
	}
	/** True once a gesture has created and resumed a context. */
	get running() {
		return this.ctx !== null && this.ctx.state === "running";
	}
	get context() {
		return this.ctx;
	}
	/**
	* The unlock dance. Browsers will not let us make a sound until a gesture,
	* and iOS in particular wants the context CREATED inside the gesture and a
	* buffer actually played before it believes us. Must be called from a real
	* click/tap/keypress handler. Never throws; returns whether we have sound.
	*/
	async unlock() {
		if (typeof window === "undefined") return false;
		try {
			if (!this.ctx) {
				const Ctor = window.AudioContext ?? window.webkitAudioContext;
				if (!Ctor) return false;
				const ctx = new Ctor({ latencyHint: "interactive" });
				this.ctx = ctx;
				const master = ctx.createGain();
				master.gain.value = 1;
				const limiter = ctx.createDynamicsCompressor();
				limiter.threshold.value = -6;
				limiter.knee.value = 0;
				limiter.ratio.value = 20;
				limiter.attack.value = .003;
				limiter.release.value = .25;
				master.connect(limiter);
				limiter.connect(ctx.destination);
				this.master = master;
				for (const bus of [
					"music",
					"ambience",
					"voice",
					"sfx"
				]) {
					const node = ctx.createGain();
					node.gain.value = 0;
					node.connect(master);
					this.buses.set(bus, node);
				}
				this.applyMix(0);
			}
			if (this.ctx.state === "suspended") {
				await Promise.race([this.ctx.resume(), new Promise((resolve) => setTimeout(resolve, RESUME_TIMEOUT_MS))]);
				if (this.ctx.state === "suspended") return false;
			}
			const warm = this.ctx.createBufferSource();
			warm.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
			warm.connect(this.ctx.destination);
			warm.start(0);
			return this.running;
		} catch {
			return false;
		}
	}
	/**
	* Arm one-shot listeners so the FIRST tap anywhere unlocks audio, in case the
	* visitor never touches our own "enable sound" button. Returns a detach fn.
	*/
	attachGestureUnlock() {
		if (typeof window === "undefined") return () => {};
		if (this.detachGesture) return this.detachGesture;
		const handler = () => {
			this.unlock();
			if (this.running) detach();
		};
		const events = [
			"pointerdown",
			"touchend",
			"keydown"
		];
		for (const e of events) window.addEventListener(e, handler, { passive: true });
		const detach = () => {
			for (const e of events) window.removeEventListener(e, handler);
			this.detachGesture = null;
		};
		this.detachGesture = detach;
		return detach;
	}
	/** Park the context when the tab is hidden: battery, and politeness. */
	async setAwake(awake) {
		const ctx = this.ctx;
		if (!ctx) return;
		try {
			if (awake && ctx.state === "suspended") await ctx.resume();
			else if (!awake && ctx.state === "running") await ctx.suspend();
		} catch {}
	}
	getMix = () => this.mix;
	subscribe = (fn) => {
		this.mixListeners.add(fn);
		return () => this.mixListeners.delete(fn);
	};
	setVolume(bus, value) {
		const v = clamp(value, 0, 1);
		this.mix = {
			music: bus === "music" ? v : this.mix.music,
			ambience: bus === "ambience" ? v : this.mix.ambience,
			voice: bus === "voice" ? v : this.mix.voice,
			muted: this.mix.muted
		};
		this.commitMix();
	}
	setMuted(muted) {
		this.mix = {
			music: this.mix.music,
			ambience: this.mix.ambience,
			voice: this.mix.voice,
			muted
		};
		this.commitMix();
	}
	commitMix() {
		writeStoredMix(this.mix);
		this.applyMix(.08);
		for (const fn of this.mixListeners) fn();
	}
	/** Slider position for a bus, with sfx riding the ambience slider. */
	sliderFor(bus) {
		if (this.mix.muted) return 0;
		if (bus === "sfx") return this.mix.ambience;
		return this.mix[bus];
	}
	applyMix(tau) {
		const ctx = this.ctx;
		if (!ctx) return;
		const duck = clamp(this.duckProbe?.() ?? 0, 0, 1);
		const now = ctx.currentTime;
		for (const [bus, node] of this.buses) {
			let g = this.sliderFor(bus);
			if (bus === "music") g *= 1 - .7 * duck;
			else if (bus !== "voice") g *= 1 - .45 * duck;
			rampParam$1(node.gain, g, now, tau);
		}
	}
	/**
	* OPTIONAL DUCKING HOOK — for src/voice/*, which this agent does not own.
	*
	* Install a probe that returns 0 (nobody talking) to 1 (someone right next to
	* the avatar is talking). While it is above 0 we pull music down by up to
	* 70 % and ambience/sfx by up to 45 %, leaving the voice bus untouched. Pass
	* `null` to remove it. If nothing installs a probe, nothing ducks.
	*
	* We pull rather than letting voice push, so that the voice layer never has
	* to know this engine exists and neither side can leak a subscription into
	* the other. Against the voice agent's own bus (src/voice/voiceBus.ts) the
	* wiring is three lines, and belongs on their side of the fence:
	*
	*   let ducking = false
	*   voiceBus.on('state', (s) => { ducking = s.ducking })
	*   getAudioEngine().setVoiceDuckProbe(() => (ducking ? 1 : 0))
	*
	* Voice chat that wants to sit inside this mix (so the "Voices" slider moves
	* it too) can connect its output to `busNode('voice')` instead of to
	* `ctx.destination`.
	*/
	setVoiceDuckProbe(probe) {
		this.duckProbe = probe;
	}
	/** The voice bus, so voice chat can route its own output through our mix. */
	busNode(bus) {
		return this.buses.get(bus) ?? null;
	}
	/**
	* Buffer for a source, or null if we have nothing to play yet.
	*
	* Three outcomes, all normal: a real recording (when one exists), a
	* synthesised placeholder, or null → silence. The fetch is fired once and
	* never retried: a 404 for a file we know is not licensed yet must not turn
	* into a request per frame.
	*/
	bufferFor(id, variant = 0) {
		const def = SOURCES[id];
		const v = def.url ? 0 : variant;
		const key = v === 0 ? id : `${id}#${v}`;
		const cached = this.buffers.get(key);
		if (cached !== void 0) return cached;
		const ctx = this.ctx;
		if (!ctx) return null;
		if (def.url) {
			if (!this.loading.has(id)) {
				this.loading.add(id);
				(async () => {
					try {
						const res = await fetch(def.url);
						if (!res.ok) throw new Error(String(res.status));
						const bytes = await res.arrayBuffer();
						const decoded = await ctx.decodeAudioData(bytes);
						this.buffers.set(key, decoded);
					} catch {
						this.buffers.set(key, def.placeholder ? this.placeholderBuffer(ctx, def.placeholder, v) : null);
					} finally {
						this.loading.delete(id);
					}
				})();
			}
			return def.placeholder ? this.placeholderBuffer(ctx, def.placeholder, v) : null;
		}
		const buffer = def.placeholder ? this.placeholderBuffer(ctx, def.placeholder, v) : null;
		this.buffers.set(key, buffer);
		return buffer;
	}
	/** Placeholders are rendered once and shared by every source that uses them. */
	placeholderBuffer(ctx, id, variant = 0) {
		const key = variant === 0 ? id : `${id}#${variant}`;
		const cached = this.placeholders.get(key);
		if (cached) return cached;
		const rendered = renderPlaceholder(ctx, id, variant);
		this.placeholders.set(key, rendered);
		return rendered;
	}
	/** Which rendering of this source to play next. Uniform over the variants. */
	pickVariant(id) {
		const def = SOURCES[id];
		if (def.url || !def.placeholder) return 0;
		const count = placeholderVariants(def.placeholder);
		return count <= 1 ? 0 : Math.floor(Math.random() * count);
	}
	/**
	* Render/fetch ahead of time so the first bell is not late. Every variant,
	* or the fourth footstep of the evening is the one that stutters.
	*
	* INCREMENTAL, and measured. Rendering the whole set costs roughly a second
	* of main-thread work (in Chrome at 48 kHz: breeze ~250 ms, canopy ~190 ms,
	* sea wash ~165 ms, crowd ~150 ms, all 36 footstep variants ~160 ms), and
	* doing that inside the "Turn on sound" click handler freezes the page on
	* the one tap the visitor is watching. So the work is queued and drained
	* from idle time instead, one buffer per callback, and anything asked for
	* before its turn still renders lazily on demand. The remaining floor is a
	* single renderer, which cannot be preempted part way.
	*/
	prewarm(ids) {
		for (const id of ids) {
			const def = SOURCES[id];
			const count = def.url || !def.placeholder ? 1 : placeholderVariants(def.placeholder);
			for (let v = 0; v < count; v++) {
				const key = v === 0 ? id : `${id}#${v}`;
				if (!this.buffers.has(key)) this.prewarmQueue.push({
					id,
					variant: v
				});
			}
		}
		this.drainPrewarm();
	}
	/** Render everything queued, right now. For tests; never call it on a tap. */
	prewarmNow(ids) {
		for (const id of ids) {
			const def = SOURCES[id];
			const count = def.url || !def.placeholder ? 1 : placeholderVariants(def.placeholder);
			for (let v = 0; v < count; v++) this.bufferFor(id, v);
		}
	}
	drainPrewarm() {
		if (this.prewarmScheduled || this.prewarmQueue.length === 0) return;
		this.prewarmScheduled = true;
		const run = () => {
			this.prewarmScheduled = false;
			if (!this.ctx) {
				this.prewarmQueue.length = 0;
				return;
			}
			const job = this.prewarmQueue.shift();
			if (job) this.bufferFor(job.id, job.variant);
			this.drainPrewarm();
		};
		const idle = globalThis.requestIdleCallback;
		if (typeof idle === "function") idle(run, { timeout: 500 });
		else setTimeout(run, 0);
	}
	setListener(pose) {
		this.listener = pose;
	}
	/** Where the avatar is, as the engine last heard it. The engine is the one
	* source of truth for the listener, so nothing else has to keep a copy. */
	get pose() {
		return this.listener;
	}
	/** Declarative: hand over the full emitter list, the engine diffs it. */
	setEmitters(emitters) {
		this.emitters = emitters;
	}
	/** Line-of-sight probe, installed once the survey geometry has loaded. */
	setOcclusionProbe(probe) {
		this.occlusionProbe = probe;
	}
	/**
	* Advance the mix. Call every animation frame; the heavy work self-throttles
	* to ~22 Hz, which is plenty — AudioParam ramps smooth everything in between,
	* and doing this per frame on a phone is wasted battery.
	*/
	update(nowMs) {
		const ctx = this.ctx;
		if (!ctx || ctx.state !== "running") return;
		const dt = this.lastUpdateMs === 0 ? .045 : (nowMs - this.lastUpdateMs) / 1e3;
		if (dt < .045) return;
		this.lastUpdateMs = nowMs;
		this.applyMix(.12);
		const listener = this.listener;
		const now = ctx.currentTime;
		const scored = [];
		for (const spec of this.emitters) {
			const def = SOURCES[spec.sourceId];
			const trim = spec.gain ?? 1;
			if (trim <= 5e-4) continue;
			const slider = this.sliderFor(def.bus);
			if (spec.global || def.global) {
				const level = def.gain * trim;
				if (level * Math.max(slider, .2) < 8e-4) continue;
				scored.push({
					spec,
					level,
					dist: 0,
					forward: 1
				});
				continue;
			}
			const rel = relativeDirection(listener, spec.x, spec.z);
			if (rel.dist >= def.far) continue;
			const level = attenuation(rel.dist, def.near, def.far) * def.gain * trim;
			if (level * Math.max(slider, .2) < 8e-4) continue;
			scored.push({
				spec,
				level,
				dist: rel.dist,
				forward: rel.forward
			});
		}
		scored.sort((a, b) => b.level - a.level);
		const budget = Math.max(4, this.maxVoices - this.oneShotCount);
		const keep = /* @__PURE__ */ new Map();
		const perSource = /* @__PURE__ */ new Map();
		for (const s of scored) {
			if (keep.size >= budget) break;
			const cap = SOURCES[s.spec.sourceId].maxVoices;
			if (cap !== void 0) {
				const used = perSource.get(s.spec.sourceId) ?? 0;
				if (used >= cap) continue;
				perSource.set(s.spec.sourceId, used + 1);
			}
			keep.set(s.spec.key, s);
		}
		for (const [key, voice] of this.voices) {
			if (keep.has(key) || voice.stopping) continue;
			this.stopVoice(voice, .25);
		}
		for (const [key, s] of keep) {
			let voice = this.voices.get(key);
			if (voice && voice.stopping) voice = void 0;
			if (!voice) {
				const started = this.startVoice(key, s.spec);
				if (!started) continue;
				voice = started;
			}
			this.applyVoice(voice, s.spec, s.level, s.dist, s.forward, dt, now);
		}
	}
	startVoice(key, spec) {
		const ctx = this.ctx;
		const def = SOURCES[spec.sourceId];
		const bus = this.buses.get(def.bus);
		if (!ctx || !bus) return null;
		const buffer = this.bufferFor(spec.sourceId);
		if (!buffer) return null;
		const src = ctx.createBufferSource();
		src.buffer = buffer;
		src.loop = def.loop && (def.url !== null || def.placeholder !== null && PLACEHOLDER_LOOPS[def.placeholder]);
		const filter = ctx.createBiquadFilter();
		filter.type = "lowpass";
		filter.Q.value = .7071;
		filter.frequency.value = 18e3;
		const gain = ctx.createGain();
		gain.gain.value = 0;
		const pan = ctx.createStereoPanner();
		src.connect(filter);
		filter.connect(gain);
		gain.connect(pan);
		pan.connect(bus);
		const offset = src.loop && buffer.duration > .5 ? Math.random() * buffer.duration : 0;
		try {
			src.start(0, offset);
		} catch {
			try {
				src.disconnect();
				filter.disconnect();
				gain.disconnect();
				pan.disconnect();
			} catch {}
			return null;
		}
		const voice = {
			key,
			sourceId: spec.sourceId,
			src,
			filter,
			gain,
			pan,
			occlusion: this.probeOcclusion(spec),
			level: 0,
			stopping: false,
			disposed: false
		};
		this.countNodes(4);
		if (!src.loop) src.onended = () => {
			this.disposeVoice(voice);
		};
		this.voices.set(key, voice);
		return voice;
	}
	probeOcclusion(spec) {
		if (!this.occlusionProbe || spec.global || SOURCES[spec.sourceId].global) return 0;
		return this.occlusionProbe(this.listener.x, this.listener.z, spec.x, spec.z);
	}
	applyVoice(voice, spec, level, dist, forward, dt, now) {
		const def = SOURCES[spec.sourceId];
		const global = spec.global === true || def.global === true;
		const target = this.probeOcclusion(spec);
		voice.occlusion = approach(voice.occlusion, target, dt, OCCLUSION_TAU);
		const occluded = voice.occlusion;
		const gain = level * dbToGain(occlusionDb(occluded));
		voice.level = gain;
		rampParam$1(voice.gain.gain, gain, now, .08);
		if (global) {
			rampParam$1(voice.pan.pan, 0, now, .2);
			rampParam$1(voice.filter.frequency, occlusionCutoffHz(occluded, 18e3), now, .1);
			return;
		}
		const open = distanceCutoffHz(dist, def.far, {
			bassOnlyBeyond: def.bassOnlyBeyond,
			bassHz: def.bassHz,
			forward
		});
		rampParam$1(voice.filter.frequency, occlusionCutoffHz(occluded, open), now, .1);
		rampParam$1(voice.pan.pan, panFor(this.listener, spec.x, spec.z, def.near), now, .06);
		if (def.doppler) {
			const rate = dopplerRate(this.listener, spec.x, spec.z, spec.vx ?? 0, spec.vz ?? 0);
			rampParam$1(voice.src.playbackRate, rate, now, .05);
		}
	}
	stopVoice(voice, fade) {
		const ctx = this.ctx;
		if (!ctx) return;
		voice.stopping = true;
		const now = ctx.currentTime;
		voice.gain.gain.cancelScheduledValues(now);
		voice.gain.gain.setValueAtTime(Math.max(voice.gain.gain.value, 1e-4), now);
		voice.gain.gain.exponentialRampToValueAtTime(1e-4, now + fade);
		try {
			voice.src.stop(now + fade + .02);
		} catch {}
		voice.src.onended = () => {
			this.disposeVoice(voice);
		};
	}
	disposeVoice(voice) {
		if (this.voices.get(voice.key) === voice) this.voices.delete(voice.key);
		if (voice.disposed) return;
		voice.disposed = true;
		this.nodesLive -= 4;
		try {
			voice.src.disconnect();
			voice.filter.disconnect();
			voice.gain.disconnect();
			voice.pan.disconnect();
		} catch {}
	}
	/**
	* Fire a transient: a footstep, a bell, a cheer, a firework report.
	*
	* Returns false when there is nothing to play (no context yet, no file, no
	* placeholder, or the budget is full) — callers treat that as "fine".
	*/
	playOneShot(id, opts = {}) {
		const ctx = this.ctx;
		if (!ctx || ctx.state !== "running") return false;
		const def = SOURCES[id];
		const bus = this.buses.get(def.bus);
		if (!bus) return false;
		if (this.oneShotCount >= Math.max(6, Math.floor(this.maxVoices / 2))) return false;
		const buffer = this.bufferFor(id, this.pickVariant(id));
		if (!buffer) return false;
		const x = opts.x ?? this.listener.x;
		const z = opts.z ?? this.listener.z;
		const global = opts.global === true || def.omnipresent === true;
		const rel = relativeDirection(this.listener, x, z);
		const level = global ? def.gain * (opts.gain ?? 1) : attenuation(rel.dist, def.near, def.far) * def.gain * (opts.gain ?? 1);
		if (level < 8e-4) return false;
		const occluded = this.occlusionProbe && !global ? this.occlusionProbe(this.listener.x, this.listener.z, x, z) : 0;
		const src = ctx.createBufferSource();
		src.buffer = buffer;
		src.playbackRate.value = opts.rate ?? 1;
		const filter = ctx.createBiquadFilter();
		filter.type = "lowpass";
		filter.Q.value = .7071;
		const open = opts.cutoffHz ?? distanceCutoffHz(global ? 0 : rel.dist, def.far, {
			bassOnlyBeyond: def.bassOnlyBeyond,
			bassHz: def.bassHz,
			forward: rel.forward
		});
		filter.frequency.value = occlusionCutoffHz(occluded, open);
		const gain = ctx.createGain();
		gain.gain.value = level * dbToGain(occlusionDb(occluded));
		const pan = ctx.createStereoPanner();
		pan.pan.value = opts.pan !== void 0 ? clamp(opts.pan, -1, 1) : global ? 0 : panFor(this.listener, x, z, def.near);
		src.connect(filter);
		filter.connect(gain);
		gain.connect(pan);
		pan.connect(bus);
		if (opts.echo && opts.echo > 0) {
			const send = this.ensureEcho();
			if (send) {
				const wet = ctx.createGain();
				wet.gain.value = clamp(opts.echo, 0, 1);
				pan.connect(wet);
				wet.connect(send);
				this.countNodes(1);
				src.addEventListener("ended", () => {
					this.nodesLive -= 1;
					wet.disconnect();
				});
			}
		}
		const when = ctx.currentTime + Math.max(0, opts.delay ?? 0);
		this.oneShotCount++;
		this.countNodes(4);
		src.onended = () => {
			this.oneShotCount = Math.max(0, this.oneShotCount - 1);
			this.nodesLive -= 4;
			try {
				src.disconnect();
				filter.disconnect();
				gain.disconnect();
				pan.disconnect();
			} catch {}
		};
		try {
			src.start(when);
		} catch {
			this.oneShotCount = Math.max(0, this.oneShotCount - 1);
			this.nodesLive -= 4;
			src.onended = null;
			try {
				src.disconnect();
				filter.disconnect();
				gain.disconnect();
				pan.disconnect();
			} catch {}
			return false;
		}
		return true;
	}
	/**
	* One shared echo tank for distant reports. Fort Kochi's fireworks come back
	* off the water and the godown walls as a slap a few hundred milliseconds
	* later; a single feedback delay sells that for every firework at once,
	* which is the only affordable way to do it inside a 24-voice budget.
	*/
	ensureEcho() {
		const ctx = this.ctx;
		if (!ctx) return null;
		if (this.echoSend) return this.echoSend;
		const bus = this.buses.get("sfx");
		if (!bus) return null;
		const send = ctx.createGain();
		send.gain.value = 1;
		const delay = ctx.createDelay(1.5);
		delay.delayTime.value = .34;
		const feedback = ctx.createGain();
		feedback.gain.value = .38;
		const damp = ctx.createBiquadFilter();
		damp.type = "lowpass";
		damp.frequency.value = 900;
		send.connect(delay);
		delay.connect(damp);
		damp.connect(feedback);
		feedback.connect(delay);
		damp.connect(bus);
		this.echoSend = send;
		return send;
	}
	/**
	* Every node this engine makes passes through here, and every node it tears
	* down subtracts. It exists to make "a footstep per step at a sprint for an
	* hour" an answerable question rather than a hope: if `nodesLive` plateaus,
	* nothing is leaking, and if it climbs, something forgot its `onended`.
	*/
	countNodes(n) {
		this.nodesLive += n;
		this.nodesCreated += n;
	}
	stats() {
		let silent = 0;
		for (const [, buffer] of this.buffers) if (buffer === null) silent++;
		return {
			running: this.running,
			loopVoices: this.voices.size,
			oneShots: this.oneShotCount,
			maxVoices: this.maxVoices,
			emitters: this.emitters.length,
			loadedBuffers: this.buffers.size - silent,
			silentSources: silent,
			nodesLive: this.nodesLive,
			nodesCreated: this.nodesCreated
		};
	}
	/** Stop everything and release the context. Used on teardown/HMR. */
	async dispose() {
		for (const [, voice] of this.voices) this.disposeVoice(voice);
		this.voices.clear();
		this.nodesLive = 0;
		this.oneShotCount = 0;
		this.prewarmQueue.length = 0;
		this.detachGesture?.();
		const ctx = this.ctx;
		this.ctx = null;
		this.buses.clear();
		this.echoSend = null;
		this.buffers.clear();
		this.placeholders.clear();
		try {
			this.master?.disconnect();
		} catch {}
		this.master = null;
		try {
			await ctx?.close();
		} catch {}
	}
};
function readStoredMix() {
	if (typeof localStorage === "undefined") return DEFAULT_MIX;
	try {
		const raw = localStorage.getItem(MIX_STORAGE_KEY);
		if (!raw) return DEFAULT_MIX;
		const parsed = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) return DEFAULT_MIX;
		const rec = parsed;
		const num = (k, fallback) => typeof rec[k] === "number" ? clamp(rec[k], 0, 1) : fallback;
		return {
			music: num("music", DEFAULT_MIX.music),
			ambience: num("ambience", DEFAULT_MIX.ambience),
			voice: num("voice", DEFAULT_MIX.voice),
			muted: rec["muted"] === true
		};
	} catch {
		return DEFAULT_MIX;
	}
}
function writeStoredMix(mix) {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(MIX_STORAGE_KEY, JSON.stringify(mix));
	} catch {}
}
var engine = null;
/**
* One engine per page. A module singleton rather than React context because the
* UI (sliders), the world (emitters) and the net layer (remote events) all need
* it, and threading a context through three unrelated trees buys nothing.
*/
function getAudioEngine() {
	if (!engine) engine = new AudioEngine();
	return engine;
}
// src/audio/site.ts
/**
* The offset Scene.tsx carries the Veli cluster by, recomputed from the two
* numbers it is the difference of rather than copied. If either moves, this
* follows; if someone deletes the transform, this is the one line to change.
*/
var VELI_TO_WORLD = [TREE[0] - RAIN_TREE_CENTRE[0], TREE[1] - RAIN_TREE_CENTRE[1]];
/** A point in the old Veli frame, in world metres. */
function fromVeli(p) {
	return [p[0] + VELI_TO_WORLD[0], p[1] + VELI_TO_WORLD[1]];
}
var speakerMid = [(SPEAKER_STACKS[0][0] + SPEAKER_STACKS[1][0]) / 2, (SPEAKER_STACKS[0][1] + SPEAKER_STACKS[1][1]) / 2];
/**
* The park's fenced extent, from `world/veli/park/site.ts` PARK.
*
* COPIED, not imported, and this is the one place in this module that does
* that: park/site.ts pulls in three.js and BufferGeometryUtils, and the audio
* engine is unlocked from a tap on the entry screen, before the 3D world's
* module graph has to exist. Four numbers against a few hundred kilobytes of
* geometry code in the audio chunk is the trade. They are a fence line and
* have not moved; if they do, the park simply sounds slightly the wrong size.
*/
var PARK_VELI = {
	west: 318,
	east: 357,
	north: 1500,
	south: 1660
};
var parkNW = fromVeli([PARK_VELI.west, PARK_VELI.north]);
var parkSE = fromVeli([PARK_VELI.east, PARK_VELI.south]);
/** Everything the soundscape is hung on, in world metres. */
var PLACES = {
	/** The rain tree's trunk. */
	tree: {
		x: TREE[0],
		z: TREE[1]
	},
	/** The DJ rig's origin — the decks. */
	rig: {
		x: fromVeli(RIG_ORIGIN)[0],
		z: fromVeli(RIG_ORIGIN)[1]
	},
	/** Between the two speaker stacks: where the PA actually radiates from. */
	pa: {
		x: fromVeli(speakerMid)[0],
		z: fromVeli(speakerMid)[1]
	},
	/** Centroid of the dance floor. */
	danceFloor: {
		x: fromVeli(DANCE_ZONE_CENTRE)[0],
		z: fromVeli(DANCE_ZONE_CENTRE)[1]
	},
	/** Centre of the play park. */
	park: {
		x: (parkNW[0] + parkSE[0]) / 2,
		z: (parkNW[1] + parkSE[1]) / 2
	},
	/** Mid-span of the arch bridge. */
	bridge: {
		x: BRIDGE[0],
		z: BRIDGE[1]
	},
	/** The far end of the jetty, out over the water. */
	jetty: {
		x: JETTY[1][0],
		z: JETTY[1][1]
	}
};
/**
* Which way the PA throws: the rig stands at RIG_YAW = 0 and faces its dance
* floor, which is laid out along +x from the barricade. The cluster is carried
* here by a translation, not a rotation, so the axis survives unchanged.
* Checked below rather than asserted in a comment.
*/
var PA_AXIS = (() => {
	const toFloor = [DANCE_ZONE_CENTRE[0] - speakerMid[0], DANCE_ZONE_CENTRE[1] - speakerMid[1]];
	const len = Math.hypot(toFloor[0], toFloor[1]) || 1;
	return [toFloor[0] / len, toFloor[1] / len];
})();
/** The dance floor, in world metres. */
var DANCE_FLOOR = DANCE_ZONE_POLYGON.map(fromVeli);
/** Squared distance from a point to a segment, and where along it that was. */
function closestOnSegment(px, pz, ax, az, bx, bz) {
	const dx = bx - ax;
	const dz = bz - az;
	const len2 = dx * dx + dz * dz;
	const t = len2 < 1e-9 ? 0 : clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1);
	const cx = ax + dx * t;
	const cz = az + dz * t;
	const ex = px - cx;
	const ez = pz - cz;
	return {
		d2: ex * ex + ez * ez,
		t
	};
}
function distanceToPolyline(px, pz, points, closed) {
	let best = 1e400;
	const last = closed ? points.length : points.length - 1;
	for (let i = 0; i < last; i++) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		const { d2 } = closestOnSegment(px, pz, a[0], a[1], b[0], b[1]);
		if (d2 < best) best = d2;
	}
	return Math.sqrt(best);
}
/** Walk a path dropping a point every `spacing` metres. */
function samplePath(points, spacing, closed, into) {
	let carry = 0;
	const last = closed ? points.length : points.length - 1;
	for (let i = 0; i < last; i++) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		const dx = b[0] - a[0];
		const dz = b[1] - a[1];
		const len = Math.hypot(dx, dz);
		if (len < 1e-6) continue;
		let t = carry;
		while (t < len) {
			into.push([a[0] + dx * t / len, a[1] + dz * t / len]);
			t += spacing;
		}
		carry = t - len;
	}
}
/**
* How far from the festival a water emitter is still worth carrying. The open
* backwater runs out to x = 560 and z = 470 and the far bank is pure backdrop;
* carrying it would cost a distance test per tick for something 400 m away.
*/
var WATER_KEEP_RADIUS = 330;
/**
* Where the water meets the land, sampled.
*
* A point source at "the water" is wrong in the two ways that matter: it pans
* to one place while you walk along a bank that is in front of you the whole
* time, and it gets quieter as you walk parallel to it. So both water bodies
* are sampled along their edges and the engine's nearest-and-loudest culling
* picks the handful either side of the avatar.
*
* The two bodies get different sounds. The channel under the bridge is 26 m of
* enclosed water that laps; the open backwater has fetch enough to wash.
*/
function buildWaterPoints() {
	const out = [];
	const centre = PLACES.tree;
	const take = (ring, kind) => {
		const samples = [];
		samplePath(ring, 18, true, samples);
		for (const s of samples) {
			if (Math.hypot(s[0] - centre.x, s[1] - centre.z) > WATER_KEEP_RADIUS) continue;
			out.push({
				x: s[0],
				z: s[1],
				kind
			});
		}
	};
	take(CHANNEL, "channel");
	take(OPEN_WATER, "open");
	return out;
}
var waterCache = null;
function waterPoints() {
	if (!waterCache) waterCache = buildWaterPoints();
	return waterCache;
}
/** Half the walkway's paved width — `Walkway width={12}` in Scene.tsx. */
var WALKWAY_HALF_WIDTH = 6;
/** Half the bridge deck's width and its length along the walkway's axis. */
var BRIDGE_HALF_WIDTH = 2.6;
var BRIDGE_HALF_LENGTH = 16;
/** Half the jetty's width — `Jetty width={6}`. */
var JETTY_HALF_WIDTH = 3;
/**
* How far back from the water's edge the ground is still wet sand. Also what
* slows the avatar down: Scene.tsx reads `surfaceAt(...) === 'sand'`.
*/
var SAND_BAND = 5.5;
/**
* What is under the avatar's feet.
*
* Ordered by what overrides what, most specific first: a deck beats paving,
* paving beats the sand at the water's edge, and the edge beats the ground.
*
* The default is grass, not stone: this is a ground and a park, not a street.
* There is no tar anywhere in the composed scene — the street network is not
* mounted — so `tar` is reachable only if roads come back, which is why its
* recipe is still in footstepSynth.
*/
function surfaceAt(x, z) {
	if (Math.abs(x - BRIDGE[0]) <= BRIDGE_HALF_WIDTH && Math.abs(z - BRIDGE[1]) <= BRIDGE_HALF_LENGTH) return "bridge";
	if (distanceToPolyline(x, z, JETTY, false) <= JETTY_HALF_WIDTH) return "wood";
	if (distanceToPolyline(x, z, WALKWAY, false) <= WALKWAY_HALF_WIDTH) return "stone";
	for (const ring of [CHANNEL, OPEN_WATER]) if (distanceToPolyline(x, z, ring, true) <= SAND_BAND) return "sand";
	return "grass";
}
function buildAbsorbers() {
	const out = [];
	out.push({
		x: PLACES.tree.x,
		z: PLACES.tree.z,
		r: CANOPY_HALF_SPREAD / 3,
		strength: .75
	});
	const w = fromVeli([RIG_FOOTPRINT.minX, RIG_FOOTPRINT.minZ]);
	const e = fromVeli([RIG_FOOTPRINT.maxX, RIG_FOOTPRINT.maxZ]);
	const cx = (w[0] + e[0]) / 2;
	for (let i = 0; i < 3; i++) {
		const t = (i + .5) / 3;
		out.push({
			x: cx,
			z: w[1] + (e[1] - w[1]) * t,
			r: 2.6,
			strength: 1
		});
	}
	return out;
}
var absorberCache = null;
/**
* A line-of-sight probe in the shape `AudioEngine.setOcclusionProbe` wants:
* 0 is clear, 1 is as blocked as this engine ever goes (10 dB and a 700 Hz
* cutoff — see `occlusionDb`, which deliberately never silences anything).
*/
function occlusionBetween(ax, az, bx, bz) {
	if (!absorberCache) absorberCache = buildAbsorbers();
	let blocked = 0;
	for (const o of absorberCache) {
		const { d2, t } = closestOnSegment(o.x, o.z, ax, az, bx, bz);
		if (t <= .001 || t >= .999) continue;
		const d = Math.sqrt(d2);
		if (d >= o.r) continue;
		blocked += smoothstep(1, .15, d / o.r) * o.strength;
	}
	return clamp(blocked, 0, 1);
}
// src/audio/djMusic.ts
/**
* THE PA — a procedural dance set, played through one spatial chain.
*
* WHY THIS IS SYNTHESISED AND NOT A PLACEHOLDER LOOP. Everything else in this
* engine that has no recording is silent, deliberately. The PA cannot be,
* because the PA is what the whole distance-and-occlusion model exists to
* carry: "loud and bass-heavy on the dance floor, muffled from behind the
* tree, rolling across the water" is untestable and unhearable without
* something coming out of the stacks. A music bed also needs a sync licence
* rather than a field recording, so it is the one source that will be the last
* to arrive. So the engine makes its own: four on the floor, an offbeat hat, a
* pentatonic bass and a stab, on the DJ's own beat grid.
*
* It is a stand-in for a licensed track, and it should be said out loud that
* it is: nobody is going to mistake this for a record. What it is NOT is fake
* content pretending a recording exists — it is a tone generator standing
* where the PA stands, which is exactly what the spatial model needs.
*
* WHY ONE CHAIN AND NOT A VOICE PER NOTE. The pooled emitter path in
* AudioEngine gives every voice its own filter, gain and panner. A kick, a
* bass note and a hat are not three sources in the world — they are one PA —
* so they are summed first and spatialised once. One filter sweep then colours
* the whole mix the way a real PA heard from across a field is coloured, and
* the note scheduler never touches the pool's voice budget.
*
* NODE BUDGET. Every note is two or three nodes, started and stopped with
* explicit times, disconnected from its own `onended`. Nothing is created
* while the PA is inaudible (out of range, slider at zero, muted), so standing
* on the far side of the world costs nothing at all.
*/
/** Seconds of notes scheduled ahead of the clock. */
var LOOKAHEAD = .25;
/** Beats of slip before we give up catching the grid up and jump it forward. */
var MAX_SLIP = 8;
/** A minor pentatonic, in semitones. Root is A1. */
var SCALE = [
	0,
	3,
	5,
	7,
	10
];
var ROOT_HZ = 55;
function semitone(n) {
	return ROOT_HZ * Math.pow(2, n / 12);
}
function createDjMusic(engine) {
	const def = SOURCES.dj_stage;
	const rng = createRng(DJ_SEED);
	const figures = Array.from({ length: 16 }, () => Array.from({ length: 8 }, (_, i) => i === 0 ? 0 : SCALE[Math.floor(rng() * SCALE.length)] ?? 0));
	let ctx = null;
	let input = null;
	let shelf = null;
	let lowpass = null;
	let level = null;
	let panner = null;
	let noise = null;
	let ownClock = null;
	let clock = null;
	let nextBeat = 0;
	let scheduling = false;
	let notes = 0;
	let nodesLive = 0;
	let lastLevel = 0;
	let lastCutoff = 18e3;
	let lastBpm = 0;
	/** The caller's clock at the previous update, for advancing our own. */
	let lastMs = 0;
	/** Seconds the fallback clock has been running. */
	let ownElapsed = 0;
	/** Build the chain the first time the PA is actually audible. */
	function ensureChain() {
		if (input) return true;
		const c = engine.context;
		const bus = engine.busNode("music");
		if (!c || !bus) return false;
		ctx = c;
		const sum = c.createGain();
		sum.gain.value = 1;
		const sh = c.createBiquadFilter();
		sh.type = "lowshelf";
		sh.frequency.value = 110;
		sh.gain.value = 0;
		const lp = c.createBiquadFilter();
		lp.type = "lowpass";
		lp.Q.value = .7071;
		lp.frequency.value = 18e3;
		const lv = c.createGain();
		lv.gain.value = 0;
		const pan = c.createStereoPanner();
		sum.connect(sh);
		sh.connect(lp);
		lp.connect(lv);
		lv.connect(pan);
		pan.connect(bus);
		input = sum;
		shelf = sh;
		lowpass = lp;
		level = lv;
		panner = pan;
		const n = c.createBuffer(1, Math.floor(c.sampleRate), c.sampleRate);
		const data = n.getChannelData(0);
		const nrng = createRng(39541);
		for (let i = 0; i < data.length; i++) data[i] = nrng() * 2 - 1;
		noise = n;
		return true;
	}
	/** A pitched note: two nodes, self-disposing. */
	function tone(when, duration, hz, type, peak, attack, endHz) {
		const c = ctx;
		const dest = input;
		if (!c || !dest || !(peak > 0)) return;
		const osc = c.createOscillator();
		osc.type = type;
		osc.frequency.setValueAtTime(hz, when);
		if (endHz !== void 0 && endHz > 0) osc.frequency.exponentialRampToValueAtTime(endHz, when + duration * .85);
		const g = c.createGain();
		g.gain.setValueAtTime(1e-4, when);
		g.gain.linearRampToValueAtTime(peak, when + attack);
		g.gain.exponentialRampToValueAtTime(1e-4, when + duration);
		osc.connect(g);
		g.connect(dest);
		osc.start(when);
		osc.stop(when + duration + .02);
		nodesLive += 2;
		notes++;
		osc.onended = () => {
			nodesLive -= 2;
			try {
				osc.disconnect();
				g.disconnect();
			} catch {}
		};
	}
	/** A noise hit — hats, claps, risers. Three nodes, self-disposing. */
	function hit(when, duration, hz, peak, kind, sweepTo) {
		const c = ctx;
		const dest = input;
		const buffer = noise;
		if (!c || !dest || !buffer || !(peak > 0)) return;
		const src = c.createBufferSource();
		src.buffer = buffer;
		const offset = Math.random() * Math.max(0, buffer.duration - duration - .05);
		const filter = c.createBiquadFilter();
		filter.type = kind;
		filter.frequency.setValueAtTime(hz, when);
		if (sweepTo !== void 0) filter.frequency.exponentialRampToValueAtTime(sweepTo, when + duration);
		filter.Q.value = kind === "bandpass" ? 1.2 : .7071;
		const g = c.createGain();
		g.gain.setValueAtTime(1e-4, when);
		g.gain.linearRampToValueAtTime(peak, when + .002);
		g.gain.exponentialRampToValueAtTime(1e-4, when + duration);
		src.connect(filter);
		filter.connect(g);
		g.connect(dest);
		src.start(when, offset, duration + .05);
		nodesLive += 3;
		notes++;
		src.onended = () => {
			nodesLive -= 3;
			try {
				src.disconnect();
				filter.disconnect();
				g.disconnect();
			} catch {}
		};
	}
	/**
	* Everything that happens on one beat of the grid. `beat` is the absolute
	* beat index, so the bar and the phrase are arithmetic rather than state.
	*/
	function scheduleBeat(beat, when, secondsPerBeat, state) {
		const inBar = (beat % 4 + 4) % 4;
		const phrase = Math.floor(beat / 32);
		const beatsIntoPhrase = (beat % 32 + 32) % 32;
		const energy = clamp(state.energy, 0, 1);
		const eighth = secondsPerBeat / 2;
		const kickOn = !(state.build && beatsIntoPhrase >= 30);
		const hard = state.drop ? 1 : .72;
		if (kickOn) {
			tone(when, .12 + .22 * (1 - energy), 110, "sine", .95 * hard, .002, 44);
			hit(when, .012, 2600, .12 * hard, "highpass");
		}
		const figure = figures[phrase % figures.length] ?? SCALE;
		for (let e = 0; e < 2; e++) {
			const slot = inBar * 2 + e;
			const note = figure[slot % figure.length] ?? 0;
			if (e === 1 && note === (figure[slot - 1] ?? -1)) continue;
			tone(when + e * eighth, eighth * .85, semitone(note), "sawtooth", (.2 + .18 * energy) * hard, .006);
		}
		const open = inBar === 3;
		hit(when + eighth, open ? .16 : .035, 8200, (.1 + .08 * energy) * hard, "highpass");
		if (inBar === 1 || inBar === 3) for (let i = 0; i < 3; i++) hit(when + i * .009, .09 - i * .02, 1500, (.16 - i * .04) * hard, "bandpass");
		if (inBar === 0 && energy > .3 && Math.floor(beat / 4) % 2 === 1) {
			const third = SCALE[1] ?? 3;
			const fifth = SCALE[3] ?? 7;
			for (const n of [
				12,
				12 + third,
				12 + fifth
			]) tone(when, secondsPerBeat * .45, semitone(n) * 2, "sawtooth", .075 * energy * hard, .004);
		}
		if (state.build && beatsIntoPhrase === 24) hit(when, secondsPerBeat * 8, 400, .14 + .1 * energy, "bandpass", 9e3);
	}
	function silence() {
		if (!ctx || !level) return;
		rampParam$1(level.gain, 0, ctx.currentTime, .12);
		scheduling = false;
		lastLevel = 0;
	}
	return {
		useClock(next) {
			clock = next;
			scheduling = false;
		},
		update(nowMs, listener, phase, occlusion) {
			const dt = lastMs === 0 ? 0 : clamp((nowMs - lastMs) / 1e3, 0, .1);
			lastMs = nowMs;
			if (!engine.running) {
				scheduling = false;
				return;
			}
			const pa = PLACES.pa;
			const rel = relativeDirection(listener, pa.x, pa.z);
			const reach = attenuation(rel.dist, def.near, def.far);
			const facing = .5 + .5 * (rel.dist < .001 ? 1 : ((listener.x - pa.x) * PA_AXIS[0] + (listener.z - pa.z) * PA_AXIS[1]) / rel.dist);
			const directGain = .42 + .58 * facing;
			const directTone = .3 + .7 * facing;
			const gain = reach * def.gain * directGain * (.55 + .45 * clamp(phase, 0, 1));
			const mix = engine.getMix();
			if (!(gain > 8e-4 && !mix.muted && mix.music > 5e-4)) {
				if (scheduling) silence();
				return;
			}
			if (!ensureChain() || !ctx || !level || !lowpass || !shelf || !panner) return;
			let beat;
			if (clock) beat = clock.state;
			else {
				if (!ownClock) ownClock = createBeatClock(DJ_SEED);
				ownElapsed += dt;
				beat = ownClock.advance(ownElapsed, phase);
			}
			const bpm = beat.bpm > 1 ? beat.bpm : 120;
			const secondsPerBeat = 60 / bpm;
			lastBpm = bpm;
			const now = ctx.currentTime;
			const occluded = clamp(occlusion, 0, 1);
			const wet = gain * dbToGain(occlusionDb(occluded));
			const cutoff = clamp(occlusionCutoffHz(occluded, distanceCutoffHz(rel.dist, def.far, {
				bassOnlyBeyond: def.bassOnlyBeyond,
				bassHz: def.bassHz,
				forward: rel.forward
			})) * directTone, 60, 2e4);
			const shelfDb = 9 * smoothstep(70, def.near, rel.dist);
			rampParam$1(level.gain, wet, now, .12);
			rampParam$1(lowpass.frequency, cutoff, now, .12);
			rampParam$1(shelf.gain, shelfDb, now, .2);
			rampParam$1(panner.pan, panFor(listener, pa.x, pa.z, def.near), now, .1);
			lastLevel = wet;
			lastCutoff = cutoff;
			if (!scheduling) {
				nextBeat = Math.ceil(beat.beats);
				scheduling = true;
			}
			if (nextBeat < beat.beats - MAX_SLIP) nextBeat = Math.ceil(beat.beats);
			const horizon = now + LOOKAHEAD;
			let guard = 0;
			while (guard++ < 32) {
				const when = now + (nextBeat - beat.beats) * secondsPerBeat;
				if (when > horizon) break;
				scheduleBeat(nextBeat, Math.max(when, now + .005), secondsPerBeat, beat);
				nextBeat++;
			}
		},
		stop: silence,
		stats: () => ({
			notes,
			nodesLive,
			level: lastLevel,
			cutoffHz: lastCutoff,
			bpm: lastBpm
		})
	};
}
// src/audio/fireworkDelay.ts
/** Seconds between seeing a burst at `dist` metres and hearing it. */
function soundDelaySeconds(dist) {
	return Math.max(0, dist) / 343;
}
/** Close enough that the report is still a crack rather than a boom. */
var CRACK_RANGE = 150;
/**
* How a burst at `dist` should sound.
*
* Close: a sharp crack, full bandwidth, almost no tail — the air slaps you.
* Far: the high end is gone to air absorption and there is more echo than
* report, because what reaches you across Fort Kochi is mostly the sound
* bouncing off the water and the godown walls, not the shell itself.
*/
function fireworkProfile(dist, size = 1) {
	const far = smoothstep(CRACK_RANGE, 900, dist);
	return {
		sourceId: dist <= CRACK_RANGE ? "firework_crack" : "firework_boom",
		gain: clamp(size, .2, 2),
		cutoffHz: 16e3 * Math.pow(.5, dist / 170) + 350,
		echo: .08 + .55 * far,
		rate: 1 - .12 * far,
		delay: soundDelaySeconds(dist)
	};
}
/** The finale fires dozens of shells a second; this is what we let through. */
var MAX_PER_SECOND = 7;
/** Shells closer than this to one already scheduled are merged into it. */
var MERGE_RADIUS = 35;
var MERGE_WINDOW_MS = 140;
/**
* Scheduler around the engine's one-shots.
*
* Two jobs beyond the delay. It merges simultaneous shells that burst near each
* other into one louder report, because that is what a barrage sounds like —
* forty individually panned cracks sound like a popcorn machine, not a finale.
* And it rate-limits, so a dropped frame that delivers a hundred bursts at once
* cannot eat the entire voice budget and silence the rest of the world.
*/
function createFireworkAudio(engine) {
	let windowStart = 0;
	let windowCount = 0;
	let lastX = 0;
	let lastZ = 0;
	let lastAt = -1e9;
	let lastSize = 0;
	const burst = (b) => {
		const now = typeof performance !== "undefined" ? performance.now() : Date.now();
		if (now - lastAt < MERGE_WINDOW_MS && Math.hypot(b.x - lastX, b.z - lastZ) < MERGE_RADIUS) {
			lastSize = Math.min(2, lastSize + .15);
			return;
		}
		if (now - windowStart > 1e3) {
			windowStart = now;
			windowCount = 0;
		}
		if (windowCount >= MAX_PER_SECOND) return;
		windowCount++;
		lastX = b.x;
		lastZ = b.z;
		lastAt = now;
		lastSize = b.size ?? 1;
		const l = engine.pose;
		const p = fireworkProfile(Math.hypot(b.x - l.x, b.z - l.z), lastSize);
		engine.playOneShot(p.sourceId, {
			x: b.x,
			z: b.z,
			gain: p.gain,
			rate: p.rate,
			cutoffHz: p.cutoffHz,
			echo: p.echo,
			delay: Math.min(p.delay, 20)
		});
	};
	return {
		burst,
		reset: () => {
			windowStart = 0;
			windowCount = 0;
			lastAt = -1e9;
		}
	};
}
// src/audio/footsteps.ts
/**
* THE FEET.
*
* Footsteps are the biggest "am I really here" cue a third-person world has,
* and the one players notice instantly when it is wrong. Two things make it
* wrong, and this module exists to avoid both:
*
*  1. A TIMER. A step every 400 ms while the speed ramps from a stroll to a
*     sprint reads as a machine, not a body. Steps here are fired on foot
*     PLANT, from a gait phase advanced by the distance actually travelled.
*  2. ONE SOUND. A single buffer with a random rate is the classic machine-gun
*     footstep. Each surface has six independent renderings and the engine
*     picks one per step (see footstepSynth.ts).
*
* HOW THE CADENCE IS KEPT HONEST. The renderer's gait solver
* (world/avatar/body/gait.ts) advances its cycle by `speed / (2 * stride)`
* with `stride` eased toward `strideLengthFor(speed)` at `GAIT_PARAM_DAMP`,
* and plants the right foot as the cycle wraps through 0 and the left as it
* passes 0.5. This module runs that same arithmetic, with the stride curve and
* the damping IMPORTED from that module rather than copied, so the step rate
* is the renderer's step rate by construction at every speed — including
* through the walk -> jog -> sprint ramp, and including whatever the stride
* curve is retuned to next.
*
* WHAT IT STILL CANNOT DO. It does not know the renderer's *phase*, only its
* rate: the controller reports position and speed, not heel strikes. So the
* audio foot and the drawn foot keep the same cadence but may sit a fraction
* of a step apart, and will drift by a few percent for a very short or very
* tall avatar unless `setAvatarHeight` is called. Closing that gap takes one
* line in the controller — see the report.
*/
/** Below this the body counts as stopping, and takes one settling step. */
var SETTLE_SPEED = .25;
/** Cycles per second the gait creeps at while settling. Matches the solver. */
var SETTLE_RATE = 1.05;
/** Top speed the controller will ever report, for normalising effort. */
var SPRINT_SPEED = 5.4;
/** The avatar height the rig is drawn at 1:1. */
var BASE_HEIGHT = 1.7;
function createFootsteps(engine) {
	let phase = .27;
	let stride = strideLengthFor(WALK_SPEED);
	let scale = 1;
	let steps = 0;
	let dropped = 0;
	let lastSurface = "grass";
	/** Alternates every plant: a real gait is not perfectly symmetric. */
	let right = true;
	/**
	* Whether the one settling step is still owed. A body that stops mid-stride
	* puts the airborne foot down; it does not then keep stepping on the spot,
	* so this is spent on the next plant and only renewed by moving again.
	*/
	let settleOwed = false;
	const plant = (pose, surfaceAt) => {
		const side = right ? 1 : -1;
		const sx = Math.cos(pose.heading) * side * .17;
		const sz = -Math.sin(pose.heading) * side * .17;
		const x = pose.x + sx;
		const z = pose.z + sz;
		const surface = surfaceAt(x, z);
		lastSurface = surface;
		const effort = clamp(Math.abs(pose.speed) / SPRINT_SPEED, 0, 1);
		const gain = .4 + .75 * effort;
		const rate = (right ? 1 : .965) * (1 - .07 * effort) * (.97 + Math.random() * .06);
		if (engine.playOneShot(FOOTSTEP_BY_SURFACE[surface], {
			x,
			z,
			gain,
			rate,
			pan: side * .1
		})) steps++;
		else dropped++;
		right = !right;
	};
	return {
		update(dt, pose, surfaceAt) {
			if (!(dt > 0) || !Number.isFinite(dt)) return 0;
			const step = Math.min(dt, .1);
			const localSpeed = (Number.isFinite(pose.speed) ? Math.abs(pose.speed) : 0) / scale;
			const target = strideLengthFor(localSpeed);
			stride += (target - stride) * (1 - Math.exp(-GAIT_PARAM_DAMP * step));
			let cycles = localSpeed / (2 * Math.max(.05, stride)) * step;
			if (localSpeed < SETTLE_SPEED) {
				if (!settleOwed) return 0;
				cycles = Math.max(cycles, SETTLE_RATE * step);
			} else settleOwed = true;
			if (cycles <= 0) return 0;
			let fired = 0;
			let remaining = cycles;
			while (remaining > 0 && fired < 4) {
				const next = phase < .5 ? .5 : 1;
				const toNext = next - phase;
				if (remaining < toNext) {
					phase += remaining;
					remaining = 0;
					break;
				}
				remaining -= toNext;
				phase = next >= 1 ? 0 : .5;
				plant(pose, surfaceAt);
				fired++;
				if (localSpeed < SETTLE_SPEED) {
					settleOwed = false;
					break;
				}
			}
			if (phase >= 1) phase -= Math.floor(phase);
			return fired;
		},
		setAvatarHeight(metres) {
			if (!Number.isFinite(metres) || metres <= 0) return;
			scale = Math.max(.5, metres) / BASE_HEIGHT;
		},
		reset() {
			phase = .27;
			stride = strideLengthFor(WALK_SPEED);
			right = true;
			settleOwed = false;
		},
		stats: () => ({
			steps,
			dropped,
			phase,
			stride,
			lastSurface
		})
	};
}
// src/audio/zones.ts
var FEATHER = 13;
/** Centroid of the dance floor trapezoid, in world metres. */
var floor = PLACES.danceFloor;
var ZONES = [
	{
		id: "dance_floor",
		label: "Dance floor",
		spots: [{
			x: floor.x,
			z: floor.z,
			radius: 24
		}],
		feather: FEATHER,
		bedTrim: .35
	},
	{
		id: "tree_ground",
		label: "Under the rain tree",
		spots: [{
			x: PLACES.tree.x,
			z: PLACES.tree.z,
			radius: 46
		}],
		feather: FEATHER,
		bedTrim: .5
	},
	{
		id: "park",
		label: "Play park",
		spots: [{
			x: PLACES.park.x,
			z: PLACES.park.z,
			radius: 58
		}],
		feather: FEATHER,
		bedTrim: .85
	},
	{
		id: "promenade",
		label: "Promenade",
		spots: [
			{
				x: 46,
				z: -160,
				radius: 20
			},
			{
				x: 46,
				z: -90,
				radius: 20
			},
			{
				x: 48,
				z: -20,
				radius: 20
			},
			{
				x: 54,
				z: 60,
				radius: 20
			},
			{
				x: 62,
				z: 140,
				radius: 20
			},
			{
				x: 70,
				z: 215,
				radius: 20
			}
		],
		feather: FEATHER,
		bedTrim: 1
	},
	{
		id: "bridge",
		label: "Arch bridge",
		spots: [{
			x: PLACES.bridge.x,
			z: PLACES.bridge.z,
			radius: 20
		}],
		feather: FEATHER,
		bedTrim: 1.25
	},
	{
		id: "open",
		label: "The ground",
		spots: [],
		feather: FEATHER,
		bedTrim: 1
	}
];
/**
* How much of each zone applies at (x, z). Always sums to 1, so trimming the
* bed by zone can never make it dip in a doorway or double on an overlap —
* the classic crossfade bug where walking between two zones goes quiet.
*/
function zoneWeights(x, z) {
	const weights = {
		dance_floor: 0,
		tree_ground: 0,
		park: 0,
		promenade: 0,
		bridge: 0,
		open: 0
	};
	let placed = 0;
	for (const zone of ZONES) {
		if (zone.spots.length === 0) continue;
		let best = 0;
		for (const spot of zone.spots) {
			const d = Math.hypot(x - spot.x, z - spot.z);
			const half = zone.feather / 2;
			best = Math.max(best, smoothstep(spot.radius + half, spot.radius - half, d));
		}
		weights[zone.id] = best;
		placed += best;
	}
	if (placed > 1) {
		for (const zone of ZONES) weights[zone.id] /= placed;
		placed = 1;
	}
	weights.open = 1 - placed;
	return weights;
}
/** The zone that applies most here — for the HUD and the dev overlay. */
function dominantZone(x, z) {
	const w = zoneWeights(x, z);
	let bestId = "open";
	let best = -1;
	for (const zone of ZONES) {
		const v = w[zone.id];
		if (v > best) {
			best = v;
			bestId = zone.id;
		}
	}
	return bestId;
}
/**
* Level for the global breeze bed here: the zone trims, blended by the same
* weights. Because the weights sum to 1 this is a weighted mean of the trims,
* so it moves smoothly and can never spike.
*/
function bedLevelAt(x, z) {
	const w = zoneWeights(x, z);
	let level = 0;
	for (const zone of ZONES) level += w[zone.id] * zone.bedTrim;
	return level;
}
/**
* True on the dance floor proper — the trapezoid, not the zone's circle. Used
* to decide when the crowd is close enough to be shouting over the PA.
*/
function isOnDanceFloor(x, z) {
	let inside = false;
	for (let i = 0, j = DANCE_FLOOR.length - 1; i < DANCE_FLOOR.length; j = i++) {
		const a = DANCE_FLOOR[i];
		const b = DANCE_FLOOR[j];
		if (a[1] > z !== b[1] > z) {
			if (x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1] || 1e-9) + a[0]) inside = !inside;
		}
	}
	return inside;
}
// src/audio/useSpatialAudio.ts
/** Crowd is measured inside this radius — the spec's 15 m. */
var CROWD_RADIUS = 15;
/** People within this of each other are one murmuring knot. */
var CLUSTER_RADIUS = 6;
/** Heads needed for a knot to be at full volume. */
var CLUSTER_FULL = 8;
/** How fast a cheer travels through a crowd (people reacting, not sound). */
var CHEER_SPREAD_SPEED = 35;
/** Mean seconds between clay bells while you are standing under the tree. */
var CHIME_INTERVAL = 2.6;
/**
* Fallback for `phase` until the scene sets it: the Kochi clock, with the same
* 17:00-to-midnight ramp App.tsx uses to fill the world. Mirrored rather than
* imported because App owns its own copy and this must not import App.
* `?hour=` is honoured so the dev override moves the crowd too.
*/
function clockPhase() {
	if (typeof window === "undefined") return .6;
	const raw = new URLSearchParams(window.location.search).get("hour");
	const override = raw == null ? null : Number(raw);
	const now = /* @__PURE__ */ new Date();
	const hour = override != null && Number.isFinite(override) ? clamp(override, 0, 24) : (now.getUTCHours() + 5.5 + now.getUTCMinutes() / 60) % 24;
	if (hour >= 17) return Math.min((hour - 17) / 7, 1);
	if (hour < 3) return Math.max(1 - hour / 3, .2);
	return 0;
}
/**
* Four knots on the dance floor, at the corners of its middle. Fixed points,
* not sampled per frame: a crowd that teleports its own centroid every tick
* swims, and these are standing where people actually stand — the crush at the
* barricade and the looser back corners under the canopy rim.
*/
function danceFloorKnots() {
	const c = PLACES.danceFloor;
	return DANCE_FLOOR.map((corner) => ({
		x: c.x + (corner[0] - c.x) * .62,
		z: c.z + (corner[1] - c.z) * .62
	}));
}
/**
* The stall ring: eleven stalls at 19 m around the trunk, arc-limited to miss
* the park wall to the east and the dance floor to the west (see
* world/shops/Stalls). Three knots along it is enough — they are a background
* mutter, not a crowd.
*/
function stallKnots() {
	const out = [];
	for (let i = 0; i < 3; i++) {
		const angle = Math.PI * (.35 + i / 2 * 1.3);
		out.push({
			x: PLACES.tree.x + Math.cos(angle) * 19,
			z: PLACES.tree.z + Math.sin(angle) * 19
		});
	}
	return out;
}
function useSpatialAudio(options = {}) {
	const autoUnlock = options.autoUnlock ?? true;
	const engine = (0, import_react.useMemo)(() => getAudioEngine(), []);
	const timers = (0, import_react.useRef)(/* @__PURE__ */ new Set());
	const state = (0, import_react.useRef)({
		listener: {
			x: 0,
			z: 0,
			yaw: 0,
			vx: 0,
			vz: 0
		},
		crowd: [],
		movers: [],
		stalls: [],
		phase: {
			dj: true,
			phase: clockPhase(),
			pappanjiBurning: false
		},
		cheers: [],
		bellBoost: 0,
		bellBoostAtMs: 0,
		lastBuildMs: 0,
		lastTickMs: 0,
		avatarSeenMs: -1e9,
		poseMovedMs: -1e9,
		lastPose: {
			x: 0,
			z: 0,
			heading: 0,
			speed: 0
		}
	});
	(0, import_react.useEffect)(() => {
		engine.setOcclusionProbe(occlusionBetween);
		return () => engine.setOcclusionProbe(null);
	}, [engine]);
	(0, import_react.useEffect)(() => {
		if (!autoUnlock) return;
		return engine.attachGestureUnlock();
	}, [engine, autoUnlock]);
	(0, import_react.useEffect)(() => {
		if (typeof document === "undefined") return;
		const onVisibility = () => void engine.setAwake(document.visibilityState === "visible");
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, [engine]);
	(0, import_react.useEffect)(() => {
		const pending = timers.current;
		return () => {
			for (const id of pending) clearTimeout(id);
			pending.clear();
			engine.setEmitters([]);
		};
	}, [engine]);
	const later = (0, import_react.useCallback)((fn, ms) => {
		const id = window.setTimeout(() => {
			timers.current.delete(id);
			fn();
		}, ms);
		timers.current.add(id);
	}, []);
	return (0, import_react.useMemo)(() => {
		const emitters = [];
		const fireworks = createFireworkAudio(engine);
		const feet = createFootsteps(engine);
		const music = createDjMusic(engine);
		const water = waterPoints();
		const floorKnots = danceFloorKnots();
		const stallRing = stallKnots();
		/** Scratch for the water search; never reallocated. */
		const nearWater = [];
		let chimeDue = CHIME_INTERVAL;
		const surfaceAt$1 = (x, z) => surfaceAt(x, z);
		const buildEmitters = (nowMs) => {
			const s = state.current;
			const l = s.listener;
			const phase = clamp(s.phase.phase, 0, 1);
			emitters.length = 0;
			emitters.push({
				key: "bed",
				sourceId: "bed_open",
				x: l.x,
				z: l.z,
				gain: bedLevelAt(l.x, l.z),
				global: true
			});
			const boostAge = (nowMs - s.bellBoostAtMs) / 1e3;
			const boost = s.bellBoost * Math.exp(-Math.max(boostAge, 0) / 2.5);
			emitters.push({
				key: "canopy",
				sourceId: "rain_tree_bells",
				x: PLACES.tree.x,
				z: PLACES.tree.z,
				gain: clamp(.75 + boost, 0, 1.6)
			});
			nearWater.length = 0;
			for (let i = 0; i < water.length; i++) {
				const p = water[i];
				if (!p) continue;
				const far = SOURCES[p.kind === "channel" ? "water_lap" : "sea_waves"].far;
				const d = Math.hypot(p.x - l.x, p.z - l.z);
				if (d < far) nearWater.push({
					i,
					d
				});
			}
			nearWater.sort((a, b) => a.d - b.d);
			for (let n = 0; n < Math.min(nearWater.length, 10); n++) {
				const entry = nearWater[n];
				if (!entry) continue;
				const p = water[entry.i];
				if (!p) continue;
				emitters.push({
					key: `water:${entry.i}`,
					sourceId: p.kind === "channel" ? "water_lap" : "sea_waves",
					x: p.x,
					z: p.z
				});
			}
			const dancers = suggestedCrowdCount(phase);
			const onFloor = isOnDanceFloor(l.x, l.z);
			const floorGain = clamp(dancers / 260, 0, 1.25) * (onFloor ? 1.45 : 1);
			for (let i = 0; i < floorKnots.length; i++) {
				const k = floorKnots[i];
				if (!k) continue;
				emitters.push({
					key: `floor:${i}`,
					sourceId: "crowd_murmur",
					x: k.x,
					z: k.z,
					gain: floorGain
				});
			}
			for (let i = 0; i < stallRing.length; i++) {
				const k = stallRing[i];
				if (!k) continue;
				emitters.push({
					key: `stalls:${i}`,
					sourceId: "crowd_murmur",
					x: k.x,
					z: k.z,
					gain: .25 + .4 * phase
				});
			}
			emitters.push({
				key: "park",
				sourceId: "crowd_murmur",
				x: PLACES.park.x,
				z: PLACES.park.z,
				gain: clamp(.65 - .45 * phase, 0, 1)
			});
			const clusters = [];
			for (const agent of s.crowd) {
				if (Math.hypot(agent.x - l.x, agent.z - l.z) > CROWD_RADIUS) continue;
				const weight = agent.speaking ? 2 : 1;
				let joined = false;
				for (const c of clusters) if (Math.hypot(agent.x - c.x / c.n, agent.z - c.z / c.n) <= CLUSTER_RADIUS) {
					c.x += agent.x * weight;
					c.z += agent.z * weight;
					c.n += weight;
					joined = true;
					break;
				}
				if (!joined && clusters.length < 5) clusters.push({
					x: agent.x * weight,
					z: agent.z * weight,
					n: weight
				});
			}
			for (let i = 0; i < clusters.length; i++) {
				const c = clusters[i];
				if (!c || c.n <= 0) continue;
				emitters.push({
					key: `crowd:${i}`,
					sourceId: "crowd_murmur",
					x: c.x / c.n,
					z: c.z / c.n,
					gain: clamp(c.n / CLUSTER_FULL, 0, 1)
				});
			}
			if (s.cheers.length > 0) {
				for (const e of emitters) {
					if (e.sourceId !== "crowd_murmur") continue;
					let lift = 0;
					for (const wave of s.cheers) {
						const age = (nowMs - wave.startedMs) / 1e3;
						if (age > 4) continue;
						const front = age * CHEER_SPREAD_SPEED;
						const d = Math.hypot(e.x - wave.x, e.z - wave.z);
						lift += wave.strength * smoothstep(front + 8, front - 8, d) * Math.exp(-age / 1.6) * .9;
					}
					if (lift > 0) e.gain = clamp((e.gain ?? 1) + lift, 0, 1.8);
				}
				s.cheers = s.cheers.filter((w) => (nowMs - w.startedMs) / 1e3 < 4);
			}
			for (const stall of s.stalls) emitters.push({
				key: stall.key,
				sourceId: stall.sourceId,
				x: stall.x,
				z: stall.z,
				gain: stall.gain
			});
			for (const m of s.movers) emitters.push({
				key: m.key,
				sourceId: m.sourceId,
				x: m.x,
				z: m.z,
				vx: m.vx,
				vz: m.vz,
				gain: m.gain
			});
			if (s.phase.pappanjiBurning) {
				const at = s.phase.pappanjiAt ?? PLACES.tree;
				emitters.push({
					key: "pappanji",
					sourceId: "pappanji_fire",
					x: at.x,
					z: at.z
				});
			}
			engine.setEmitters(emitters);
		};
		/** One clay bell, somewhere in the crown. */
		const chime = (gain) => {
			const angle = Math.random() * Math.PI * 2;
			const r = 6 + Math.random() * 14;
			engine.playOneShot("rain_tree_chime", {
				x: PLACES.tree.x + Math.cos(angle) * r,
				z: PLACES.tree.z + Math.sin(angle) * r,
				rate: .82 + Math.random() * .5,
				gain
			});
		};
		return {
			engine,
			unlock: async () => {
				const ok = await engine.unlock();
				if (ok) engine.prewarm([
					"bed_open",
					"rain_tree_bells",
					"water_lap",
					"sea_waves",
					"crowd_murmur",
					"rain_tree_chime",
					"footstep_grass",
					"footstep_stone",
					"footstep_sand",
					"footstep_wood",
					"footstep_bridge",
					"firework_crack"
				]);
				return ok;
			},
			/**
			* THE LISTENER IS THE AVATAR, never the camera.
			*
			* Two callers reach this every frame and they have identical signatures:
			* the scene's listener rig, with the ORBIT CAMERA's position, and the
			* third-person controller, with the AVATAR's. The camera sits four
			* metres behind the shoulder and swings round a standing body, so taking
			* its word for it would swing the whole mix with the view — which
			* spatial.ts calls the single most disorienting bug a 3D world can have,
			* and it is right.
			*
			* So while the controller is alive, the engine is given the controller's
			* published pose (src/player/localPose) whatever either caller passed,
			* and camera calls are dropped. "Alive" is decided from two signals,
			* because a standing avatar publishes the same numbers forever and a
			* moving one publishes at 10 Hz while the camera calls at 60:
			*
			*   - the pose CHANGED recently (walking), or
			*   - the position we were handed is within 10 m of the published pose,
			*     which in third person the camera always is and in orbit it is not.
			*
			* The second test can be fooled if the orbit camera happens to sit on
			* top of where the avatar was left, and that is harmless by
			* construction: being fooled means the two listeners are within ten
			* metres of each other.
			*
			* Position AND heading come from the body, not the lens: that is the
			* contract spatial.ts is built on.
			*/
			setListener: (x, z, yaw, vx = 0, vz = 0) => {
				const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
				const s = state.current;
				if (localPose.x !== 0 || localPose.z !== 0 || localPose.heading !== 0 || localPose.speed !== 0) {
					if (Math.hypot(x - localPose.x, z - localPose.z) <= 10 || nowMs - s.poseMovedMs < 1500) s.avatarSeenMs = nowMs;
				}
				if (nowMs - s.avatarSeenMs < 500) s.listener = {
					x: localPose.x,
					z: localPose.z,
					yaw: localPose.heading,
					vx: -Math.sin(localPose.heading) * localPose.speed,
					vz: -Math.cos(localPose.heading) * localPose.speed
				};
				else s.listener = {
					x,
					z,
					yaw,
					vx,
					vz
				};
				engine.setListener(s.listener);
			},
			setCrowd: (agents) => {
				state.current.crowd = agents;
			},
			setMovers: (movers) => {
				state.current.movers = movers;
			},
			setStalls: (stalls) => {
				state.current.stalls = stalls;
			},
			setPhase: (phase) => {
				state.current.phase = {
					...state.current.phase,
					...phase
				};
			},
			useBeatClock: (clock) => music.useClock(clock),
			setAvatarHeight: (metres) => feet.setAvatarHeight(metres),
			pulse: (strength = 1) => {
				const s = state.current;
				s.bellBoost = clamp(.35 + .45 * strength, 0, .9);
				s.bellBoostAtMs = typeof performance !== "undefined" ? performance.now() : Date.now();
				const count = Math.round(5 + 7 * clamp(strength, 0, 1));
				for (let i = 0; i < count; i++) {
					const angle = Math.random() * Math.PI * 2;
					const r = 6 + Math.random() * 14;
					engine.playOneShot("rain_tree_chime", {
						x: PLACES.tree.x + Math.cos(angle) * r,
						z: PLACES.tree.z + Math.sin(angle) * r,
						delay: Math.random() * 1.6,
						rate: .82 + Math.random() * .5,
						gain: .45 + Math.random() * .5
					});
				}
			},
			cheer: (x, z, strength = 1) => {
				const now = typeof performance !== "undefined" ? performance.now() : Date.now();
				state.current.cheers.push({
					x,
					z,
					startedMs: now,
					strength: clamp(strength, 0, 1.5)
				});
				const l = state.current.listener;
				const dx = l.x - x;
				const dz = l.z - z;
				const len = Math.hypot(dx, dz) || 1;
				engine.playOneShot("crowd_cheer", {
					x,
					z,
					gain: strength
				});
				engine.playOneShot("crowd_cheer", {
					x: x + dx / len * 14,
					z: z + dz / len * 14,
					gain: strength * .8,
					delay: 14 / CHEER_SPREAD_SPEED,
					rate: .97
				});
				engine.playOneShot("crowd_cheer", {
					x: x + dx / len * 28,
					z: z + dz / len * 28,
					gain: strength * .6,
					delay: 28 / CHEER_SPREAD_SPEED,
					rate: 1.04
				});
			},
			churchBells: (strikes = 12) => {
				const strike = (i) => {
					if (i >= strikes) return;
					engine.playOneShot("church_bells", {
						x: PLACES.tree.x,
						z: PLACES.tree.z - 300,
						rate: .4,
						gain: 1
					});
					engine.playOneShot("church_bells", {
						x: PLACES.tree.x + 120,
						z: PLACES.tree.z - 260,
						rate: .46,
						gain: .7,
						delay: .35
					});
					later(() => strike(i + 1), 2400);
				};
				strike(0);
			},
			footstep: (surface) => {
				const l = state.current.listener;
				const kind = surface ?? surfaceAt$1(l.x, l.z);
				engine.playOneShot(FOOTSTEP_BY_SURFACE[kind], {
					x: l.x,
					z: l.z,
					rate: .95 + Math.random() * .1,
					gain: .8
				});
			},
			firework: (burst) => fireworks.burst(burst),
			surfaceAt: surfaceAt$1,
			tick: (nowMs) => {
				if (!engine.running) return;
				const s = state.current;
				const dt = s.lastTickMs === 0 ? 0 : (nowMs - s.lastTickMs) / 1e3;
				s.lastTickMs = nowMs;
				const lp = s.lastPose;
				if (localPose.x !== lp.x || localPose.z !== lp.z || localPose.heading !== lp.heading || localPose.speed !== lp.speed) {
					lp.x = localPose.x;
					lp.z = localPose.z;
					lp.heading = localPose.heading;
					lp.speed = localPose.speed;
					s.poseMovedMs = nowMs;
				}
				if (nowMs - s.avatarSeenMs < 500 && dt > 0) feet.update(dt, localPose, surfaceAt$1);
				if (dt > 0) {
					const toTree = Math.hypot(s.listener.x - PLACES.tree.x, s.listener.z - PLACES.tree.z);
					const closeness = smoothstep(SOURCES.rain_tree_chime.far, 10, toTree);
					if (closeness > .01) {
						chimeDue -= dt * closeness;
						if (chimeDue <= 0) {
							chimeDue = CHIME_INTERVAL * (.5 + Math.random());
							chime(.3 + Math.random() * .4);
						}
					}
				}
				if (s.phase.dj) music.update(nowMs, s.listener, s.phase.phase, occlusionBetween(s.listener.x, s.listener.z, PLACES.pa.x, PLACES.pa.z));
				else music.stop();
				if (nowMs - s.lastBuildMs >= 45) {
					s.lastBuildMs = nowMs;
					buildEmitters(nowMs);
				}
				engine.update(nowMs);
			},
			stats: () => engine.stats(),
			debug: () => {
				const l = state.current.listener;
				return {
					zone: dominantZone(l.x, l.z),
					surface: surfaceAt$1(l.x, l.z),
					occlusionToPa: occlusionBetween(l.x, l.z, PLACES.pa.x, PLACES.pa.z),
					distanceToPa: Math.hypot(l.x - PLACES.pa.x, l.z - PLACES.pa.z),
					footsteps: feet.stats(),
					music: music.stats(),
					engine: engine.stats()
				};
			}
		};
	}, [engine, later]);
}
/**
* The mix, for the sliders. Separate from `useSpatialAudio` so a volume change
* re-renders three `<input type="range">` and nothing else.
*/
function useAudioMix() {
	const engine = (0, import_react.useMemo)(() => getAudioEngine(), []);
	return {
		mix: (0, import_react.useSyncExternalStore)(engine.subscribe, engine.getMix, engine.getMix),
		engine
	};
}
// src/components/Attribution.tsx
var import_jsx_runtime = require_jsx_runtime();
/**
* The street layout, buildings and coastline are derived from OpenStreetMap,
* which is ODbL licensed. That licence REQUIRES visible credit wherever the
* data is used, so this is not decoration — do not remove it.
*
* "Visible" is doing real work in that sentence. The old styling was white at
* 30% over a dark scene, roughly 2.3:1 against the sky, which is a credit you
* can only find if you already know it is there. It now sits at a contrast that
* passes for small text, on its own faint plate so it stays readable when the
* fireworks go off behind it.
*
* Bottom-LEFT and nothing else is there: the thumbstick above it is lifted
* clear (see TouchJoystick), the sound button moved to the opposite corner, and
* the lobby's countdown is centred. This corner is the credit's alone.
*/
function Attribution() {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", {
		href: "https://www.openstreetmap.org/copyright",
		target: "_blank",
		rel: "noreferrer noopener",
		className: "pointer-events-auto absolute bottom-[calc(0.5rem+env(safe-area-inset-bottom))] left-[calc(0.5rem+env(safe-area-inset-left))] z-30 flex min-h-6 items-center rounded-md bg-slate-950/45 px-1.5 text-[0.6rem] text-white/65 backdrop-blur-[2px] transition hover:bg-slate-950/70 hover:text-white hover:underline pointer-coarse:min-h-8 pointer-coarse:px-2",
		children: "Map data © OpenStreetMap contributors"
	});
}
// src/components/AudioControls.tsx
/**
* Sound controls: the tap that starts audio, the headphones hint, and the three
* sliders.
*
* Why a button at all — browsers refuse to make a sound before a gesture, and
* a world that is silently waiting for permission looks broken. So the first
* state of this control is an invitation, not a volume knob.
*
* Why three sliders and not four — music, ambience and voices are the three
* things a visitor actually wants to balance ("too loud", "I can't hear my
* friend", "I want the sea"). The engine's fourth bus, sfx, rides the ambience
* slider; see sources.ts.
*/
var HINT_KEY = "canarymas.audio.hint-seen";
function hintAlreadySeen() {
	try {
		return localStorage.getItem(HINT_KEY) === "1";
	} catch {
		return false;
	}
}
function AudioControls({ className = "", onEnable }) {
	const { mix, engine } = useAudioMix();
	const [running, setRunning] = (0, import_react.useState)(engine.running);
	const [open, setOpen] = (0, import_react.useState)(false);
	const [hintSeen, setHintSeen] = (0, import_react.useState)(hintAlreadySeen);
	(0, import_react.useEffect)(() => {
		if (running) return;
		const id = window.setInterval(() => {
			if (engine.running) setRunning(true);
		}, 1e3);
		return () => window.clearInterval(id);
	}, [engine, running]);
	const dismissHint = (0, import_react.useCallback)(() => {
		setHintSeen(true);
		try {
			localStorage.setItem(HINT_KEY, "1");
		} catch {}
	}, []);
	const enable = (0, import_react.useCallback)(async () => {
		const ok = onEnable ? await onEnable() : await engine.unlock();
		setRunning(ok);
		setOpen(ok);
		dismissHint();
	}, [
		engine,
		onEnable,
		dismissHint
	]);
	if (!running) return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: `pointer-events-auto flex flex-col items-end gap-1.5 ${className}`,
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
			type: "button",
			onClick: () => void enable(),
			className: "flex min-h-9 items-center gap-2 rounded-lg border border-white/15 bg-slate-950/65 px-3 text-xs text-white shadow-lg backdrop-blur-md transition hover:bg-slate-900/80 pointer-coarse:min-h-11 pointer-coarse:px-4",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(SpeakerIcon, { muted: true }), "Turn on sound"]
		}), !hintSeen && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
			className: "max-w-[13rem] rounded-lg border border-white/10 bg-slate-950/55 px-3 py-2 text-right text-[0.65rem] leading-relaxed text-white/70 shadow-lg backdrop-blur-md",
			children: "Headphones recommended — the sea, the stage and the crowd are placed around you in 3D."
		})]
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: `pointer-events-auto flex flex-col items-end gap-1.5 ${className}`,
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
			type: "button",
			onClick: () => setOpen((v) => !v),
			"aria-expanded": open,
			"aria-label": open ? "Hide sound settings" : "Sound settings",
			className: "flex min-h-9 items-center gap-2 rounded-lg border border-white/15 bg-slate-950/65 px-2.5 text-xs text-white shadow-lg backdrop-blur-md transition hover:bg-slate-900/80 pointer-coarse:min-h-11 pointer-coarse:px-3.5",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(SpeakerIcon, { muted: mix.muted }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				className: "text-white/80",
				children: "Sound"
			})]
		}), open && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "w-56 rounded-lg border border-white/15 bg-slate-950/75 p-3 text-xs text-white shadow-xl backdrop-blur-md motion-safe:animate-rise",
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Slider, {
					label: "Music",
					hint: "Stage PA, chenda",
					value: mix.music,
					disabled: mix.muted,
					onChange: (v) => engine.setVolume("music", v)
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Slider, {
					label: "Ambience",
					hint: "Sea, bells, streets",
					value: mix.ambience,
					disabled: mix.muted,
					onChange: (v) => engine.setVolume("ambience", v)
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Slider, {
					label: "Voices",
					hint: "Crowd, vendors, chat",
					value: mix.voice,
					disabled: mix.muted,
					onChange: (v) => engine.setVolume("voice", v)
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					onClick: () => engine.setMuted(!mix.muted),
					className: "mt-1 flex min-h-9 w-full items-center justify-center rounded-md border border-white/20 px-2 text-[0.7rem] text-white/80 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-11",
					children: mix.muted ? "Unmute everything" : "Mute everything"
				}),
				!hintSeen && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
					className: "mt-2 border-t border-white/10 pt-2 text-[0.62rem] leading-relaxed text-white/60",
					children: [
						"Headphones recommended — sound is placed around your avatar, not the camera.",
						" ",
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: dismissHint,
							className: "underline underline-offset-2 hover:text-white/80",
							children: "Got it"
						})
					]
				})
			]
		})]
	});
}
function Slider({ label, hint, value, disabled, onChange }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", {
		className: `mb-2.5 block ${disabled ? "opacity-40" : ""}`,
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
				className: "flex items-baseline justify-between",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					className: "text-[0.7rem] text-white/85",
					children: label
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					className: "text-[0.6rem] tabular-nums text-white/55",
					children: Math.round(value * 100)
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
				type: "range",
				min: 0,
				max: 1,
				step: .01,
				value,
				disabled,
				"aria-label": `${label} volume`,
				onChange: (event) => onChange(Number(event.target.value)),
				className: "mt-1.5 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/25 accent-white pointer-coarse:h-2.5"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				className: "mt-0.5 block text-[0.58rem] text-white/50",
				children: hint
			})
		]
	});
}
function SpeakerIcon({ muted }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", {
		viewBox: "0 0 24 24",
		"aria-hidden": "true",
		className: "h-3.5 w-3.5 fill-none stroke-current stroke-[1.8]",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", {
			d: "M4 9.5h3.2L12 5.5v13L7.2 14.5H4z",
			strokeLinejoin: "round"
		}), muted ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", {
			d: "M16 9.5l4 5m0-5l-4 5",
			strokeLinecap: "round"
		}) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", {
			d: "M15.5 9.2a4 4 0 0 1 0 5.6",
			strokeLinecap: "round"
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", {
			d: "M18 7a7.5 7.5 0 0 1 0 10",
			strokeLinecap: "round"
		})] })]
	});
}
// src/player/avatarPresets.ts
var AVATAR_PRESETS = [{
	id: "kochi-man",
	label: "Linen shirt",
	description: "A man in a cream half-sleeve linen shirt worn out over indigo jeans, short cropped black hair, a steel watch, and brown leather sandals.",
	skin: "#8d5a3b",
	hair: "#17110c",
	hairStyle: "crop",
	shirt: "#e4ddcb",
	accent: "#8a6a4a",
	lower: "#2c3a55",
	shoes: "#4a3526",
	sleeve: "short",
	hem: "untucked",
	drape: "none",
	wrist: "watch",
	footwear: "sandals",
	build: "average",
	heightM: 1.74,
	accessories: []
}, {
	id: "kochi-woman",
	label: "Teal kurta",
	description: "A woman in a deep teal kurta over charcoal churidar, a saffron dupatta over one shoulder, long black hair tied back, glass bangles, and dark flat sandals.",
	skin: "#a9704a",
	hair: "#140f0b",
	hairStyle: "ponytail",
	shirt: "#1f6f6a",
	accent: "#d98a33",
	lower: "#33333c",
	shoes: "#241c18",
	sleeve: "short",
	hem: "kurta",
	drape: "stole",
	wrist: "bangles",
	footwear: "sandals",
	build: "slim",
	heightM: 1.62,
	accessories: []
}];
var DEFAULT_AVATAR_ID = AVATAR_PRESETS[0].id;
/** Null rather than a throw: a stored id from an older build is data, not a bug. */
function findAvatarPreset(id) {
	return AVATAR_PRESETS.find((preset) => preset.id === id) ?? null;
}
/** Never null — the entry UI always has something to draw. */
function avatarPresetOrDefault(id) {
	return (id ? findAvatarPreset(id) : null) ?? AVATAR_PRESETS[0];
}
/**
* Preset -> the rig's own appearance shape. Kept as a function, not a stored
* field, so the preset stays readable data and the rig stays free to add or
* rename appearance keys without the presets being rewritten.
*
* NOTE: the rig scales itself from `height` and `build`, so nothing that
* renders a preset should apply a scale of its own.
*/
function appearanceOf(preset) {
	return {
		skin: preset.skin,
		hair: preset.hair,
		shirt: preset.shirt,
		accent: preset.accent,
		trousers: preset.lower,
		shoes: preset.shoes,
		build: preset.build,
		height: preset.heightM,
		hairStyle: preset.hairStyle,
		sleeve: preset.sleeve,
		hem: preset.hem,
		drape: preset.drape,
		wrist: preset.wrist,
		footwear: preset.footwear,
		accessories: [...preset.accessories]
	};
}
// src/player/profile.ts
/**
* One namespaced key for the whole profile. One key rather than three means a
* read can never see a half-written identity (a name with someone else's
* avatar), because localStorage writes a single string atomically.
*/
var PROFILE_STORAGE_KEY = "canarymas.player.profile";
/**
* Characters stripped from a name before it is stored or drawn.
*
* C0/C1 controls would break the name tag above the avatar's head; the
* zero-width and bidi-override run is the classic trick for making a name
* render as something other than what it is. Angle brackets go too, only
* because protocol.ts strips them on the wire — leaving them in would mean the
* name in this panel is not the name other visitors see.
*/
var UNSAFE_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f<>\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
/**
* Trim, de-fang and clamp. Pure and total: anything in, a safe string out,
* possibly empty. The empty result is what the Enter button tests against.
*/
function normalizeName(raw) {
	return raw.replace(UNSAFE_NAME_CHARS, "").replace(/\s+/g, " ").trim().slice(0, 16);
}
function isValidName(raw) {
	return normalizeName(raw).length >= 1;
}
/** Shape guard. Written out longhand because the value came from outside. */
function parseProfile(value) {
	if (typeof value !== "object" || value === null) return null;
	const record = value;
	const rawName = record.name;
	if (typeof rawName !== "string") return null;
	const name = normalizeName(rawName);
	if (name.length < 1) return null;
	const rawAvatarId = record.avatarId;
	const avatarId = typeof rawAvatarId === "string" && findAvatarPreset(rawAvatarId) !== null ? rawAvatarId : DEFAULT_AVATAR_ID;
	const rawUpdatedAt = record.updatedAt;
	return {
		name,
		avatarId,
		updatedAt: typeof rawUpdatedAt === "number" && Number.isFinite(rawUpdatedAt) ? rawUpdatedAt : 0
	};
}
/** Null means "we have nothing usable" — missing, blocked, or corrupt alike. */
function loadProfile() {
	let stored = null;
	try {
		stored = window.localStorage.getItem(PROFILE_STORAGE_KEY);
	} catch {
		return null;
	}
	if (stored === null) return null;
	try {
		return parseProfile(JSON.parse(stored));
	} catch {
		return null;
	}
}
/**
* Normalises, writes, and returns what it stored. Returns the profile even when
* the write failed, so the current session still works with storage blocked —
* the identity simply will not outlive the tab.
*/
function saveProfile(name, avatarId) {
	const profile = {
		name: normalizeName(name),
		avatarId: findAvatarPreset(avatarId) !== null ? avatarId : DEFAULT_AVATAR_ID,
		updatedAt: Date.now()
	};
	try {
		window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
	} catch {}
	return profile;
}
// src/hooks/usePrefersReducedMotion.ts
/**
* Does this visitor ask the OS to keep motion down?
*
* Tailwind's `motion-reduce:` variant covers CSS, but three of the things that
* move here are not CSS — the turntable in the avatar picker, the pulse on the
* "near you" dots, and the entry panel's own transitions. Those need the answer
* as a boolean in React, so this is the one place that reads the query.
*
* Live, not read-once: macOS and Windows both let you flip this setting while
* the tab is open, and someone who turns it on mid-session has almost certainly
* just been made ill by something on screen.
*/
var QUERY$1 = "(prefers-reduced-motion: reduce)";
function read$2() {
	if (typeof window === "undefined" || !window.matchMedia) return false;
	return window.matchMedia(QUERY$1).matches;
}
function usePrefersReducedMotion() {
	const [reduced, setReduced] = (0, import_react.useState)(read$2);
	(0, import_react.useEffect)(() => {
		if (typeof window === "undefined" || !window.matchMedia) return;
		const query = window.matchMedia(QUERY$1);
		const sync = () => setReduced(query.matches);
		sync();
		query.addEventListener("change", sync);
		return () => query.removeEventListener("change", sync);
	}, []);
	return reduced;
}
// src/lib/webgl.ts
/**
* Not every visitor gets a GPU — locked-down work laptops, old phones and
* browsers with hardware acceleration disabled all fail here. Detect it up
* front so the page can show something instead of a blank canvas.
*/
function supportsWebGL() {
	if (typeof window === "undefined") return false;
	try {
		const canvas = document.createElement("canvas");
		return (canvas.getContext("webgl2") ?? canvas.getContext("webgl") ?? canvas.getContext("experimental-webgl")) != null;
	} catch {
		return false;
	}
}
// src/components/AvatarPreview.tsx
/** Radians per second. Slow enough to read, fast enough to show the back. */
var SPIN_RATE = .5;
function Turntable({ preset, spin }) {
	const group = (0, import_react.useRef)(null);
	useFrame((_state, delta) => {
		if (!spin || group.current === null) return;
		group.current.rotation.y += delta * SPIN_RATE;
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("group", {
		position: [
			0,
			-preset.heightM * .52,
			0
		],
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("group", {
			ref: group,
			children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(AvatarRig, {
				appearance: appearanceOf(preset),
				animation: { state: "idle" },
				castShadow: false
			})
		})
	});
}
/**
* Flat stand-in: a stack of the preset's own colours. Used where a GPU is not
* available, and as the small thumbnail on the returning-visitor card, where a
* whole WebGL context for a 28px disc would be absurd.
*/
function AvatarSwatch({ preset, className = "h-9 w-9" }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
		"aria-hidden": "true",
		className: `relative block shrink-0 overflow-hidden rounded-full border border-white/20 ${className}`,
		style: { background: preset.lower },
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				className: "absolute inset-x-0 bottom-0 block h-[58%]",
				style: { background: preset.shirt }
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				className: "absolute top-[14%] left-1/2 block h-[38%] w-[38%] -translate-x-1/2 rounded-full",
				style: { background: preset.skin }
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				className: "absolute top-[10%] left-1/2 block h-[20%] w-[42%] -translate-x-1/2 rounded-t-full",
				style: { background: preset.hair }
			})
		]
	});
}
function AvatarPreview({ preset, spin = true, className = "h-40 w-24" }) {
	const [canRender3D] = (0, import_react.useState)(supportsWebGL);
	if (!canRender3D) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		className: `flex items-center justify-center ${className}`,
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(AvatarSwatch, {
			preset,
			className: "h-12 w-12"
		})
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		className,
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(Canvas, {
			dpr: 1,
			frameloop: spin ? "always" : "demand",
			gl: {
				antialias: true,
				powerPreference: "low-power"
			},
			camera: {
				position: [
					0,
					.05,
					-3.3
				],
				fov: 34,
				near: .1,
				far: 14
			},
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("ambientLight", { intensity: .75 }),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("directionalLight", {
					position: [
						1.9,
						3.1,
						-3
					],
					intensity: 2.1
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("directionalLight", {
					position: [
						-1.8,
						1.2,
						1.6
					],
					intensity: .85,
					color: "#ffb870"
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Turntable, {
					preset,
					spin
				})
			]
		})
	});
}
// src/components/AvatarPicker.tsx
function AvatarCard({ preset, selected, spin, onSelect, onKeyDown, buttonRef }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
		ref: buttonRef,
		type: "button",
		role: "radio",
		"aria-checked": selected,
		tabIndex: selected ? 0 : -1,
		title: preset.description,
		onClick: onSelect,
		onKeyDown,
		className: `flex flex-col items-center gap-1 rounded-xl border p-1.5 transition ${selected ? "border-amber-300/80 bg-white/15 shadow-[0_0_20px_-6px_rgba(252,211,77,0.7)]" : "border-white/15 bg-white/5 hover:border-white/35 hover:bg-white/10"}`,
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				className: "sr-only",
				children: preset.description
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(AvatarPreview, {
				preset,
				spin,
				className: "h-32 w-24 sm:h-36 sm:w-28"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
				"aria-hidden": "true",
				className: `flex items-center gap-1 text-[0.62rem] tracking-wide ${selected ? "font-medium text-white" : "text-white/60"}`,
				children: [selected && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					className: "text-amber-300",
					children: "✓"
				}), preset.label]
			})
		]
	});
}
function AvatarPicker({ value, onChange, className }) {
	const buttons = (0, import_react.useRef)([]);
	const reducedMotion = usePrefersReducedMotion();
	const move = (from, step) => {
		const next = (from + step + AVATAR_PRESETS.length) % AVATAR_PRESETS.length;
		const preset = AVATAR_PRESETS[next];
		if (preset === void 0) return;
		onChange(preset.id);
		buttons.current[next]?.focus();
	};
	const handleKeyDown = (index) => (event) => {
		switch (event.key) {
			case "ArrowRight":
			case "ArrowDown":
				event.preventDefault();
				move(index, 1);
				break;
			case "ArrowLeft":
			case "ArrowUp":
				event.preventDefault();
				move(index, -1);
				break;
			case "Home":
				event.preventDefault();
				move(-1, 1);
				break;
			case "End":
				event.preventDefault();
				move(0, -1);
		}
	};
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		role: "radiogroup",
		"aria-label": "Choose how you look",
		className: `flex gap-2 ${className ?? ""}`,
		children: AVATAR_PRESETS.map((preset, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(AvatarCard, {
			preset,
			selected: preset.id === value,
			spin: preset.id === value && !reducedMotion,
			onSelect: () => onChange(preset.id),
			onKeyDown: handleKeyDown(index),
			buttonRef: (element) => {
				buttons.current[index] = element;
			}
		}, preset.id))
	});
}
// src/components/EntryPanel.tsx
var PANEL = "pointer-events-auto rounded-2xl border border-white/15 bg-slate-950/70 text-white shadow-[0_8px_32px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl motion-safe:animate-rise";
var PRIMARY = "flex min-h-9 items-center justify-center rounded-lg bg-white px-3 text-xs font-semibold text-slate-900 transition hover:bg-amber-100 active:bg-amber-200 disabled:cursor-not-allowed disabled:bg-white/40 disabled:text-slate-900/50 pointer-coarse:min-h-11 pointer-coarse:text-sm";
var GHOST = "flex min-h-8 items-center rounded-md border border-white/20 px-2.5 text-[0.7rem] text-white/75 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-10 pointer-coarse:px-3.5";
var FIELD = "min-h-9 min-w-0 rounded-lg border border-white/20 bg-white/8 px-2.5 text-xs text-white placeholder-white/40 transition focus:border-amber-300/70 focus:bg-white/12 pointer-coarse:min-h-11 pointer-coarse:text-base";
var QUIET_LINK = "self-start rounded text-[0.68rem] text-white/50 underline-offset-2 transition hover:text-white hover:underline pointer-coarse:py-1.5 pointer-coarse:text-xs";
function PencilIcon() {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", {
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 1.9,
		strokeLinecap: "round",
		strokeLinejoin: "round",
		"aria-hidden": "true",
		className: "h-3.5 w-3.5",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M12 20h9" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M16.4 3.6a2.1 2.1 0 0 1 3 3L7.2 18.8 3 20l1.2-4.2Z" })]
	});
}
function EntryPanel({ onEnter, onLeave, inWorld }) {
	const [profile, setProfile] = (0, import_react.useState)(loadProfile);
	const [view, setView] = (0, import_react.useState)(profile === null ? "setup" : "saved");
	const [draftName, setDraftName] = (0, import_react.useState)(() => profile?.name ?? "");
	const [avatarId, setAvatarId] = (0, import_react.useState)(() => profile?.avatarId ?? DEFAULT_AVATAR_ID);
	const [showNameError, setShowNameError] = (0, import_react.useState)(false);
	const nameInput = (0, import_react.useRef)(null);
	const headingId = (0, import_react.useId)();
	const nameHintId = (0, import_react.useId)();
	(0, import_react.useEffect)(() => {
		if (view === "editName") nameInput.current?.select();
	}, [view]);
	const preset = avatarPresetOrDefault(avatarId);
	const nameOk = isValidName(draftName);
	/** Persist then hand up. Both callers want exactly this, in this order. */
	const commitAndEnter = (name, chosenAvatarId) => {
		const saved = saveProfile(name, chosenAvatarId);
		setProfile(saved);
		setDraftName(saved.name);
		setAvatarId(saved.avatarId);
		setView("saved");
		setShowNameError(false);
		onEnter(saved);
	};
	if (inWorld) {
		const shownName = profile?.name ?? draftName;
		return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: `${PANEL} flex items-center gap-2 py-1.5 pr-1.5 pl-2.5 text-xs`,
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
				className: "flex min-w-0 items-center gap-1.5",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(AvatarSwatch, {
					preset,
					className: "h-5 w-5"
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					className: "max-w-[4.5rem] truncate font-medium sm:max-w-[8rem]",
					title: shownName,
					children: shownName
				})]
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				onClick: onLeave,
				className: GHOST,
				children: "Leave"
			})]
		});
	}
	if (view === "setup") {
		const submit = (event) => {
			event.preventDefault();
			if (!nameOk) {
				setShowNameError(true);
				nameInput.current?.focus();
				return;
			}
			commitAndEnter(draftName, avatarId);
		};
		return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
			onSubmit: submit,
			"aria-labelledby": headingId,
			className: `${PANEL} w-[17rem] max-w-full p-3.5 sm:w-[18.5rem]`,
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					id: headingId,
					className: "text-[0.6rem] tracking-[0.2em] text-white/55 uppercase",
					children: "Who are you?"
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(AvatarPicker, {
					value: avatarId,
					onChange: setAvatarId,
					className: "mt-2.5 justify-center"
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "mt-3 flex items-start gap-2",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "flex min-w-0 flex-1 flex-col",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
							ref: nameInput,
							value: draftName,
							onChange: (event) => {
								setDraftName(event.target.value);
								if (showNameError && isValidName(event.target.value)) setShowNameError(false);
							},
							placeholder: "your name",
							"aria-label": "Your name",
							"aria-describedby": nameHintId,
							"aria-invalid": showNameError,
							autoComplete: "nickname",
							autoCapitalize: "words",
							autoCorrect: "off",
							spellCheck: false,
							enterKeyHint: "go",
							maxLength: 16,
							className: `${FIELD} w-full ${showNameError ? "border-amber-300/80" : ""}`
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							id: nameHintId,
							className: `mt-1 text-[0.6rem] leading-tight ${showNameError ? "text-amber-200" : "text-white/40"}`,
							children: showNameError ? "Pick any name — one letter is enough." : `Shown above your head. Up to 16 characters.`
						})]
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "submit",
						className: PRIMARY,
						children: "Enter"
					})]
				}),
				profile !== null && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					onClick: () => {
						setDraftName(profile.name);
						setAvatarId(profile.avatarId);
						setShowNameError(false);
						setView("saved");
					},
					className: `${QUIET_LINK} mt-2`,
					children: "Cancel"
				})
			]
		});
	}
	if (profile === null) return null;
	const editing = view === "editName";
	const commitNameEdit = () => {
		const name = normalizeName(draftName);
		if (name.length === 0) {
			setDraftName(profile.name);
			setView("saved");
			return;
		}
		const saved = saveProfile(name, profile.avatarId);
		setProfile(saved);
		setDraftName(saved.name);
		setView("saved");
	};
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		role: "group",
		"aria-label": "Your saved visitor profile",
		className: `${PANEL} flex w-[15.5rem] max-w-full flex-col p-3 sm:w-60`,
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex items-center gap-2.5",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(AvatarSwatch, {
					preset,
					className: "h-10 w-10"
				}), editing ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
					ref: nameInput,
					value: draftName,
					onChange: (event) => setDraftName(event.target.value),
					onBlur: commitNameEdit,
					onKeyDown: (event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							commitNameEdit();
						} else if (event.key === "Escape") {
							event.preventDefault();
							setDraftName(profile.name);
							setView("saved");
						}
					},
					"aria-label": "Your name",
					autoCapitalize: "words",
					autoCorrect: "off",
					spellCheck: false,
					enterKeyHint: "done",
					maxLength: 16,
					className: `${FIELD} flex-1`
				}) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
					className: "min-w-0 flex-1",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						className: "block text-[0.55rem] tracking-[0.2em] text-white/50 uppercase",
						children: "Welcome back"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						className: "block truncate text-sm font-semibold",
						title: profile.name,
						children: profile.name
					})]
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
					type: "button",
					"aria-label": `Edit your name, currently ${profile.name}`,
					onClick: () => {
						setDraftName(profile.name);
						setView("editName");
					},
					className: `${GHOST} shrink-0 gap-1.5`,
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(PencilIcon, {}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						"aria-hidden": "true",
						children: "Edit"
					})]
				})] })]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				onClick: () => commitAndEnter(editing ? draftName : profile.name, profile.avatarId),
				disabled: editing && !nameOk,
				className: `${PRIMARY} mt-3 w-full`,
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
					className: "block truncate",
					children: ["Enter as ", editing ? normalizeName(draftName) || profile.name : profile.name]
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				onClick: () => {
					setDraftName(profile.name);
					setAvatarId(profile.avatarId);
					setShowNameError(false);
					setView("setup");
				},
				className: `${QUIET_LINK} mt-2 self-center`,
				children: "Change your look"
			})
		]
	});
}
// src/event.ts
/**
* Single source of truth for the event. Change the year, moment or place names
* here — nothing in the 3D world hard-codes them.
*/
var EVENT = {
	/** Shown as the wordmark on screen and as the browser tab title. */
	brand: "canarymas",
	city: "Kochi",
	venue: "Fort Kochi",
	year: 2027,
	/** Midnight IST on 1 Jan 2027. IST is UTC+5:30, so that is 18:30 UTC on 31 Dec. */
	target: /* @__PURE__ */ new Date("2026-12-31T18:30:00Z")
};
/** How long the finale keeps going after midnight before easing back. */
var FINALE_DURATION_MS = 6e5;
// src/components/ControlsHelp.tsx
/**
* "How do I move?" — answered without being asked, once, then put away.
*
* WHY it opens itself on arrival: the single most common failure of a 3D page
* is a visitor standing still because nothing told them W A S D does anything.
* So the panel shows itself the first time someone enters the world and closes
* itself eight seconds later, which is long enough to read four lines and short
* enough not to be furniture. After that it is a `?` button, and the fact that
* it has been seen is remembered — a returning visitor is not lectured again.
*
* WHY the keyboard and touch lists are separate: telling a phone about Shift to
* run, or a laptop about dragging with two thumbs, is worse than saying nothing.
*/
var SEEN_KEY = "canarymas.controls.seen";
function alreadySeen() {
	try {
		return localStorage.getItem(SEEN_KEY) === "1";
	} catch {
		return false;
	}
}
function markSeen() {
	try {
		localStorage.setItem(SEEN_KEY, "1");
	} catch {}
}
/** Long enough to read, short enough not to be in the way while walking. */
var AUTO_CLOSE_MS = 8e3;
var KEYBOARD_ROWS = [
	{
		keys: [
			"W",
			"A",
			"S",
			"D"
		],
		what: "Walk"
	},
	{
		keys: ["Shift"],
		what: "Run"
	},
	{
		keys: ["Drag"],
		what: "Look around"
	},
	{
		keys: ["Scroll"],
		what: "Zoom in and out"
	},
	{
		keys: ["V"],
		what: "Hold to talk"
	}
];
var TOUCH_ROWS = [
	{
		keys: ["Stick"],
		what: "Walk — push to the edge to run"
	},
	{
		keys: ["Drag"],
		what: "Look around"
	},
	{
		keys: ["Pinch"],
		what: "Zoom in and out"
	},
	{
		keys: ["Hold"],
		what: "Talk — the button by the mic"
	}
];
function Key({ children }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("kbd", {
		className: "rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-sans text-[0.6rem] leading-none font-medium text-white/85",
		children
	});
}
function ControlsHelp({ coarsePointer }) {
	const [open, setOpen] = (0, import_react.useState)(() => !alreadySeen());
	const panelId = (0, import_react.useId)();
	const closeTimer = (0, import_react.useRef)(null);
	const selfOpened = (0, import_react.useRef)(open);
	(0, import_react.useEffect)(() => {
		if (!selfOpened.current) return;
		closeTimer.current = window.setTimeout(() => {
			setOpen(false);
			markSeen();
		}, AUTO_CLOSE_MS);
		return () => {
			if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
			closeTimer.current = null;
		};
	}, []);
	(0, import_react.useEffect)(() => {
		if (!open) return;
		const onKeyDown = (event) => {
			if (event.key !== "Escape") return;
			setOpen(false);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open]);
	const rows = coarsePointer ? TOUCH_ROWS : KEYBOARD_ROWS;
	const toggle = () => {
		if (closeTimer.current !== null) {
			window.clearTimeout(closeTimer.current);
			closeTimer.current = null;
		}
		markSeen();
		setOpen((v) => !v);
	};
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "pointer-events-auto flex flex-col items-start gap-1.5",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
			type: "button",
			onClick: toggle,
			"aria-expanded": open,
			"aria-controls": panelId,
			"aria-label": open ? "Hide the controls" : "Show the controls",
			className: "flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-white/15 bg-slate-950/55 px-2 text-[0.65rem] text-white/70 shadow-sm backdrop-blur-md transition outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-amber-300/80 pointer-coarse:h-9 pointer-coarse:min-w-9",
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				"aria-hidden": "true",
				className: "font-semibold",
				children: "?"
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				"aria-hidden": "true",
				className: "hidden sm:inline",
				children: "Controls"
			})]
		}), open && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dl", {
			id: panelId,
			className: "grid grid-cols-[auto_1fr] items-center gap-x-2.5 gap-y-1.5 rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2.5 text-white shadow-lg backdrop-blur-md motion-safe:animate-rise",
			children: rows.map((row) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "contents",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", {
					className: "flex gap-1",
					children: row.keys.map((key) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Key, { children: key }, key))
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", {
					className: "text-[0.68rem] leading-tight text-white/70",
					children: row.what
				})]
			}, row.what))
		})]
	});
}
// src/components/Countdown.tsx
/**
* The clock to midnight, in two sizes.
*
* `Countdown` is the lobby hero — the thing you see before you are anybody.
* `CountdownStrip` is what survives into the world: one line, no bigger than
* the brand beside it, because a visitor walking the promenade wants to see the
* promenade. Same numbers, same source, two very different jobs.
*
* NOTE: this component only draws. Where it sits is the caller's business —
* that is the whole reason the full-screen wrapper came out of here.
*/
var pad = (value) => String(value).padStart(2, "0");
/**
* One sentence for screen readers, replacing four unlabelled numbers that a
* screen reader would otherwise announce every single second. The visual digits
* are hidden from the accessibility tree; this is what is actually read out.
*/
function spoken(value) {
	if (value.arrived) return `Happy New Year ${EVENT.year}`;
	const parts = [];
	if (value.days > 0) parts.push(`${value.days} day${value.days === 1 ? "" : "s"}`);
	if (value.hours > 0) parts.push(`${value.hours} hour${value.hours === 1 ? "" : "s"}`);
	parts.push(`${value.minutes} minute${value.minutes === 1 ? "" : "s"}`);
	return `${parts.join(", ")} until ${EVENT.year}`;
}
function Unit({ value, label }) {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex flex-col items-center",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
			className: "font-mono text-[2.1rem] leading-none font-semibold text-white tabular-nums sm:text-5xl",
			children: value
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
			className: "mt-1.5 text-[0.55rem] tracking-[0.22em] text-white/55 uppercase sm:text-[0.65rem]",
			children: label
		})]
	});
}
/**
* The lobby clock. `aria-hidden` on the digits plus a single polite live region
* means assistive tech hears "4 days, 2 hours, 11 minutes until 2027" when it
* matters, not a torrent of bare integers.
*/
function Countdown({ value }) {
	if (value.arrived) return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
		className: "bg-gradient-to-b from-amber-200 to-amber-400 bg-clip-text text-center text-[2.4rem] leading-tight font-bold tracking-tight text-transparent drop-shadow-lg sm:text-7xl",
		children: ["Happy New Year ", EVENT.year]
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "flex flex-col items-center gap-2.5",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				"aria-hidden": "true",
				className: "flex items-start gap-4 sm:gap-9",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Unit, {
						value: String(value.days),
						label: "Days"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Unit, {
						value: pad(value.hours),
						label: "Hours"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Unit, {
						value: pad(value.minutes),
						label: "Minutes"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Unit, {
						value: pad(value.seconds),
						label: "Seconds"
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
				"aria-hidden": "true",
				className: "text-[0.6rem] tracking-[0.3em] text-white/50 uppercase sm:text-xs",
				children: ["to ", EVENT.year]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				role: "status",
				"aria-live": "polite",
				className: "sr-only",
				children: spoken(value)
			})
		]
	});
}
/**
* The in-world clock: `13d 04:22:10`. Monospaced and tabular so the digits do
* not jitter the brand beside them every second.
*/
function CountdownStrip({ value }) {
	if (value.arrived) return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
		className: "text-[0.7rem] font-semibold tracking-wide text-amber-200",
		children: ["Happy New Year ", EVENT.year]
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
		className: "flex items-baseline gap-1.5",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
				"aria-hidden": "true",
				className: "font-mono text-[0.78rem] leading-none font-medium text-white/90 tabular-nums",
				children: [
					value.days > 0 && `${value.days}d `,
					pad(value.hours),
					":",
					pad(value.minutes),
					":",
					pad(value.seconds)
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
				"aria-hidden": "true",
				className: "hidden text-[0.5rem] tracking-[0.18em] text-white/40 uppercase sm:inline",
				children: ["to ", EVENT.year]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
				className: "sr-only",
				children: spoken(value)
			})
		]
	});
}
// src/components/Hud.tsx
function Wordmark() {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h1", {
		className: "flex flex-col items-center gap-1",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
			className: "text-lg leading-none font-semibold tracking-[0.3em] text-white/90 lowercase sm:text-2xl",
			children: EVENT.brand
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
			className: "text-[0.55rem] tracking-[0.4em] text-white/50 uppercase sm:text-[0.65rem]",
			children: EVENT.city
		})]
	});
}
function Hud({ value, inWorld, canRender3D, coarsePointer }) {
	if (inWorld) return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "pointer-events-none absolute top-0 left-0 z-10 flex flex-col items-start gap-2 pt-[calc(0.75rem+env(safe-area-inset-top))] pr-3 pb-3 pl-[calc(0.75rem+env(safe-area-inset-left))] sm:pt-[calc(1.5rem+env(safe-area-inset-top))] sm:pr-6 sm:pb-6 sm:pl-[calc(1.5rem+env(safe-area-inset-left))]",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex items-center gap-2.5 rounded-full border border-white/12 bg-slate-950/55 px-3.5 py-1.5 shadow-sm backdrop-blur-md",
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h1", {
					className: "flex items-baseline gap-1.5",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
							className: "sr-only sm:hidden",
							children: [
								EVENT.brand,
								" — ",
								EVENT.city
							]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "hidden text-[0.78rem] leading-none font-semibold tracking-[0.18em] text-white/90 lowercase sm:inline",
							children: EVENT.brand
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "hidden text-[0.5rem] tracking-[0.22em] text-white/50 uppercase sm:inline",
							children: EVENT.city
						})
					]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					"aria-hidden": "true",
					className: "hidden h-3 w-px bg-white/15 sm:block"
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(CountdownStrip, { value })
			]
		}), canRender3D && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ControlsHelp, { coarsePointer })]
	});
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "pointer-events-none absolute inset-0 z-10 flex flex-col justify-end p-5 pb-8 sm:p-8 sm:pb-10",
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
			"aria-hidden": "true",
			className: "absolute inset-x-0 bottom-0 -z-10 h-56 bg-gradient-to-t from-[#050912]/85 via-[#050912]/45 to-transparent"
		}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex flex-col items-center gap-3",
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Wordmark, {}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "flex flex-col items-center gap-3 [@media(max-height:560px)]:hidden",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Countdown, { value }), canRender3D && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "text-[0.6rem] text-white/45 sm:text-[0.65rem]",
						children: coarsePointer ? "drag to look around · pinch to zoom" : "drag to look around · scroll to zoom"
					})]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
					className: "hidden [@media(max-height:560px)]:block",
					children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CountdownStrip, { value })
				})
			]
		})]
	});
}
// src/components/StaticBackdrop.tsx
/**
* Shown instead of the 3D world when the device has no WebGL. Pure CSS, so the
* countdown and the sense of occasion still come through.
*/
function StaticBackdrop() {
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "absolute inset-0 overflow-hidden bg-[#050912]",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "absolute inset-0 bg-gradient-to-b from-[#060d1c] via-[#0a1830] to-[#061018]" }),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "absolute inset-x-0 top-[58%] h-40 bg-[radial-gradient(ellipse_at_center,rgba(255,170,90,0.22),transparent_70%)]" }),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "absolute inset-x-0 bottom-0 h-[38%] bg-gradient-to-b from-[#0a1826] to-[#04090f]" }),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "absolute inset-0 opacity-70",
				style: { backgroundImage: "radial-gradient(1.5px 1.5px at 12% 18%, #fff, transparent), radial-gradient(1.5px 1.5px at 38% 9%, #cfe3ff, transparent), radial-gradient(1px 1px at 62% 22%, #fff, transparent), radial-gradient(1.5px 1.5px at 81% 12%, #ffe9c4, transparent), radial-gradient(1px 1px at 27% 31%, #fff, transparent), radial-gradient(1px 1px at 72% 36%, #dbe9ff, transparent)" }
			})
		]
	});
}
// src/components/TouchJoystick.tsx
function TouchJoystick({ onChange, feedInput = true, visible = "auto", size = 132, className = "" }) {
	const [coarsePointer, setCoarsePointer] = (0, import_react.useState)(false);
	const [active, setActive] = (0, import_react.useState)(false);
	const pad = (0, import_react.useRef)(null);
	const knob = (0, import_react.useRef)(null);
	const pointerId = (0, import_react.useRef)(null);
	(0, import_react.useEffect)(() => {
		if (typeof window === "undefined" || !window.matchMedia) return;
		const query = window.matchMedia("(pointer: coarse)");
		const sync = () => setCoarsePointer(query.matches);
		sync();
		query.addEventListener("change", sync);
		return () => query.removeEventListener("change", sync);
	}, []);
	const emit = (0, import_react.useCallback)((x, y) => {
		if (feedInput) setJoystickAxes(x, y);
		onChange?.(x, y);
	}, [feedInput, onChange]);
	const moveKnob = (0, import_react.useCallback)((x, y) => {
		const node = knob.current;
		if (!node) return;
		const travel = size / 2 - size * .19;
		node.style.transform = `translate3d(${x * travel}px, ${-y * travel}px, 0)`;
	}, [size]);
	const reset = (0, import_react.useCallback)(() => {
		pointerId.current = null;
		setActive(false);
		moveKnob(0, 0);
		if (feedInput) releaseJoystick();
		onChange?.(0, 0);
	}, [
		feedInput,
		moveKnob,
		onChange
	]);
	const track = (0, import_react.useCallback)((event) => {
		const node = pad.current;
		if (!node) return;
		const rect = node.getBoundingClientRect();
		const radius = rect.width / 2;
		const dx = (event.clientX - (rect.left + radius)) / radius;
		const dy = -(event.clientY - (rect.top + radius)) / radius;
		const length = Math.hypot(dx, dy);
		const scale = length > 1 ? 1 / length : 1;
		moveKnob(dx * scale, dy * scale);
		emit(dx * scale, dy * scale);
	}, [emit, moveKnob]);
	const onPointerDown = (event) => {
		if (pointerId.current !== null) return;
		pointerId.current = event.pointerId;
		event.currentTarget.setPointerCapture(event.pointerId);
		setActive(true);
		track(event);
	};
	const onPointerMove = (event) => {
		if (event.pointerId !== pointerId.current) return;
		track(event);
	};
	const onPointerUp = (event) => {
		if (event.pointerId !== pointerId.current) return;
		if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
		reset();
	};
	(0, import_react.useEffect)(() => () => {
		if (feedInput) releaseJoystick();
	}, [feedInput]);
	if (!(visible === "auto" ? coarsePointer : visible)) return null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		className: `pointer-events-none fixed bottom-0 left-0 z-20 p-4 pb-[calc(2.25rem+env(safe-area-inset-bottom))] pl-[calc(1rem+env(safe-area-inset-left))] ${className}`,
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			ref: pad,
			role: "application",
			"aria-label": "Movement joystick",
			onPointerDown,
			onPointerMove,
			onPointerUp,
			onPointerCancel: onPointerUp,
			style: {
				width: size,
				height: size,
				touchAction: "none"
			},
			className: `pointer-events-auto relative grid touch-none place-items-center rounded-full border border-white/15 backdrop-blur-sm transition-colors select-none ${active ? "bg-white/15" : "bg-slate-950/35"}`,
			children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "pointer-events-none absolute inset-3 rounded-full border border-white/10" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				ref: knob,
				style: {
					width: size * .38,
					height: size * .38
				},
				className: `pointer-events-none rounded-full border border-white/25 shadow-lg transition-colors ${active ? "bg-white/80" : "bg-white/45"}`
			})]
		})
	});
}
// src/components/VoiceConsent.tsx
/**
* The one time we ask about the microphone.
*
* WHY A MODAL AT ALL: the browser's own permission prompt gives no context — it
* appears, says "wants to use your microphone", and people say no. This explains
* what the mic is for before the browser asks, so the real prompt is expected.
*
* It never requests the mic itself. `onAllow` is wired to the hook's
* `enableMic`, which is the only call site of `getUserMedia` in the app, and it
* only runs from this button's click handler.
*
* The copy is deliberately plain about what happens: who can hear you, that the
* audio is peer-to-peer, that nothing is recorded, and that "Not now" still lets
* you listen.
*/
function VoiceConsent({ open, onAllow, onDecline }) {
	const allowRef = (0, import_react.useRef)(null);
	const declineRef = (0, import_react.useRef)(null);
	const restoreRef = (0, import_react.useRef)(null);
	(0, import_react.useEffect)(() => {
		if (!open) return;
		restoreRef.current = document.activeElement;
		allowRef.current?.focus();
		const onKeyDown = (event) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onDecline();
				return;
			}
			if (event.key !== "Tab") return;
			const allow = allowRef.current;
			const decline = declineRef.current;
			if (!allow || !decline) return;
			event.preventDefault();
			(document.activeElement === allow ? decline : allow).focus();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			const restore = restoreRef.current;
			if (restore instanceof HTMLElement) restore.focus();
		};
	}, [open, onDecline]);
	if (!open) return null;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
		className: "pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm",
		onClick: (event) => {
			if (event.target === event.currentTarget) onDecline();
		},
		children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			role: "dialog",
			"aria-modal": "true",
			"aria-labelledby": "voice-consent-title",
			"aria-describedby": "voice-consent-body",
			className: "w-full max-w-sm rounded-2xl border border-white/15 bg-slate-950/92 p-5 text-white shadow-2xl motion-safe:animate-rise",
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("h2", {
					id: "voice-consent-title",
					className: "text-base font-medium",
					children: "Turn on your mic to talk to people near you"
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					id: "voice-consent-body",
					className: "mt-2 space-y-2 text-xs leading-relaxed text-white/75",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "Your mic is off. Turn it on and people within about 10 metres can hear you — the closer you stand, the louder you are." }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "Voice goes straight between browsers, not through our server, and nothing is recorded. You can mute anyone, or switch your mic back off, at any time." })]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "mt-4 flex items-center gap-2",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						ref: allowRef,
						type: "button",
						onClick: onAllow,
						className: "flex min-h-10 items-center rounded-lg bg-white px-4 text-xs font-semibold text-slate-900 transition hover:bg-amber-100 pointer-coarse:min-h-12 pointer-coarse:text-sm",
						children: "Allow"
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						ref: declineRef,
						type: "button",
						onClick: onDecline,
						className: "flex min-h-10 items-center rounded-lg border border-white/20 px-4 text-xs text-white/80 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-12 pointer-coarse:text-sm",
						children: "Not now"
					})]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "mt-3 text-[0.65rem] text-white/55",
					children: "Not now is fine — you'll still hear everyone around you. The mic button is in the corner whenever you change your mind."
				})
			]
		})
	});
}
// src/hooks/useCoarsePointer.ts
/**
* Is this a thumb rather than a mouse?
*
* Used to decide what the controls panel teaches ("drag to look" vs "W A S D")
* and to keep the on-screen stick out of a desktop visitor's way. A touchscreen
* laptop matches BOTH, and we would rather show a touch hint to someone poking
* the glass than hide it, so `(pointer: coarse)` — the PRIMARY pointer — is the
* query, matching TouchJoystick.
*
* Live rather than read-once because a tablet with a keyboard case attached or
* removed flips this without reloading the page.
*/
var QUERY = "(pointer: coarse)";
function read$1() {
	if (typeof window === "undefined" || !window.matchMedia) return false;
	return window.matchMedia(QUERY).matches;
}
function useCoarsePointer() {
	const [coarse, setCoarse] = (0, import_react.useState)(read$1);
	(0, import_react.useEffect)(() => {
		if (typeof window === "undefined" || !window.matchMedia) return;
		const query = window.matchMedia(QUERY);
		const sync = () => setCoarse(query.matches);
		sync();
		query.addEventListener("change", sync);
		return () => query.removeEventListener("change", sync);
	}, []);
	return coarse;
}
// src/components/VoiceControls.tsx
var REPORT_REASONS = [
	{
		value: "harassment",
		label: "Harassment"
	},
	{
		value: "abuse",
		label: "Abuse or slurs"
	},
	{
		value: "spam",
		label: "Spam or noise"
	},
	{
		value: "other",
		label: "Something else"
	}
];
/**
* The whole voice UI: mic toggle, push-to-talk, who is talking near you, and the
* per-player mute / block / report menu.
*
* SAFETY REACHABILITY: muting is a single tap on the row itself — no menu, no
* confirmation — because the moment you want someone quiet is the moment you do
* not want to go hunting through settings. Block and report are one tap further,
* behind the row's "…" menu, with the report reasons as four plain buttons. Worst
* case from "this person is awful" to "reported and gone" is three taps.
*
* COLLAPSED ON TOUCH, and not for tidiness. Measured in Chrome at 320px: the
* open panel is ~208px wide and ~220px tall in the bottom-right corner, and the
* thumbstick is 132px wide in the bottom-left — they overlapped, and the names
* disappeared behind the pad. On a phone the roster therefore starts folded to
* its heading, which still answers "who is near me" with a count, and the panel
* lifts clear of the stick when it is opened. A mouse gets it open, as before:
* there is no stick to collide with and the screen has room.
*/
function VoiceControls({ voice }) {
	const [openMenu, setOpenMenu] = (0, import_react.useState)(null);
	const [reporting, setReporting] = (0, import_react.useState)(null);
	const [reported, setReported] = (0, import_react.useState)([]);
	const rootRef = (0, import_react.useRef)(null);
	const coarsePointer = useCoarsePointer();
	const rosterId = (0, import_react.useId)();
	const [rosterOpen, setRosterOpen] = (0, import_react.useState)(() => !coarsePointer);
	(0, import_react.useEffect)(() => {
		if (!openMenu) return;
		const onPointerDown = (event) => {
			if (!(event.target instanceof Node)) return;
			if (!rootRef.current?.contains(event.target)) {
				setOpenMenu(null);
				setReporting(null);
			}
		};
		const onKeyDown = (event) => {
			if (event.key !== "Escape") return;
			setOpenMenu(null);
			setReporting(null);
		};
		window.addEventListener("pointerdown", onPointerDown);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [openMenu]);
	if (!voice.available) return null;
	const { micEnabled, micStatus, pushToTalk, pttActive } = voice;
	const talking = micEnabled && (!pushToTalk || pttActive);
	const handleReport = (playerId, reason) => {
		voice.report(playerId, reason);
		setReported((prev) => prev.includes(playerId) ? prev : [...prev, playerId]);
		setReporting(null);
		setOpenMenu(null);
	};
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		ref: rootRef,
		className: `pointer-events-auto flex flex-col gap-2 rounded-xl border border-white/15 bg-slate-950/65 p-2 text-white shadow-lg backdrop-blur-md motion-safe:animate-rise ${rosterOpen ? "w-52 pointer-coarse:mb-44 sm:w-56" : "w-auto"}`,
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "flex items-center gap-1.5",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
					type: "button",
					"aria-pressed": micEnabled,
					"aria-label": micEnabled ? "Turn microphone off" : "Turn microphone on",
					onClick: () => {
						if (micEnabled) voice.disableMic();
						else voice.enableMic();
					},
					disabled: micStatus === "requesting",
					className: `flex min-h-9 flex-1 items-center gap-2 rounded-lg px-2.5 text-xs font-medium transition disabled:opacity-50 pointer-coarse:min-h-11 ${micEnabled ? "bg-emerald-400/90 text-slate-900 hover:bg-emerald-300" : "border border-white/15 text-white/75 hover:bg-white/10 hover:text-white"}`,
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						"aria-hidden": "true",
						className: `h-2 w-2 shrink-0 rounded-full ${talking ? "bg-slate-900" : micEnabled ? "bg-slate-900/40" : "bg-white/40"}`
					}), micStatus === "requesting" ? "Asking…" : micEnabled ? "Mic on" : "Mic off"]
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					"aria-pressed": pushToTalk,
					"aria-label": "Push to talk",
					title: "Push to talk (hold V)",
					onClick: () => {
						voice.setPushToTalk(!pushToTalk);
					},
					className: `min-h-9 rounded-lg px-2.5 text-[0.65rem] transition pointer-coarse:min-h-11 ${pushToTalk ? "bg-white/90 text-slate-900" : "border border-white/15 text-white/60 hover:bg-white/10 hover:text-white"}`,
					children: "PTT"
				})]
			}),
			pushToTalk && micEnabled && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				"aria-label": "Hold to talk",
				"aria-pressed": pttActive,
				onPointerDown: () => {
					voice.setPttActive(true);
				},
				onPointerUp: () => {
					voice.setPttActive(false);
				},
				onPointerLeave: () => {
					voice.setPttActive(false);
				},
				onPointerCancel: () => {
					voice.setPttActive(false);
				},
				className: `min-h-10 rounded-lg px-2.5 text-xs font-medium transition select-none pointer-coarse:min-h-14 ${pttActive ? "bg-emerald-400/90 text-slate-900" : "border border-white/15 text-white/75"}`,
				children: pttActive ? "Talking…" : "Hold to talk (V)"
			}),
			micStatus === "denied" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-[0.65rem] leading-relaxed text-amber-200/80",
				children: "Your browser is blocking the mic. Allow it in the address-bar padlock, then tap Mic off."
			}),
			micStatus === "unavailable" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-[0.65rem] leading-relaxed text-white/50",
				children: "No microphone found — you can still hear everyone around you."
			}),
			voice.networkWarning && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-[0.65rem] leading-relaxed text-amber-200/80",
				children: "This network is blocking peer-to-peer audio, so some voices may not come through."
			}),
			voice.nearStage && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "text-[0.65rem] leading-relaxed text-white/60",
				role: "status",
				children: "It's loud here — move away from the stage to talk."
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
				type: "button",
				onClick: () => setRosterOpen((v) => !v),
				"aria-expanded": rosterOpen,
				"aria-controls": rosterId,
				className: "flex min-h-6 items-center gap-1 rounded px-1 text-[0.6rem] tracking-wide text-white/55 uppercase transition hover:text-white pointer-coarse:min-h-9",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						"aria-hidden": "true",
						className: `text-[0.55rem] ${rosterOpen ? "rotate-90" : ""}`,
						children: "▸"
					}),
					"Near you",
					voice.speakers.length > 0 ? ` · ${voice.speakers.length}` : ""
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				id: rosterId,
				className: `max-h-40 flex-col gap-0.5 overflow-y-auto overscroll-contain pointer-coarse:max-h-32 ${rosterOpen ? "flex" : "hidden"}`,
				children: [voice.speakers.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "px-1 py-1 text-[0.65rem] text-white/55",
					children: "Nobody within earshot. Walk closer to someone to talk."
				}), voice.speakers.map((speaker) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SpeakerRow, {
					speaker,
					blocked: voice.blockedIds.includes(speaker.id),
					reported: reported.includes(speaker.id),
					menuOpen: openMenu === speaker.id,
					reportOpen: reporting === speaker.id,
					onToggleMenu: () => {
						setOpenMenu((prev) => prev === speaker.id ? null : speaker.id);
						setReporting(null);
					},
					onToggleMute: () => {
						voice.mute(speaker.id);
					},
					onBlock: () => {
						voice.block(speaker.id, true);
						setOpenMenu(null);
					},
					onOpenReport: () => {
						setReporting(speaker.id);
					},
					onReport: (reason) => {
						handleReport(speaker.id, reason);
					}
				}, speaker.id))]
			})
		]
	});
}
function SpeakerRow({ speaker, blocked, reported, menuOpen, reportOpen, onToggleMenu, onToggleMute, onBlock, onOpenReport, onReport }) {
	const live = speaker.speaking && !speaker.muted && speaker.audible;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: `rounded-lg px-1 py-0.5 hover:bg-white/5 ${speaker.audible ? "" : "opacity-60"}`,
		children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			className: "flex items-center gap-1.5",
			children: [
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					"aria-hidden": "true",
					style: live ? {
						transform: `scale(${(1 + speaker.level * .7).toFixed(3)})`,
						boxShadow: `0 0 ${4 + speaker.level * 7}px ${speaker.level * 1.5}px rgba(110,231,183,${.35 + speaker.level * .5})`
					} : void 0,
					className: `h-1.5 w-1.5 shrink-0 rounded-full ${live ? "bg-emerald-300" : "bg-white/20"}`
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
					className: "min-w-0 flex-1 truncate text-xs",
					title: speaker.name,
					children: [speaker.name, live && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
						className: "sr-only",
						children: " is speaking"
					})]
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					className: "shrink-0 text-[0.6rem] text-white/50 tabular-nums",
					title: speaker.audible ? void 0 : "Out of earshot — walk closer",
					children: speaker.audible ? `${Math.round(speaker.distance)} m` : "far"
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					"aria-pressed": speaker.muted,
					"aria-label": speaker.muted ? `Unmute ${speaker.name}` : `Mute ${speaker.name}`,
					onClick: onToggleMute,
					className: `flex min-h-6 shrink-0 items-center rounded px-1.5 text-[0.6rem] transition pointer-coarse:min-h-9 pointer-coarse:px-2 ${speaker.muted ? "bg-white/20 text-white" : "text-white/45 hover:bg-white/10 hover:text-white"}`,
					children: speaker.muted ? "Muted" : "Mute"
				}),
				/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					"aria-haspopup": "menu",
					"aria-expanded": menuOpen,
					"aria-label": `More options for ${speaker.name}`,
					onClick: onToggleMenu,
					className: "flex min-h-6 min-w-5 shrink-0 items-center justify-center rounded text-[0.8rem] leading-none text-white/45 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-9 pointer-coarse:min-w-9",
					children: "⋯"
				})
			]
		}), menuOpen && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
			role: "menu",
			className: "mt-1 mb-1 ml-3 flex flex-col gap-0.5 border-l border-white/10 pl-2",
			children: [!reportOpen && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				role: "menuitem",
				onClick: onBlock,
				disabled: blocked,
				className: "flex min-h-7 items-center rounded px-1.5 text-left text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white disabled:opacity-40 pointer-coarse:min-h-10",
				children: blocked ? "Blocked" : "Block — hide and silence them"
			}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				role: "menuitem",
				onClick: onOpenReport,
				disabled: reported,
				className: "flex min-h-7 items-center rounded px-1.5 text-left text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white disabled:opacity-40 pointer-coarse:min-h-10",
				children: reported ? "Reported" : "Report to moderators"
			})] }), reportOpen && REPORT_REASONS.map((reason) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
				type: "button",
				role: "menuitem",
				onClick: () => {
					onReport(reason.value);
				},
				className: "flex min-h-7 items-center rounded px-1.5 text-left text-[0.65rem] text-white/70 transition hover:bg-white/10 hover:text-white pointer-coarse:min-h-10",
				children: reason.label
			}, reason.value))]
		})]
	});
}
// src/net/serverClock.ts
/**
* One clock for the whole world, agreed with the room server.
*
* ---------------------------------------------------------------------------
* WHY THIS EXISTS
* ---------------------------------------------------------------------------
* Pappanji burns at midnight. That is the one moment this entire thing was
* built for, and until this file existed every phone decided when midnight was
* from its own `Date.now()`. Two people standing next to each other on the
* promenade would see the effigy go up seconds apart, and anyone whose phone
* clock was wrong — a stale manual timezone, a drifted cheap handset, a device
* that has not had a network in a week — would see it at the wrong time
* entirely, alone.
*
* So the countdown reads `serverNow()` instead. Every client agrees with the
* server, and therefore with each other, and midnight is one moment shared by
* everyone in the world.
*
* ---------------------------------------------------------------------------
* HOW (a miniature NTP)
* ---------------------------------------------------------------------------
* For each probe:
*
*     t0 = Date.now()            client sends 'p'
*     tS = server's clock        server answers 'q' the instant it reads t0
*     t3 = Date.now()            client receives 'q'
*
*     rtt    = t3 - t0
*     offset = tS - (t0 + t3) / 2
*
* The offset is only exact if the two legs of the round trip took the same
* time. They never quite do, and the error in the offset is bounded by half the
* difference between them — so at worst `rtt / 2`. That bound is the whole
* strategy:
*
*  1. Keep a window of recent samples.
*  2. Trust the one with the LOWEST round trip. A fast round trip is one that
*     queued nowhere, and a trip that queued nowhere is close to symmetric.
*     This is why a window beats an average: averaging folds every delayed
*     sample into the answer, while the minimum discards them.
*  3. Slew towards it rather than jumping, so a countdown never stutters.
*
* `accuracyMs` reports half the best round trip in the window — the provable
* bound, not a guess. On a LAN that is sub-millisecond; over Indian mobile data
* expect 15-40 ms, which is two orders of magnitude finer than anyone can
* perceive in a crowd counting down out loud.
*
* ---------------------------------------------------------------------------
* RULES FOR CALLERS
* ---------------------------------------------------------------------------
* - Anything that decides WHEN something happens in the shared world reads
*   `serverNow()`. The countdown, the midnight sequence, the finale.
* - Anything that measures a DURATION locally — animation, interpolation,
*   timeouts, the jitter maths next door in interpolation.ts — keeps using
*   `Date.now()` or `performance.now()`. A clock that can be corrected
*   underneath you is the wrong tool for measuring an interval, and a 40 ms
*   correction applied mid-frame would show up as a visible hitch.
* - `serverNow()` is safe before any sync and when there is no server at all:
*   it falls back to the device clock, which is exactly the behaviour the world
*   had before. Check `synced` only when you want to say something about it.
*/
/** Samples kept. At one probe per 15 s this is a four-minute window: long
*  enough to hold a genuinely quiet moment of the network, short enough that a
*  sample from before a tunnel change has aged out. */
var WINDOW = 16;
/** A round trip longer than this is not a measurement, it is a stall — the tab
*  was backgrounded mid-probe, or the radio was re-establishing. Including it
*  would be harmless (the minimum ignores it) but discarding it keeps the
*  window full of usable samples. */
var MAX_USABLE_RTT_MS = 4e3;
/**
* A correction bigger than this is not drift, it is a different clock: the
* device stepped its time, or we have just synced for the first time against a
* phone that was minutes out. Jump straight to the truth instead of slewing —
* easing a four-minute error in 20 ms steps would take the whole evening.
*/
var JUMP_THRESHOLD_MS = 250;
/** Fraction of the remaining error taken per probe once synced. Halving the gap
*  each time converges in two or three probes while still filtering the
*  sample-to-sample noise that survives the minimum-RTT pick. */
var SLEW = .5;
/**
* The estimator. A class rather than module state so it can be driven directly
* by a test with a fabricated network and a fabricated device clock — which is
* the only honest way to show that a phone with a wrong clock ends up right.
*/
var ServerClock = class {
	samples = [];
	offset = 0;
	syncedFlag = false;
	best = 1e400;
	readLocalTime;
	/** @param readLocalTime the device clock. Injectable so a test can lie. */
	constructor(readLocalTime = Date.now) {
		this.readLocalTime = readLocalTime;
	}
	/**
	* Folds in one completed round trip.
	*
	* @param sentAt       local time the probe was sent (t0)
	* @param serverTime   the server's clock as it answered (tS)
	* @param receivedAt   local time the answer arrived (t3)
	* @returns whether the sample was usable
	*/
	addSample(sentAt, serverTime, receivedAt) {
		const rtt = receivedAt - sentAt;
		if (!Number.isFinite(rtt) || rtt < 0 || rtt > MAX_USABLE_RTT_MS) return false;
		if (!Number.isFinite(serverTime) || serverTime <= 0) return false;
		const offset = serverTime - (sentAt + receivedAt) / 2;
		if (!Number.isFinite(offset)) return false;
		this.samples.push({
			rtt,
			offset,
			at: receivedAt
		});
		if (this.samples.length > WINDOW) this.samples.shift();
		let bestSample = this.samples[0];
		for (const sample of this.samples) if (sample.rtt <= bestSample.rtt) bestSample = sample;
		this.best = bestSample.rtt;
		if (!this.syncedFlag) {
			this.offset = bestSample.offset;
			this.syncedFlag = true;
			return true;
		}
		const delta = bestSample.offset - this.offset;
		this.offset += Math.abs(delta) > JUMP_THRESHOLD_MS ? delta : delta * SLEW;
		return true;
	}
	/** Drops the window and the agreement. Called when the socket drops: the path
	*  behind those samples is gone, and a route that changed is exactly the case
	*  where a stale minimum is worse than no sample at all. The offset itself is
	*  KEPT — a known-good estimate from thirty seconds ago still beats the raw
	*  device clock while the first probe of the new connection is in flight. */
	invalidate() {
		this.samples.length = 0;
		this.best = 1e400;
	}
	/** The server's clock, as best we know it. Falls back to the device clock
	*  before the first sync, so this is always safe to call. */
	now() {
		return this.readLocalTime() + this.offset;
	}
	get offsetMs() {
		return this.offset;
	}
	get synced() {
		return this.syncedFlag;
	}
	read() {
		return {
			offsetMs: this.offset,
			accuracyMs: this.samples.length === 0 ? 1e400 : this.best / 2,
			bestRttMs: this.best,
			synced: this.syncedFlag,
			sampleCount: this.samples.length
		};
	}
};
/**
* The world's clock.
*
* A module singleton on purpose. The countdown is rendered outside the Canvas,
* the midnight sequence inside it, and the audio cues somewhere else again;
* threading an offset through all three as props would mean every one of those
* components re-rendering each time the estimate was nudged by a millisecond.
* The clock is a property of the device's relationship with the server, not of
* any component, and there is exactly one of each.
*/
var serverClock = new ServerClock();
/**
* Server time in milliseconds since the epoch. Use this, not `Date.now()`, for
* anything the whole world must agree on.
*/
function serverNow() {
	return serverClock.now();
}
// src/net/serverUrl.ts
/**
* Where the room server lives.
*
* Its own file because two unrelated things need to agree on the answer: the
* WebSocket in useRoom.ts, and the HTTP clock prime in timeSync.ts. Before this
* was split out, the resolver was private to useRoom and the clock could only
* be synced by a player who had already entered the world.
*/
var DEFAULT_URL = "ws://localhost:8787";
/**
* Turns whatever is in `VITE_ROOM_SERVER` into a WebSocket URL.
*
* Accepts `ws(s)://host`, `http(s)://host` and a bare `host:port`, because
* whoever sets the variable at deploy time should not have to remember which,
* and getting it wrong at five to midnight is not a recoverable mistake.
*/
function resolveServerUrl(explicit) {
	const raw = explicit !== void 0 && explicit.length > 0 ? explicit : DEFAULT_URL;
	if (raw.startsWith("ws://") || raw.startsWith("wss://")) return raw;
	if (raw.startsWith("https://")) return `wss://${raw.slice(8)}`;
	if (raw.startsWith("http://")) return `ws://${raw.slice(7)}`;
	return `${typeof window !== "undefined" && window.location.protocol === "https:" ? "wss" : "ws"}://${raw}`;
}
/**
* The same server over HTTP, for the `/time` endpoint.
*
* Derived from the WebSocket URL rather than configured separately so the two
* cannot drift: one variable to set at deploy time, and a wss:// room server is
* always an https:// origin.
*/
function resolveHttpUrl(explicit) {
	const ws = resolveServerUrl(explicit);
	if (ws.startsWith("wss://")) return `https://${ws.slice(6)}`;
	if (ws.startsWith("ws://")) return `http://${ws.slice(5)}`;
	return ws;
}
// src/net/timeSync.ts
/**
* Gets the clock right BEFORE anyone enters the world.
*
* ---------------------------------------------------------------------------
* THE GAP THIS CLOSES
* ---------------------------------------------------------------------------
* The WebSocket clock probe in useRoom.ts only starts once a player has chosen
* a name and entered — but the countdown is on screen from the moment the page
* loads, and so is the approach to midnight. A visitor who opens the page at
* 23:59:50 on a phone whose clock is three seconds fast would watch the last
* ten seconds, and quite possibly the burn itself, on the wrong clock, because
* `serverNow()` falls back to the device clock until the first sample lands.
*
* So the countdown primes the clock over plain HTTP on mount. Three small
* requests, a few hundred bytes in total, and the clock is right before the
* first digit is drawn.
*
* It is also the fallback that matters most on a festival network. Captive
* portals and corporate proxies block WebSocket upgrades fairly often; where
* that happens the world runs single-player — but it still runs on the shared
* clock, and Pappanji still burns at the same moment as everyone else's.
*
* ---------------------------------------------------------------------------
* WHY HTTP IS GOOD ENOUGH HERE
* ---------------------------------------------------------------------------
* The arithmetic is identical to the socket probe (see serverClock.ts): stamp
* the request, read the server's clock from the reply, halve the round trip.
* HTTP adds connection setup to the FIRST request, which makes that sample a
* poor one — which is exactly why three are sent and the estimator keeps only
* the least-delayed. The socket probes take over once a player enters and will
* normally better it, since they ride a connection that is already warm.
*/
/**
* The first request is thrown away without being measured.
*
* It pays for the TCP, TLS and HTTP connection setup, which has nothing to do
* with how far apart the two clocks are, and it is the one sample guaranteed to
* be the worst. Measured against a live server on the same machine — where the
* true offset is exactly zero — feeding it in left a 15.6 ms residual error
* after three probes; discarding it leaves a fraction of a millisecond.
*
* It costs one request on page load and nothing afterwards.
*/
var WARMUP_PROBES = 1;
/** A clock probe that takes longer than this is not going to produce a usable
*  sample, and on the night we would rather have the device clock than a page
*  waiting on a dead server. */
var PROBE_TIMEOUT_MS = 2500;
/** Set once a prime has been attempted, so a remount does not re-fetch. The
*  countdown mounts once per page load, but React StrictMode mounts every
*  effect twice in development and this must not become six requests. */
var primed = false;
/**
* Agrees the clock with the server over HTTP. Idempotent, never throws, and
* safe to call when there is no server at all.
*
* @param explicitUrl overrides VITE_ROOM_SERVER; for tests.
* @returns whether at least one usable sample was folded in.
*/
async function primeServerClock(explicitUrl) {
	if (primed && explicitUrl === void 0) return serverClock.synced;
	primed = true;
	if (typeof fetch !== "function") return false;
	const base = resolveHttpUrl(explicitUrl);
	let usable = 0;
	for (let probe = 0; probe < 5; probe++) {
		const controller = typeof AbortController === "function" ? new AbortController() : null;
		const timer = controller === null ? null : setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
		try {
			const sentAt = Date.now();
			const response = await fetch(`${base}/time?c=${sentAt}`, {
				cache: "no-store",
				signal: controller?.signal
			});
			const receivedAt = Date.now();
			if (!response.ok) continue;
			const body = await response.json();
			if (body === null || typeof body !== "object") continue;
			const serverTime = body.n;
			if (typeof serverTime !== "number") continue;
			if (probe < WARMUP_PROBES) continue;
			if (serverClock.addSample(sentAt, serverTime, receivedAt)) usable++;
		} catch {} finally {
			if (timer !== null) clearTimeout(timer);
		}
	}
	return usable > 0;
}
// src/hooks/useCountdown.ts
function read(target) {
	const diff = target.getTime() - serverNow();
	if (diff <= 0) return {
		days: 0,
		hours: 0,
		minutes: 0,
		seconds: 0,
		remaining: 0,
		elapsed: -diff,
		arrived: true
	};
	const totalSeconds = Math.floor(diff / 1e3);
	return {
		days: Math.floor(totalSeconds / 86400),
		hours: Math.floor(totalSeconds / 3600) % 24,
		minutes: Math.floor(totalSeconds / 60) % 60,
		seconds: totalSeconds % 60,
		remaining: diff,
		elapsed: 0,
		arrived: false
	};
}
/** Ticks once a second, re-aligning to the wall clock so it never drifts. */
function useCountdown(target) {
	const [value, setValue] = (0, import_react.useState)(() => read(target));
	(0, import_react.useEffect)(() => {
		primeServerClock().then((synced) => {
			if (synced) setValue(read(target));
		});
	}, [target]);
	(0, import_react.useEffect)(() => {
		let frame = 0;
		const tick = () => {
			setValue(read(target));
			frame = window.setTimeout(tick, 1e3 - serverNow() % 1e3);
		};
		frame = window.setTimeout(tick, 1e3 - serverNow() % 1e3);
		return () => window.clearTimeout(frame);
	}, [target]);
	return value;
}
// src/hooks/useDaylight.ts
/**
* `?hour=21` freezes the world at that Kochi hour. Handy for checking the night
* scene in the middle of the afternoon; ordinary visitors never pass it.
*/
function frozenHour() {
	if (typeof window === "undefined") return null;
	const raw = new URLSearchParams(window.location.search).get("hour");
	if (raw == null) return null;
	const value = Number(raw);
	return Number.isFinite(value) ? Math.min(Math.max(value, 0), 24) : null;
}
/**
* Re-reads the clock every minute. Sky colours shift slowly enough that a
* minute is imperceptible, and it keeps the scene off the render loop.
*/
function useDaylight(intervalMs = 6e4) {
	const [override] = (0, import_react.useState)(frozenHour);
	const [daylight, setDaylight] = (0, import_react.useState)(() => override == null ? computeDaylight(/* @__PURE__ */ new Date()) : computeDaylightForHour(override));
	(0, import_react.useEffect)(() => {
		if (override != null) return;
		const id = window.setInterval(() => setDaylight(computeDaylight(/* @__PURE__ */ new Date())), intervalMs);
		return () => window.clearInterval(id);
	}, [intervalMs, override]);
	return daylight;
}
/**
* The ceiling for a player the server has put on a SLOW TIER.
*
* The server relays distant players at 3.3 Hz or 1.25 Hz rather than 10 — see
* the tier comment in server/protocol.mjs; without it a packed room costs
* 9.6 KB/s per phone. A track arriving every 800 ms needs a buffer longer than
* 800 ms or there is nothing to interpolate towards and the avatar hops once a
* second.
*
* Paying that in lag is free, because the server only slows down players who
* are far away: at 45 m or more a second of lag is a few pixels of error on
* something a few pixels tall. The buffer is sized PER TRACK precisely so that
* the person standing next to you does not pay for it.
*/
var MAX_FAR_RENDER_DELAY_MS = 1400;
/** The server's broadcast period. Gaps are measured against this. */
var TICK_PERIOD_MS = 100;
/**
* How much of a track's worst recent gap to hold as buffer, as a multiple.
*
* The window's maximum is a sample of a distribution, not its bound, so the
* next gap can always be a little worse than any seen so far. 1.4 covers that
* without inventing lag: on a clean link it puts the buffer at 140 ms, and on
* the slowest tier at 1.1 s against an 800 ms packet interval.
*/
var INTERVAL_HEADROOM = 1.4;
/**
* How many recent arrival gaps a track's interval is the MAXIMUM of.
*
* Not an average, and not a decaying peak — the exact maximum over a window.
* This took three attempts to get right, so the reasoning is worth keeping:
*
*  - An AVERAGE is simply the wrong quantity. Just before the next packet
*    lands, the drawn moment has drifted a whole gap behind the newest sample,
*    so the buffer has to cover the WORST gap, not the typical one.
*  - A DECAYING PEAK covers the worst gap once and then quietly decays below it
*    again, so a worst gap that RECURS — which is what jitter is — hitches every
*    time it comes back. Measured: 7.9 cm jumps on a link with 80 ms of jitter,
*    about three frames' worth of motion in one frame.
*  - A MAXIMUM over a window covers a recurring worst case for as long as it
*    keeps recurring, and forgets it within a window once it stops.
*
* Twenty-four gaps is 2.4 s at the full tick rate. Twelve was not enough, and
* the way it failed is instructive: the window's maximum was an UNDERESTIMATE
* of the link's worst gap, because over only 1.2 s a link whose gaps run to
* 180 ms had often shown nothing worse than 140. The buffer was then sized for
* 140, and starved the moment a 180 turned up — once every six seconds or so,
* as a 7 cm jump.
*
* The cost of the longer window is that a player PROMOTED from a slow tier —
* someone walking towards you — keeps their long buffer until the slow gaps age
* out, which is a couple of seconds. They are drawn further in the past than
* they need to be for that time, which is the cheap direction to be wrong in.
*/
var GAP_WINDOW = 24;
/** Longest frame interval the buffer slew will credit. A backgrounded tab comes
*  back with minutes on the clock, and spending all of it in one step is
*  exactly the discontinuity the slew exists to prevent. */
var MAX_SLEW_ELAPSED_MS = 100;
/**
* How far the measured latency may sit above the lowest seen before the
* timeline is pulled towards it, and how hard.
*
* This fires only on a sustained drift between the two machines' clock RATES —
* a phone crystal against a server crystal is tens of parts per million — so it
* is a slow correction for a slow problem. The threshold keeps ordinary jitter,
* which is transient, from dragging the timeline late.
*/
var BASELINE_PULL_THRESHOLD_MS = 250;
var BASELINE_PULL = .02;
/** How much of a newly discovered lower latency to take per packet. The
*  correction applies to the whole timeline, so taking it gradually keeps it
*  from landing as one frame of movement. */
var OFFSET_FALL = .2;
/**
* THE BUFFER LENGTH IS SLEWED, and this is the last piece of the puzzle.
*
* `renderTime = now - delay`. So ANY change in `delay` moves renderTime by more
* or less than real time, and the avatar sprints or stalls for exactly one
* frame. This was the final artefact in this file, and it survived three wrong
* diagnoses: the stamps were already perfectly even and the buffer already
* covered every gap, and still a 4 cm step appeared about once every few
* seconds — because the gap window's maximum had changed and the buffer had
* resized itself underneath the renderer, by 13 ms, in one frame.
*
* So the delay moves at a limited rate, as a fraction of real time:
*
*   GROW  (renderTime advances more slowly — the avatar briefly slows down)
*         Allowed to be fairly quick. A buffer that has not grown enough yet
*         STARVES, and starving is a full stop followed by a catch-up sprint,
*         which is far more visible than moving at half speed for a moment.
*   SHRINK (renderTime advances faster — the avatar briefly speeds up)
*         Kept slow. There is never any urgency about shrinking a buffer: being
*         over-buffered costs only a little lag that nobody can see.
*
* At these rates the drawn speed stays within -50%/+10% of true for the short
* periods when the buffer is moving, which on a 2.3 cm frame is a few
* millimetres.
*/
var DELAY_GROW = .5;
var DELAY_SHRINK = .1;
/**
* Above this, a track is treated as deliberately slowed by the server rather
* than merely jittery, and gets a buffer sized to its own interval.
*
* Below it, the link-wide jitter estimate governs instead — which keeps a
* jittery 10 Hz player inside MAX_RENDER_DELAY_MS, rather than letting a couple
* of late packets promote them into a distant player's much longer buffer.
*/
var SLOW_TRACK_THRESHOLD_MS = 180;
/**
* Decay for the jitter estimate, which is a PEAK HOLD like the per-track
* interval and for exactly the same reason: a buffer that is too large costs
* only invisible lag, while one that is too small costs a visible hitch every
* time it is wrong. So it rises to any deviation at once and falls slowly —
* slowly, because every change in the delay is itself a small discontinuity in
* what is drawn, and a buffer that breathes is worse than one that is a little
* too generous.
*/
var JITTER_DECAY = .05;
/**
* Only gaps this short count towards the LINK's jitter.
*
* Anything longer is the server deliberately pacing a distant player down to a
* slower tier, not the network being late, and the two must not be confused.
* Measured with this set to 400 ms, a mid-tier player's perfectly regular
* 300 ms spacing read as 200 ms of "jitter" and inflated their buffer from the
* 390 ms they needed to 867 ms — half a second of lag invented out of a packet
* rate working exactly as designed.
*
* 220 ms admits a 10 Hz track with a realistic 80 ms of real jitter and
* excludes the 300 ms tier below it.
*/
var MAX_JITTER_GAP_MS = 220;
/** A gap longer than this is not a rate at all, it is an absence: the player
*  walked out of the 80 m interest radius, or their phone went to sleep. */
var MAX_TRACKED_GAP_MS = 2500;
/** 1.2 s of history at 10 Hz — more than the delay needs, so a burst of late
*  frames still has something to interpolate between. */
var SAMPLE_CAPACITY = 12;
/** No sample in this long means the player walked out of our 80 m interest
*  radius, backgrounded their tab, or died quietly. Either way, stop drawing
*  them rather than leaving a statue behind. */
var STALE_MS = 3e3;
var SNAP_DISTANCE_SQ = 225;
function emptySamples() {
	const samples = [];
	for (let i = 0; i < SAMPLE_CAPACITY; i++) samples.push({
		t: 0,
		x: 0,
		z: 0,
		yaw: 0,
		state: STATE.IDLE
	});
	return samples;
}
/** Holds a wanted buffer length inside the floor and the given ceiling. */
function clampDelay(wanted, ceiling) {
	if (wanted < 110) return 110;
	if (wanted > ceiling) return ceiling;
	return wanted;
}
/** Shortest-way-around interpolation, so someone turning past north does not
*  spin 359 degrees the other way. */
function lerpAngle(from, to, alpha) {
	const twoPi = Math.PI * 2;
	let delta = (to - from) % twoPi;
	if (delta > Math.PI) delta -= twoPi;
	if (delta < -Math.PI) delta += twoPi;
	return from + delta * alpha;
}
/**
* Holds one ring buffer per remote player and answers "where was everyone
* 100 ms ago". Owned by useRoom; the renderer only calls `sample()`.
*/
var RemoteTracks = class {
	tracks = /* @__PURE__ */ new Map();
	/**
	* Peak deviation of arrival gaps from the server's 100 ms tick.
	*
	* DIAGNOSTIC ONLY — it does not size any buffer. The per-track interval does
	* that, because the quantity a buffer has to cover is the longest gap, and
	* the interval is a peak hold of precisely that. This is kept because "how
	* uneven is the link right now" is a useful thing to be able to read off a
	* status line on the night.
	*
	* Measured from ARRIVALS, not from the server's timestamps: the server ticks
	* evenly, so every bit of unevenness here is the network.
	*/
	jitterMs = 0;
	/** Local time of the previous `sample()` call, for rate-limiting buffer
	*  changes. Zero before the first frame. */
	lastNow = 0;
	get size() {
		return this.tracks.size;
	}
	/**
	* The buffer for a full-rate track: one tick plus headroom for the jitter
	* actually being measured on this link.
	*
	* Adaptive, because a fixed buffer is wrong in both directions. On good wifi
	* a fixed 250 ms makes everyone needlessly laggy; on festival mobile data a
	* fixed 100 ms runs dry on every late packet and the avatar hitches.
	*/
	get renderDelayMs() {
		return clampDelay(TICK_PERIOD_MS * INTERVAL_HEADROOM, 260);
	}
	/**
	* The buffer for ONE track, which is what actually gets used.
	*
	* A track the server has slowed down to 1.25 Hz needs more than 800 ms of
	* buffer or there is no newer sample to interpolate towards and the avatar
	* hops. A track at the full rate must not pay for that. So the delay is the
	* larger of the link's own requirement and this track's arrival interval plus
	* headroom — which, for the near players who matter, is just the link's.
	*/
	delayFor(track) {
		const ceiling = track.intervalMs <= SLOW_TRACK_THRESHOLD_MS ? 260 : MAX_FAR_RENDER_DELAY_MS;
		return clampDelay(track.intervalMs * INTERVAL_HEADROOM, ceiling);
	}
	/** This track's buffer as actually in use, for diagnostics and for tests. */
	trackDelayMs(id) {
		const track = this.tracks.get(id);
		if (track === void 0) return this.renderDelayMs;
		return track.currentDelayMs === 0 ? this.delayFor(track) : track.currentDelayMs;
	}
	/** This track's smoothed arrival interval, in milliseconds. */
	trackIntervalMs(id) {
		return this.tracks.get(id)?.intervalMs ?? 0;
	}
	/** Current jitter estimate in milliseconds. Exposed for diagnostics and for
	*  the tests that prove the delay actually tracks the link. */
	get jitterEstimateMs() {
		return this.jitterMs;
	}
	/** Called on welcome/join, and defensively on the first snapshot row for an
	*  unknown id (a snapshot can overtake its join frame on reconnect). */
	upsert(id, name, appearance) {
		const existing = this.tracks.get(id);
		if (existing !== void 0) {
			existing.name = name;
			existing.appearance = appearance;
			return;
		}
		this.tracks.set(id, {
			id,
			name,
			appearance,
			samples: emptySamples(),
			head: -1,
			count: 0,
			lastSampleAt: 0,
			intervalMs: TICK_PERIOD_MS,
			currentDelayMs: 0,
			gaps: new Array(GAP_WINDOW).fill(TICK_PERIOD_MS),
			gapHead: 0,
			gapCount: 0,
			lastArrivalAt: 0,
			offsetMs: 0,
			offsetKnown: false,
			baseline: 0
		});
	}
	remove(id) {
		this.tracks.delete(id);
	}
	clear() {
		this.tracks.clear();
		this.jitterMs = 0;
	}
	has(id) {
		return this.tracks.has(id);
	}
	/**
	* Records where a player was, as of a frame that arrived at local time `t`
	* and that the server stamped `serverTime`.
	*
	* ------------------------------------------------------------------------
	* DE-JITTER: why `serverTime` is needed, and why only its DIFFERENCES are
	* ------------------------------------------------------------------------
	* The obvious thing is to timestamp each sample with the moment it arrived.
	* It is also subtly wrong, and the error is visible. The server ticks evenly,
	* so a player really does move the same distance between consecutive frames —
	* but those frames ARRIVE unevenly. Interpolating against arrival times
	* therefore reads an even distance as having been covered in an uneven time,
	* and the avatar sprints whenever a packet turns up early and dawdles when
	* one is late. Measured on a link with 80 ms of jitter: single-frame jumps of
	* 9 cm against a true 2.3 cm, eight times in eight seconds. No amount of
	* buffering fixes that, because the buffer is not what is wrong.
	*
	* So each sample is placed on a `baseline` timeline that advances by the
	* SERVER's exact tick deltas, and is re-anchored to the earliest arrival it
	* sees. Spacing then comes from the server, which is even, while the anchor
	* comes from arrivals, which is what the renderer's own clock agrees with.
	*
	* Only DIFFERENCES of `serverTime` are ever used — never its absolute value.
	* That matters: it means this works with no clock synchronisation at all, on
	* a phone whose clock is an hour out, and it cannot be broken by the server
	* clock being corrected underneath us. (serverClock.ts answers a different
	* question — when midnight is — and this file deliberately does not depend on
	* its answer.)
	*
	* Out-of-order and duplicate arrivals are dropped: an older sample
	* overwriting a newer one shows up as a visible stutter.
	*/
	push(id, t, serverTime, x, z, yaw, state) {
		const track = this.tracks.get(id);
		if (track === void 0) return;
		let stamp;
		if (Number.isFinite(serverTime) && serverTime > 0) {
			const observed = t - serverTime;
			if (!track.offsetKnown) {
				track.offsetMs = observed;
				track.offsetKnown = true;
			} else if (observed < track.offsetMs) track.offsetMs += (observed - track.offsetMs) * OFFSET_FALL;
			else if (observed - track.offsetMs > BASELINE_PULL_THRESHOLD_MS) track.offsetMs += (observed - track.offsetMs) * BASELINE_PULL;
			stamp = serverTime + track.offsetMs;
		} else stamp = track.count === 0 ? t : Math.max(t, track.baseline);
		if (track.count > 0) {
			const newest = track.samples[track.head];
			if (stamp < newest.t) return;
			const gap = t - track.lastArrivalAt;
			if (gap > 0 && gap < MAX_TRACKED_GAP_MS) {
				track.gaps[track.gapHead] = gap;
				track.gapHead = (track.gapHead + 1) % GAP_WINDOW;
				if (track.gapCount < GAP_WINDOW) track.gapCount++;
				let widest = TICK_PERIOD_MS;
				for (let i = 0; i < track.gapCount; i++) if (track.gaps[i] > widest) widest = track.gaps[i];
				track.intervalMs = widest;
				if (gap < MAX_JITTER_GAP_MS) {
					const deviation = Math.abs(gap - TICK_PERIOD_MS);
					this.jitterMs = deviation > this.jitterMs ? deviation : this.jitterMs + (deviation - this.jitterMs) * JITTER_DECAY;
				}
			}
		}
		track.head = (track.head + 1) % SAMPLE_CAPACITY;
		const slot = track.samples[track.head];
		slot.t = stamp;
		slot.x = x;
		slot.z = z;
		slot.yaw = yaw;
		slot.state = state;
		if (track.count < SAMPLE_CAPACITY) track.count++;
		track.baseline = stamp;
		track.lastArrivalAt = t;
		track.lastSampleAt = t;
	}
	/** Index into the ring, `age` steps back from the newest sample. */
	at(track, age) {
		const index = (track.head - age + 24) % SAMPLE_CAPACITY;
		return track.samples[index];
	}
	/**
	* Fills `out` with every player worth drawing and returns how many were
	* written. `out` is reused across frames; entries past the returned count are
	* stale leftovers and must be ignored, not cleared (clearing them would mean
	* touching memory for nothing every frame).
	*
	* @param now local Date.now() — passed in so the caller can keep one clock.
	*/
	sample(now, out) {
		const elapsed = this.lastNow === 0 ? 0 : Math.min(MAX_SLEW_ELAPSED_MS, Math.max(0, now - this.lastNow));
		this.lastNow = now;
		let written = 0;
		for (const track of this.tracks.values()) {
			if (track.count === 0) continue;
			if (now - track.lastSampleAt > STALE_MS) continue;
			const wanted = this.delayFor(track);
			if (track.currentDelayMs === 0) track.currentDelayMs = wanted;
			else {
				const difference = wanted - track.currentDelayMs;
				const step = elapsed * (difference > 0 ? DELAY_GROW : DELAY_SHRINK);
				track.currentDelayMs += Math.abs(difference) <= step ? difference : Math.sign(difference) * step;
			}
			const renderTime = now - track.currentDelayMs;
			const newest = this.at(track, 0);
			let x = newest.x;
			let z = newest.z;
			let yaw = newest.yaw;
			let state = newest.state;
			if (renderTime < newest.t) {
				let age = 1;
				while (age < track.count && this.at(track, age).t > renderTime) age++;
				if (age < track.count) {
					const older = this.at(track, age);
					const newer = this.at(track, age - 1);
					const span = newer.t - older.t;
					const dx = newer.x - older.x;
					const dz = newer.z - older.z;
					if (dx * dx + dz * dz > SNAP_DISTANCE_SQ) {
						x = newer.x;
						z = newer.z;
						yaw = newer.yaw;
						state = newer.state;
					} else if (span <= 0) {
						x = newer.x;
						z = newer.z;
						yaw = newer.yaw;
						state = newer.state;
					} else {
						const alpha = Math.min(1, Math.max(0, (renderTime - older.t) / span));
						x = older.x + dx * alpha;
						z = older.z + dz * alpha;
						yaw = lerpAngle(older.yaw, newer.yaw, alpha);
						state = alpha < .5 ? older.state : newer.state;
					}
				} else {
					const oldest = this.at(track, track.count - 1);
					x = oldest.x;
					z = oldest.z;
					yaw = oldest.yaw;
					state = oldest.state;
				}
			}
			const view = out[written];
			if (view === void 0) out.push({
				id: track.id,
				name: track.name,
				appearance: track.appearance,
				x,
				z,
				yaw,
				state
			});
			else {
				view.id = track.id;
				view.name = track.name;
				view.appearance = track.appearance;
				view.x = x;
				view.z = z;
				view.yaw = yaw;
				view.state = state;
			}
			written++;
		}
		return written;
	}
};
// src/net/useRoom.ts
/**
* Connects the local player to a room server and exposes everyone else.
*
* Shape of the deal with the rest of the app:
* - `publish()` may be called every frame; it only writes to a ref. A 10 Hz
*   timer is what actually touches the socket, so frame rate and network rate
*   are completely decoupled (a 120 Hz phone must not send 120 packets/s).
* - The timer sends even when nobody moved. The server uses that steady beat to
*   tell a quiet player from a dead socket, and the client's interpolation
*   wants evenly spaced samples.
* - `sample()` is pull-based and allocation-free, so the renderer can call it
*   inside useFrame without causing React renders.
* - Nothing here is required for the world to run. With no server configured,
*   an unreachable host, a blocked WebSocket or a hostile proxy, the hook just
*   reports `offline` and `sample()` returns 0. Single player keeps working;
*   that is the whole point of keeping this out of the render path.
*/
var SEND_INTERVAL_MS = 100;
/** Reconnect backoff. Starts fast (a dropped wifi handover should recover in
*  under a second) and tops out well short of a minute. */
var BACKOFF_BASE_MS = 600;
var BACKOFF_FACTOR = 1.7;
var BACKOFF_MAX_MS = 2e4;
/** The server keepalives at least every 1.5 s, so silence this long means the
*  socket is wedged even though the browser still thinks it is open — common on
*  mobile when the radio changes. Force a reconnect rather than waiting. */
var SILENCE_TIMEOUT_MS = 1e4;
/**
* Where the resume key is parked so it survives a page reload.
*
* sessionStorage, not localStorage: a key is only good for RESUME_GRACE_MS and
* belongs to one tab's session. Leaving it in localStorage would mean two tabs
* fighting over one identity, and the loser being thrown off the server by the
* winner's takeover — repeatedly.
*/
var RESUME_STORAGE_KEY = "canary.room.resume";
/** Reads the parked key, discarding one that is certainly past its grace
*  window. A stale key is not harmful (the server just refuses it) but asking
*  costs a round trip in the handshake, which is the one place latency shows. */
function readStoredResume() {
	if (typeof window === "undefined") return null;
	try {
		const raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY);
		if (raw === null) return null;
		const parsed = JSON.parse(raw);
		if (parsed === null || typeof parsed !== "object") return null;
		const value = parsed;
		if (typeof value.key !== "string" || typeof value.at !== "number") return null;
		if (Date.now() - value.at > 45e3) return null;
		return {
			key: value.key,
			roomId: typeof value.roomId === "string" ? value.roomId : null,
			at: value.at
		};
	} catch {
		return null;
	}
}
function writeStoredResume(value) {
	if (typeof window === "undefined") return;
	try {
		if (value === null) window.sessionStorage.removeItem(RESUME_STORAGE_KEY);
		else window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(value));
	} catch {}
}
/** `?room=` from the page URL, sanitised to what the server will accept. */
function roomFromLocation() {
	if (typeof window === "undefined") return null;
	const value = new URLSearchParams(window.location.search).get("room");
	if (value === null) return null;
	const cleaned = value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24);
	return cleaned.length > 0 ? cleaned : null;
}
function inviteUrlFor(roomId) {
	if (typeof window === "undefined") return null;
	try {
		const url = new URL(window.location.href);
		url.searchParams.set("room", roomId);
		url.hash = "";
		return url.toString();
	} catch {
		return null;
	}
}
function useRoom(options) {
	const { enabled = true, name, appearance, roomId: requestedRoomId, url } = options;
	const [socketStatus, setStatus] = (0, import_react.useState)("offline");
	const [roomId, setRoomId] = (0, import_react.useState)(null);
	const [selfId, setSelfId] = (0, import_react.useState)(null);
	const [playerCount, setPlayerCount] = (0, import_react.useState)(0);
	const [capacity, setCapacity] = (0, import_react.useState)(50);
	const [error, setError] = (0, import_react.useState)(null);
	/**
	* Clock readout for the UI. Written at most once per probe, and only when the
	* numbers actually moved — `serverNow()` reads the estimator directly, so
	* nothing that needs the time depends on this re-render. It exists for the
	* status line and for tests, not for the countdown.
	*/
	const [clock, setClock] = (0, import_react.useState)(() => serverClock.read());
	const tracks = (0, import_react.useMemo)(() => new RemoteTracks(), []);
	/**
	* The resume key from our last welcome, and the room it belongs to.
	*
	* A ref, because the reconnect loop inside the effect must read the CURRENT
	* key without the effect re-running (re-running would tear the socket down,
	* which is the one thing a reconnect must not do). Seeded from sessionStorage
	* so a page reload — a phone killing a backgrounded tab, someone pulling to
	* refresh — also comes back as the same player.
	*/
	const resumeRef = (0, import_react.useRef)(readStoredResume());
	/** Latest local pose. Written by publish() every frame, read by the 10 Hz
	*  timer. A plain mutable object so publish() allocates nothing. */
	const local = (0, import_react.useRef)({
		x: options.spawnX ?? 0,
		z: options.spawnZ ?? 0,
		yaw: 0,
		state: STATE.IDLE
	});
	/** Identity for the handshake, kept in a ref so changing a name does not tear
	*  the socket down mid-session. Written from an effect rather than during
	*  render: a ref mutation during render is invisible to React and misleads
	*  anyone reading it (and the linter rightly objects). This effect is
	*  declared before the connect effect below, so the identity is already
	*  current by the time the handshake runs. */
	const identity = (0, import_react.useRef)({
		name,
		appearance
	});
	(0, import_react.useEffect)(() => {
		identity.current.name = name;
		identity.current.appearance = appearance;
	}, [name, appearance]);
	const socketRef = (0, import_react.useRef)(null);
	/** Inbound voice listeners. A Set in a ref, so subscribing does not re-render
	*  and the connect effect does not depend on the listener list. */
	const voiceListeners = (0, import_react.useRef)(/* @__PURE__ */ new Set());
	const target = resolveServerUrl(url);
	const wantedRoom = requestedRoomId !== void 0 ? requestedRoomId : roomFromLocation();
	(0, import_react.useEffect)(() => {
		if (!enabled) return;
		let disposed = false;
		let socket = null;
		let retryTimer = null;
		let sendTimer = null;
		let silenceTimer = null;
		let pingTimer = null;
		let pingsSent = 0;
		let attempt = 0;
		let lastMessageAt = Date.now();
		let hasConnectedOnce = false;
		const clearTimers = () => {
			if (sendTimer !== null) {
				clearInterval(sendTimer);
				sendTimer = null;
			}
			if (silenceTimer !== null) {
				clearInterval(silenceTimer);
				silenceTimer = null;
			}
			if (pingTimer !== null) {
				clearTimeout(pingTimer);
				pingTimer = null;
			}
		};
		const scheduleRetry = () => {
			if (disposed) return;
			clearTimers();
			setStatus(hasConnectedOnce ? "reconnecting" : "offline");
			const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * BACKOFF_FACTOR ** attempt) * (.75 + Math.random() * .5);
			attempt++;
			retryTimer = setTimeout(connect, delay);
		};
		const connect = () => {
			if (disposed) return;
			retryTimer = null;
			setStatus(hasConnectedOnce ? "reconnecting" : "connecting");
			const preferredRoom = wantedRoom !== null && wantedRoom.length > 0 ? wantedRoom : resumeRef.current?.roomId;
			const query = preferredRoom !== null && preferredRoom !== void 0 && preferredRoom.length > 0 ? `?room=${preferredRoom}` : "";
			try {
				socket = new WebSocket(`${target}${query}`);
			} catch {
				socket = null;
				socketRef.current = null;
				scheduleRetry();
				return;
			}
			socketRef.current = socket;
			socket.onopen = () => {
				if (disposed || socket === null) return;
				attempt = 0;
				lastMessageAt = Date.now();
				try {
					socket.send(encodeHello(identity.current.name, identity.current.appearance, local.current.x, local.current.z, resumeRef.current?.key ?? null));
				} catch {
					scheduleRetry();
					return;
				}
				sendTimer = setInterval(() => {
					const live = socketRef.current;
					if (live === null || live.readyState !== WebSocket.OPEN) return;
					try {
						live.send(encodeMove(local.current.x, local.current.z, local.current.yaw, local.current.state));
					} catch {}
				}, SEND_INTERVAL_MS);
				pingsSent = 0;
				const probe = () => {
					pingTimer = null;
					const live = socketRef.current;
					if (live === null || live.readyState !== WebSocket.OPEN) return;
					try {
						live.send(encodePing(Date.now()));
						pingsSent++;
					} catch {
						return;
					}
					pingTimer = setTimeout(probe, pingsSent < 5 ? 220 : PING_INTERVAL_MS);
				};
				probe();
				silenceTimer = setInterval(() => {
					if (Date.now() - lastMessageAt < SILENCE_TIMEOUT_MS) return;
					const live = socketRef.current;
					if (live !== null) try {
						live.close(4e3, "silent");
					} catch {}
				}, SILENCE_TIMEOUT_MS / 2);
			};
			socket.onmessage = (event) => {
				if (disposed) return;
				if (typeof event.data !== "string") return;
				lastMessageAt = Date.now();
				const message = decodeServerMessage(event.data);
				if (message === null) return;
				switch (message.kind) {
					case "welcome":
						hasConnectedOnce = true;
						setStatus("connected");
						setError(null);
						resumeRef.current = message.resumeKey === null ? null : {
							key: message.resumeKey,
							roomId: message.roomId,
							at: Date.now()
						};
						writeStoredResume(resumeRef.current);
						setRoomId(message.roomId);
						setSelfId(message.selfId);
						setCapacity(message.capacity);
						tracks.clear();
						for (const player of message.players) {
							if (player.id === message.selfId) continue;
							tracks.upsert(player.id, player.name, player.appearance);
							tracks.push(player.id, lastMessageAt, 0, player.x, player.z, player.yaw, player.state);
						}
						setPlayerCount(message.players.length);
						break;
					case "join":
						tracks.upsert(message.player.id, message.player.name, message.player.appearance);
						tracks.push(message.player.id, lastMessageAt, 0, message.player.x, message.player.z, message.player.yaw, message.player.state);
						setPlayerCount((count) => count + 1);
						break;
					case "leave":
						tracks.remove(message.id);
						setPlayerCount((count) => count > 1 ? count - 1 : 1);
						break;
					case "snapshot":
						for (const row of message.rows) {
							const id = row[0];
							if (!tracks.has(id)) tracks.upsert(id, "", [
								0,
								0,
								170
							]);
							tracks.push(id, lastMessageAt, message.serverTime, dequantPos(row[1]), dequantPos(row[2]), dequantYaw(row[3]), toPlayerState(row[4]));
						}
						break;
					case "keepalive":
						if (message.playerCount > 0) setPlayerCount(message.playerCount);
						break;
					case "pong":
						if (serverClock.addSample(message.clientTime, message.serverTime, lastMessageAt)) {
							const reading = serverClock.read();
							setClock((previous) => previous.synced !== reading.synced || Math.abs(previous.offsetMs - reading.offsetMs) > 1 || Math.abs(previous.accuracyMs - reading.accuracyMs) > 1 ? reading : previous);
						}
						break;
					case "error":
						setError(message.code);
						break;
					case "voice": for (const listener of voiceListeners.current) try {
						listener(message.signal);
					} catch (cause) {
						console.warn("[room] voice listener threw", cause);
					}
				}
			};
			socket.onerror = () => {};
			socket.onclose = () => {
				if (disposed) return;
				socketRef.current = null;
				socket = null;
				serverClock.invalidate();
				tracks.clear();
				setSelfId(null);
				setPlayerCount(0);
				scheduleRetry();
			};
		};
		connect();
		return () => {
			disposed = true;
			clearTimers();
			if (retryTimer !== null) clearTimeout(retryTimer);
			const live = socketRef.current;
			socketRef.current = null;
			if (live !== null) {
				live.onopen = null;
				live.onmessage = null;
				live.onerror = null;
				live.onclose = null;
				try {
					live.close(1e3, "leaving");
				} catch {}
			}
			tracks.clear();
			setRoomId(null);
			setSelfId(null);
			setPlayerCount(0);
		};
	}, [
		enabled,
		target,
		wantedRoom,
		tracks
	]);
	const publish = (0, import_react.useCallback)((x, z, yawRadians, state) => {
		local.current.x = x;
		local.current.z = z;
		local.current.yaw = yawRadians;
		local.current.state = state;
	}, []);
	const sample = (0, import_react.useCallback)((out) => tracks.sample(Date.now(), out), [tracks]);
	const sendVoice = (0, import_react.useCallback)((signal) => {
		const live = socketRef.current;
		if (live === null || live.readyState !== WebSocket.OPEN) return false;
		try {
			live.send(encodeVoice(signal));
			return true;
		} catch {
			return false;
		}
	}, []);
	const subscribeVoice = (0, import_react.useCallback)((listener) => {
		const listeners = voiceListeners.current;
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	}, []);
	return {
		status: enabled ? socketStatus : "disabled",
		roomId,
		selfId,
		playerCount,
		capacity,
		error,
		inviteUrl: roomId === null ? null : inviteUrlFor(roomId),
		serverNow,
		clockOffsetMs: clock.offsetMs,
		clockAccuracyMs: clock.accuracyMs,
		clockSynced: clock.synced,
		publish,
		sample,
		sendVoice,
		subscribeVoice
	};
}
function descriptionSignal(from, to, description) {
	return {
		type: "voice/desc",
		from,
		to,
		description
	};
}
function candidateSignal(from, to, candidate) {
	return {
		type: "voice/ice",
		from,
		to,
		candidate
	};
}
function byeSignal(from, to) {
	return {
		type: "voice/bye",
		from,
		to
	};
}
function reportSignal(from, to, reason, note) {
	const trimmed = note?.trim().slice(0, 280);
	return trimmed ? {
		type: "voice/report",
		from,
		to,
		reason,
		note: trimmed
	} : {
		type: "voice/report",
		from,
		to,
		reason
	};
}
function isRecord(value) {
	return typeof value === "object" && value !== null;
}
/**
* Narrow an arbitrary room message to a voice signal. Everything arriving off
* the wire goes through this — a malformed `description` handed to
* `setRemoteDescription` throws, and a thrown error inside a message handler can
* take the whole socket listener down with it.
*/
function isVoiceSignal(message) {
	if (!isRecord(message)) return false;
	const { type, to, from } = message;
	if (typeof to !== "string" || typeof from !== "string") return false;
	switch (type) {
		case "voice/desc": {
			const description = message.description;
			if (!isRecord(description)) return false;
			const kind = description.type;
			return (kind === "offer" || kind === "answer" || kind === "pranswer" || kind === "rollback") && (description.sdp === void 0 || typeof description.sdp === "string");
		}
		case "voice/ice": {
			const candidate = message.candidate;
			if (candidate === null || candidate === void 0) return true;
			return isRecord(candidate) && typeof candidate.candidate === "string";
		}
		case "voice/bye": return true;
		case "voice/report": return message.reason === "abuse" || message.reason === "harassment" || message.reason === "spam" || message.reason === "other";
		default: return false;
	}
}
/**
* Who makes the offer when both sides notice each other at the same instant.
*
* We use "perfect negotiation": the peer with the lexicographically smaller id
* is *impolite* (it never backs down from its own offer), the other is *polite*
* (it rolls back and accepts). Both sides compute this from the two ids alone,
* so no extra handshake message is needed and glare — which is routine here,
* because two people walking towards each other cross the 10 m line on the same
* frame — resolves without a stuck connection.
*/
function isPolitePeer(selfId, peerId) {
	return selfId > peerId;
}
/** Mono, ~24 kbps is plenty for speech and keeps a phone on 4G comfortable. */
var OPUS_MAX_BITRATE = 24e3;
/**
* ICE configuration.
*
* STUN is free public infrastructure and is all that most people need: two
* browsers on ordinary home or mobile networks connect directly, peer to peer,
* costing us nothing.
*
* TURN relays media through a server and is only needed behind symmetric NAT or
* strict corporate firewalls (realistically a single-digit percentage of
* visitors). We do not run one by default. Point `VITE_TURN_URL` at a free-tier
* or self-hosted coturn with `VITE_TURN_USERNAME` / `VITE_TURN_CREDENTIAL` and
* those visitors start connecting too.
*
* WITHOUT TURN we degrade gracefully rather than hanging: the connection
* attempt fails, we report `needs-turn`, the UI says voice could not connect on
* this network, and everything else in the world keeps working. We never block
* entry on voice.
*/
function buildIceServers() {
	const servers = [{ urls: [
		"stun:stun.l.google.com:19302",
		"stun:stun1.l.google.com:19302",
		"stun:stun.cloudflare.com:3478"
	] }];
	const env = {
		"BASE_URL": "/",
		"DEV": false,
		"MODE": "production",
		"PROD": true,
		"SSR": false
	};
	const url = env.VITE_TURN_URL?.trim();
	if (url) servers.push({
		urls: url.split(",").map((part) => part.trim()).filter(Boolean),
		username: env.VITE_TURN_USERNAME ?? "",
		credential: env.VITE_TURN_CREDENTIAL ?? ""
	});
	return servers;
}
function forceRelay() {
	const env = {
		"BASE_URL": "/",
		"DEV": false,
		"MODE": "production",
		"PROD": true,
		"SSR": false
	};
	return env.VITE_TURN_FORCE_RELAY === "1" && Boolean(env.VITE_TURN_URL);
}
/** True when the browser can do WebRTC at all (old Safari, locked-down WebViews). */
function webRtcAvailable() {
	return typeof RTCPeerConnection === "function";
}
/**
* Nudge Opus towards cheap, intelligible mono speech.
*
* `stereo=0` / `sprop-stereo=0`  — one channel; the spatial position comes from
*                                  our own PannerNode, so stereo capture would
*                                  only waste bits and fight the panning.
* `maxaveragebitrate`            — speech does not need music bitrates.
* `useinbandfec=1`               — survive packet loss on patchy mobile data.
* `usedtx=1`                     — stop sending while silent. In a crowd most
*                                  of your 8 peers are quiet most of the time,
*                                  so this is the single biggest saving.
* `a=red` is filtered out of codec preferences: Chrome's RED wrapper roughly
* doubles the bitrate for redundancy we do not need on top of FEC.
*/
function preferMonoOpus(sdp) {
	const rtpmap = /a=rtpmap:(\d+) opus\/48000\/2/i.exec(sdp);
	if (!rtpmap) return sdp;
	const pt = rtpmap[1];
	const wanted = `stereo=0;sprop-stereo=0;maxaveragebitrate=${OPUS_MAX_BITRATE};useinbandfec=1;usedtx=1`;
	const fmtp = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
	if (fmtp.test(sdp)) return sdp.replace(fmtp, (_match, params) => {
		const kept = params.split(";").map((p) => p.trim()).filter((p) => p.length > 0 && !/^(stereo|sprop-stereo|maxaveragebitrate|useinbandfec|usedtx)=/i.test(p));
		return `a=fmtp:${pt} ${[...kept, wanted].join(";")}`;
	});
	return sdp.replace(rtpmap[0], `${rtpmap[0]}\r\na=fmtp:${pt} ${wanted}`);
}
function withMonoOpus(description) {
	return {
		type: description.type,
		sdp: description.sdp ? preferMonoOpus(description.sdp) : description.sdp
	};
}
function audioCodecPreferences() {
	if (typeof RTCRtpReceiver === "undefined") return null;
	if (typeof RTCRtpReceiver.getCapabilities !== "function") return null;
	const caps = RTCRtpReceiver.getCapabilities("audio");
	if (!caps) return null;
	const usable = caps.codecs.filter((codec) => !/\/red$/i.test(codec.mimeType));
	const opus = usable.filter((codec) => /\/opus$/i.test(codec.mimeType));
	if (opus.length === 0) return null;
	return [...opus, ...usable.filter((codec) => !/\/opus$/i.test(codec.mimeType))];
}
var PeerMesh = class {
	#opts;
	#peers = /* @__PURE__ */ new Map();
	#blocked = /* @__PURE__ */ new Set();
	#localTrack = null;
	#sawRelayCandidate = false;
	#closed = false;
	constructor(options) {
		this.#opts = options;
	}
	get peerIds() {
		return [...this.#peers.keys()];
	}
	get peerCount() {
		return this.#peers.size;
	}
	/**
	* Attach (or detach, with `null`) the microphone track.
	*
	* Connections exist whether or not we are talking — a listener with the mic
	* off still needs to receive. So every peer starts `recvonly` and flips to
	* `sendrecv` here, which triggers one renegotiation. Push-to-talk does NOT go
	* through this path: it toggles `track.enabled`, which costs nothing.
	*/
	setLocalTrack(track) {
		this.#localTrack = track;
		for (const peer of this.#peers.values()) this.#applyLocalTrack(peer);
	}
	/** Blocked peers are disconnected at once and refused on the way back in. */
	setBlocked(ids) {
		this.#blocked.clear();
		for (const id of ids) {
			this.#blocked.add(id);
			if (this.#peers.has(id)) this.#closePeer(id, true);
		}
	}
	/**
	* Reconcile open connections against who is nearby. Call on a timer (~5–10 Hz
	* is plenty; this is not a per-frame job).
	*
	* @param distances player id → metres from our avatar. Ids absent from the
	*        map are treated as gone from the room and dropped immediately.
	*/
	syncPeers(distances) {
		if (this.#closed) return;
		const now = performance.now();
		for (const peer of [...this.#peers.values()]) {
			const distance = distances.get(peer.id);
			if (distance === void 0) {
				this.#closePeer(peer.id, true);
				continue;
			}
			if (distance > 13) {
				peer.outsideSince ??= now;
				if (now - peer.outsideSince > 2500) this.#closePeer(peer.id, true);
			} else peer.outsideSince = null;
		}
		const candidates = [...distances.entries()].filter(([id, d]) => d <= 10 && !this.#peers.has(id) && !this.#blocked.has(id) && id !== this.#opts.selfId).sort((a, b) => a[1] - b[1]);
		for (const [id] of candidates) {
			if (this.#peers.size >= 8) break;
			this.#openPeer(id);
		}
		if (this.#peers.size > 8) {
			const farthest = [...this.#peers.keys()].map((id) => [id, distances.get(id) ?? Number.POSITIVE_INFINITY]).sort((a, b) => b[1] - a[1]);
			for (const [id] of farthest.slice(0, this.#peers.size - 8)) this.#closePeer(id, true);
		}
	}
	/** Feed every room message that `isVoiceSignal` accepted and is addressed to us. */
	handleSignal(signal) {
		if (this.#closed) return;
		if (signal.to !== this.#opts.selfId) return;
		if (signal.from === this.#opts.selfId) return;
		if (this.#blocked.has(signal.from)) return;
		switch (signal.type) {
			case "voice/desc":
				this.#onDescription(signal.from, signal.description);
				break;
			case "voice/ice":
				this.#onCandidate(signal.from, signal.candidate);
				break;
			case "voice/bye": this.#closePeer(signal.from, false);
		}
	}
	/** Tear the whole mesh down (leaving the world, mic revoked, unmount). */
	close() {
		this.#closed = true;
		for (const id of [...this.#peers.keys()]) this.#closePeer(id, true);
	}
	#openPeer(id) {
		if (!webRtcAvailable()) return null;
		const existing = this.#peers.get(id);
		if (existing) return existing;
		const pc = new RTCPeerConnection({
			iceServers: buildIceServers(),
			iceTransportPolicy: forceRelay() ? "relay" : "all",
			iceCandidatePoolSize: 1,
			bundlePolicy: "max-bundle",
			rtcpMuxPolicy: "require"
		});
		const peer = {
			id,
			pc,
			polite: isPolitePeer(this.#opts.selfId, id),
			transceiver: null,
			makingOffer: false,
			ignoreOffer: false,
			answerPending: false,
			pendingCandidates: [],
			outsideSince: null
		};
		this.#peers.set(id, peer);
		try {
			peer.transceiver = pc.addTransceiver("audio", { direction: this.#localTrack ? "sendrecv" : "recvonly" });
			const preferences = audioCodecPreferences();
			if (preferences && typeof peer.transceiver.setCodecPreferences === "function") peer.transceiver.setCodecPreferences(preferences);
			this.#applyLocalTrack(peer);
		} catch (error) {
			console.warn("[voice] could not set up transceiver", error);
		}
		pc.onnegotiationneeded = () => {
			this.#negotiate(peer);
		};
		pc.onicecandidate = (event) => {
			if (!event.candidate) {
				this.#opts.send(candidateSignal(this.#opts.selfId, id, null));
				return;
			}
			const json = event.candidate.toJSON();
			if (typeof json.candidate !== "string" || json.candidate.length === 0) return;
			if (event.candidate.type === "relay") this.#sawRelayCandidate = true;
			this.#opts.send(candidateSignal(this.#opts.selfId, id, {
				candidate: json.candidate,
				sdpMid: json.sdpMid,
				sdpMLineIndex: json.sdpMLineIndex,
				usernameFragment: json.usernameFragment
			}));
		};
		pc.ontrack = (event) => {
			const stream = event.streams[0] ?? new MediaStream([event.track]);
			this.#opts.onStream(id, stream);
		};
		pc.oniceconnectionstatechange = () => {
			if (pc.iceConnectionState === "failed") try {
				pc.restartIce();
			} catch (error) {
				console.warn("[voice] restartIce failed", error);
			}
		};
		pc.onconnectionstatechange = () => {
			if (pc.connectionState === "failed") {
				const problem = this.#sawRelayCandidate ? "connection-failed" : "needs-turn";
				this.#opts.onProblem?.(id, problem);
				this.#closePeer(id, true);
			} else if (pc.connectionState === "closed") this.#closePeer(id, false);
		};
		return peer;
	}
	#applyLocalTrack(peer) {
		const transceiver = peer.transceiver;
		if (!transceiver) return;
		const sender = transceiver.sender;
		sender.replaceTrack(this.#localTrack).then(() => {
			if (this.#localTrack) {
				if (transceiver.direction === "recvonly") transceiver.direction = "sendrecv";
				this.#tuneSender(sender);
			} else if (transceiver.direction === "sendrecv") transceiver.direction = "recvonly";
		}).catch((error) => {
			console.warn("[voice] replaceTrack failed", error);
		});
	}
	#tuneSender(sender) {
		try {
			const params = sender.getParameters();
			if (!params.encodings || params.encodings.length === 0) return;
			params.encodings[0] = {
				...params.encodings[0],
				maxBitrate: OPUS_MAX_BITRATE,
				networkPriority: "high",
				priority: "high"
			};
			sender.setParameters(params).catch((error) => {
				console.warn("[voice] setParameters failed", error);
			});
		} catch (error) {
			console.warn("[voice] getParameters failed", error);
		}
	}
	async #negotiate(peer) {
		if (this.#closed || !this.#peers.has(peer.id)) return;
		try {
			peer.makingOffer = true;
			const munged = withMonoOpus(await peer.pc.createOffer());
			await peer.pc.setLocalDescription(munged);
			this.#opts.send(descriptionSignal(this.#opts.selfId, peer.id, munged));
		} catch (error) {
			console.warn("[voice] negotiation failed", error);
		} finally {
			peer.makingOffer = false;
		}
	}
	async #onDescription(from, description) {
		if (this.#peers.size >= 8 && !this.#peers.has(from)) {
			this.#opts.send(byeSignal(this.#opts.selfId, from));
			return;
		}
		const peer = this.#peers.get(from) ?? this.#openPeer(from);
		if (!peer) return;
		const { pc } = peer;
		const readyForOffer = !peer.makingOffer && (pc.signalingState === "stable" || peer.answerPending);
		const offerCollision = description.type === "offer" && !readyForOffer;
		peer.ignoreOffer = !peer.polite && offerCollision;
		if (peer.ignoreOffer) return;
		try {
			peer.answerPending = description.type === "answer";
			await pc.setRemoteDescription(description);
			peer.answerPending = false;
			const queued = peer.pendingCandidates;
			peer.pendingCandidates = [];
			for (const candidate of queued) try {
				await pc.addIceCandidate(candidate);
			} catch (error) {
				console.warn("[voice] queued candidate rejected", error);
			}
			if (description.type === "offer") {
				const munged = withMonoOpus(await pc.createAnswer());
				await pc.setLocalDescription(munged);
				this.#opts.send(descriptionSignal(this.#opts.selfId, from, munged));
			}
		} catch (error) {
			peer.answerPending = false;
			console.warn("[voice] setRemoteDescription failed", error);
		}
	}
	async #onCandidate(from, candidate) {
		const peer = this.#peers.get(from);
		if (!peer) return;
		if (candidate === null) {
			try {
				await peer.pc.addIceCandidate();
			} catch {}
			return;
		}
		if (!peer.pc.remoteDescription) {
			peer.pendingCandidates.push(candidate);
			return;
		}
		try {
			await peer.pc.addIceCandidate(candidate);
		} catch (error) {
			if (!peer.ignoreOffer) console.warn("[voice] candidate rejected", error);
		}
	}
	#closePeer(id, announce) {
		const peer = this.#peers.get(id);
		if (!peer) return;
		this.#peers.delete(id);
		peer.pc.onnegotiationneeded = null;
		peer.pc.onicecandidate = null;
		peer.pc.ontrack = null;
		peer.pc.oniceconnectionstatechange = null;
		peer.pc.onconnectionstatechange = null;
		try {
			peer.pc.close();
		} catch (error) {
			console.warn("[voice] close failed", error);
		}
		if (announce) this.#opts.send(byeSignal(this.#opts.selfId, id));
		this.#opts.onPeerClosed(id);
	}
};
/** RMS above which we call it speaking. Low enough for a quiet voice, high enough to ignore room tone. */
var SPEAKING_RMS = .0125;
/** Gain ramps use this time constant — fast enough to feel instant, slow enough not to click. */
var GAIN_SMOOTHING = .08;
/** Listener/source position ramps. Short, or fast walkers sound like they teleport. */
var POSITION_SMOOTHING = .04;
/**
* The exact curve the PannerNode applies, exposed so the UI (and anyone
* reasoning about the spec) can predict it: 1.0 up to 2 m, straight line down to
* 0.0 at 10 m. This is the `linear` distance model with refDistance 2,
* maxDistance 10 and rolloffFactor 1.
*/
function voiceGainForDistance(distance) {
	if (distance <= 2) return 1;
	if (distance >= 10) return 0;
	return 1 - (distance - 2) / 8;
}
/** HRTF is convincing but costs roughly an order of magnitude more CPU per voice. */
function pickPanningModel() {
	if (typeof navigator === "undefined" || typeof window === "undefined") return "equalpower";
	const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
	const weak = (navigator.hardwareConcurrency ?? 4) <= 4;
	return coarse || weak ? "equalpower" : "HRTF";
}
/**
* `new Uint8Array(n)` and the typed-array parameter of `getByteTimeDomainData`
* must agree on their buffer type. Inferring it from a helper keeps this working
* across TypeScript versions without naming the type parameter ourselves.
*/
function byteBuffer(size) {
	return new Uint8Array(size);
}
function rampParam(param, value, now, smoothing) {
	if (!param) return;
	param.setTargetAtTime(value, now, smoothing);
}
var SpatialVoice = class {
	#ctx = null;
	#master = null;
	#localAnalyser = null;
	#localSource = null;
	#localSamples = byteBuffer(1024);
	#localLevel = 0;
	#gestureArmed = false;
	#voices = /* @__PURE__ */ new Map();
	#panningModel = pickPanningModel();
	/** Streams that arrived before the context existed; attached on start(). */
	#queued = /* @__PURE__ */ new Map();
	get running() {
		return this.#ctx?.state === "running";
	}
	get panningModel() {
		return this.#panningModel;
	}
	/**
	* Create/resume the AudioContext. MUST be called from a user gesture handler.
	* Safe to call repeatedly. Resolves to whether audio is actually running.
	*/
	async start() {
		if (typeof window === "undefined") return false;
		const Ctor = window.AudioContext ?? window.webkitAudioContext;
		if (!Ctor) return false;
		if (!this.#ctx) {
			const ctx = new Ctor({ latencyHint: "interactive" });
			const master = ctx.createGain();
			master.gain.value = 1;
			master.connect(ctx.destination);
			this.#ctx = ctx;
			this.#master = master;
			for (const [id, stream] of this.#queued) this.attach(id, stream);
			this.#queued.clear();
		}
		if (this.#ctx.state !== "running") try {
			await this.#ctx.resume();
		} catch {}
		if (this.#ctx.state !== "running") this.#armGestureResume();
		return this.#ctx.state === "running";
	}
	#armGestureResume() {
		if (this.#gestureArmed || typeof window === "undefined") return;
		this.#gestureArmed = true;
		const resume = () => {
			this.#ctx?.resume().finally(() => {
				if (this.#ctx?.state === "running") {
					this.#gestureArmed = false;
					window.removeEventListener("pointerdown", resume);
					window.removeEventListener("keydown", resume);
				}
			});
		};
		window.addEventListener("pointerdown", resume);
		window.addEventListener("keydown", resume);
	}
	/** Wire a remote peer's stream into the graph. No-op if already attached. */
	attach(peerId, stream) {
		const ctx = this.#ctx;
		const master = this.#master;
		if (!ctx || !master) {
			this.#queued.set(peerId, stream);
			return;
		}
		if (this.#voices.has(peerId)) return;
		const sink = new Audio();
		sink.srcObject = stream;
		sink.muted = true;
		sink.autoplay = true;
		sink.play().catch(() => {});
		const source = ctx.createMediaStreamSource(stream);
		const analyser = ctx.createAnalyser();
		analyser.fftSize = 1024;
		analyser.smoothingTimeConstant = .2;
		const panner = ctx.createPanner();
		panner.panningModel = this.#panningModel;
		panner.distanceModel = "linear";
		panner.refDistance = 2;
		panner.maxDistance = 10;
		panner.rolloffFactor = 1;
		panner.coneInnerAngle = 360;
		panner.coneOuterAngle = 360;
		panner.coneOuterGain = 1;
		const gain = ctx.createGain();
		gain.gain.value = 0;
		source.connect(analyser);
		analyser.connect(panner);
		panner.connect(gain);
		gain.connect(master);
		this.#voices.set(peerId, {
			stream,
			source,
			analyser,
			panner,
			gain,
			samples: byteBuffer(analyser.fftSize),
			sink,
			level: 0
		});
	}
	detach(peerId) {
		this.#queued.delete(peerId);
		const voice = this.#voices.get(peerId);
		if (!voice) return;
		this.#voices.delete(peerId);
		try {
			voice.source.disconnect();
			voice.analyser.disconnect();
			voice.panner.disconnect();
			voice.gain.disconnect();
		} catch {}
		voice.sink.srcObject = null;
		voice.sink.pause();
	}
	has(peerId) {
		return this.#voices.has(peerId);
	}
	/**
	* Analyser-only tap on our own microphone, for the local speaking indicator.
	* Deliberately NOT connected to the destination — routing your own mic to your
	* own speakers is a feedback loop.
	*/
	attachLocal(stream) {
		const ctx = this.#ctx;
		if (this.#localSource) {
			try {
				this.#localSource.disconnect();
			} catch {}
			this.#localSource = null;
		}
		this.#localLevel = 0;
		if (!ctx || !stream) return;
		const analyser = ctx.createAnalyser();
		analyser.fftSize = 1024;
		analyser.smoothingTimeConstant = .2;
		const source = ctx.createMediaStreamSource(stream);
		source.connect(analyser);
		this.#localSource = source;
		this.#localAnalyser = analyser;
		this.#localSamples = byteBuffer(analyser.fftSize);
	}
	/**
	* Move the listener.
	*
	* Pass the AVATAR's position, never the camera's: in first person they
	* coincide, but a cinematic or orbit camera must not change who you can hear.
	* `heading` is the avatar's yaw in radians, matching the world's convention
	* that forward is (-sin yaw, 0, -cos yaw) — i.e. yaw 0 faces -Z.
	*
	* Heading only decides which ear a voice lands in. Loudness comes from the
	* distance model alone, so turning on the spot can never change a volume.
	*/
	setListener(x, z, heading) {
		const ctx = this.#ctx;
		if (!ctx) return;
		const { listener } = ctx;
		const now = ctx.currentTime;
		const fx = -Math.sin(heading);
		const fz = -Math.cos(heading);
		if (listener.positionX) {
			rampParam(listener.positionX, x, now, POSITION_SMOOTHING);
			rampParam(listener.positionY, 0, now, POSITION_SMOOTHING);
			rampParam(listener.positionZ, z, now, POSITION_SMOOTHING);
			rampParam(listener.forwardX, fx, now, POSITION_SMOOTHING);
			rampParam(listener.forwardY, 0, now, POSITION_SMOOTHING);
			rampParam(listener.forwardZ, fz, now, POSITION_SMOOTHING);
			rampParam(listener.upX, 0, now, POSITION_SMOOTHING);
			rampParam(listener.upY, 1, now, POSITION_SMOOTHING);
			rampParam(listener.upZ, 0, now, POSITION_SMOOTHING);
		} else {
			const legacy = listener;
			legacy.setPosition?.(x, 0, z);
			legacy.setOrientation?.(fx, 0, fz, 0, 1, 0);
		}
	}
	/**
	* Move one voice and set its policy gain.
	*
	* @param gain mute × nearest-8 cull × stage attenuation — NOT distance. The
	*        panner already applies the 2 m/10 m curve; multiplying by distance
	*        here would attenuate twice.
	*/
	setVoice(peerId, x, z, gain) {
		const ctx = this.#ctx;
		const voice = this.#voices.get(peerId);
		if (!ctx || !voice) return;
		const now = ctx.currentTime;
		if (voice.panner.positionX) {
			rampParam(voice.panner.positionX, x, now, POSITION_SMOOTHING);
			rampParam(voice.panner.positionY, 0, now, POSITION_SMOOTHING);
			rampParam(voice.panner.positionZ, z, now, POSITION_SMOOTHING);
		} else voice.panner.setPosition?.(x, 0, z);
		rampParam(voice.gain.gain, Math.max(0, Math.min(1, gain)), now, GAIN_SMOOTHING);
	}
	/** Overall voice loudness, e.g. a global voice volume slider. */
	setMasterGain(value) {
		const ctx = this.#ctx;
		if (!ctx || !this.#master) return;
		rampParam(this.#master.gain, Math.max(0, Math.min(1, value)), ctx.currentTime, GAIN_SMOOTHING);
	}
	/**
	* Read every analyser and return the ids that are currently speaking.
	* Call on the voice tick (~10 Hz); cheap, it is one pass over 1 KB per peer.
	* `'self'` is reported through the separate `localSpeaking` flag.
	*/
	sampleSpeaking() {
		const levels = /* @__PURE__ */ new Map();
		const remote = [];
		for (const [id, voice] of this.#voices) {
			voice.analyser.getByteTimeDomainData(voice.samples);
			const rms = computeRms(voice.samples);
			voice.level = rms > voice.level ? rms : voice.level * .72 + rms * .28;
			levels.set(id, voice.level);
			if (voice.level > SPEAKING_RMS) remote.push(id);
		}
		if (this.#localAnalyser) {
			this.#localAnalyser.getByteTimeDomainData(this.#localSamples);
			const rms = computeRms(this.#localSamples);
			this.#localLevel = rms > this.#localLevel ? rms : this.#localLevel * .72 + rms * .28;
		} else this.#localLevel = 0;
		return {
			remote,
			localSpeaking: this.#localLevel > SPEAKING_RMS,
			levels
		};
	}
	get localLevel() {
		return this.#localLevel;
	}
	dispose() {
		for (const id of [...this.#voices.keys()]) this.detach(id);
		this.attachLocal(null);
		this.#localAnalyser = null;
		this.#queued.clear();
		const ctx = this.#ctx;
		this.#ctx = null;
		this.#master = null;
		ctx?.close().catch(() => {});
	}
};
function computeRms(samples) {
	let sum = 0;
	for (let i = 0; i < samples.length; i += 1) {
		const centred = (samples[i] - 128) / 128;
		sum += centred * centred;
	}
	return Math.sqrt(sum / samples.length);
}
// src/voice/voiceBus.ts
var INITIAL_VOICE_STATE = {
	ducking: false,
	speakingIds: [],
	blockedIds: []
};
function sameIds(a, b) {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
	return true;
}
var VoiceBus = class {
	#state = INITIAL_VOICE_STATE;
	#listeners = /* @__PURE__ */ new Set();
	/** The last published state. Safe to read at any time, including during render. */
	get state() {
		return this.#state;
	}
	/**
	* Subscribe. The listener is called once straight away with the current state
	* (see the WHY above) and then on every change. Returns an unsubscribe
	* function, which is also a valid React effect cleanup.
	*/
	on(event, listener) {
		this.#listeners.add(listener);
		listener(this.#state);
		return () => {
			this.#listeners.delete(listener);
		};
	}
	/**
	* Publish a new state. Ignored when nothing actually changed — voice updates
	* tick at ~10 Hz and we do not want to wake every consumer ten times a second
	* for an unchanged value.
	*/
	publish(next) {
		const prev = this.#state;
		if (prev.ducking === next.ducking && sameIds(prev.speakingIds, next.speakingIds) && sameIds(prev.blockedIds, next.blockedIds)) return;
		this.#state = next;
		for (const listener of this.#listeners) try {
			listener(next);
		} catch (error) {
			console.warn("[voiceBus] listener threw", error);
		}
	}
	/** Back to silence — used when voice shuts down so consumers un-duck. */
	reset() {
		this.publish(INITIAL_VOICE_STATE);
	}
};
var voiceBus = new VoiceBus();
// src/voice/useProximityVoice.ts
/**
* useProximityVoice — the one piece of voice the app mounts.
*
* It owns three things and nothing else: the peer mesh, the spatial graph, and
* the ~10 Hz reconcile loop between them. Everything it needs from the rest of
* the app arrives as parameters — `send`/`subscribe` for the room socket, and a
* `getSnapshot` closure for positions — so `src/voice` imports nothing from
* `src/net`, `src/world` or `src/audio`.
*
* WHY A POLLED LOOP INSTEAD OF REACT STATE FOR POSITIONS
* Avatars move every frame. Feeding positions through props would re-render the
* hook 60 times a second and churn the whole UI. Instead the caller hands us a
* getter we read on a timer. 10 Hz is ample: at a walking 1.5 m/s that is 15 cm
* of movement between updates, and the panner's own parameter ramps smooth the
* steps into continuous motion.
*
* MICROPHONE POLICY
* The mic is off until somebody taps a button. `enableMic` is the only path to
* `getUserMedia` and it is only ever called from a click handler. Nothing in
* this file runs it on mount, on entry, on reconnect, or on a timer.
*/
/** How often we reconcile peers, positions and levels. */
var VOICE_TICK_MS = 100;
/** Keep ducking this long after they stop, so pauses between words do not pump the music. */
var DUCK_RELEASE_MS = 600;
/** At or above this stage proximity we show the "move away from the stage" hint. */
var STAGE_HINT_THRESHOLD = .5;
/** Strongest cut applied to voices right in front of the speaker stack. */
var STAGE_MAX_ATTENUATION = .78;
var CONSENT_KEY = "canarymas.voice.consent";
function readConsent() {
	try {
		const stored = window.localStorage.getItem(CONSENT_KEY);
		return stored === "allow" || stored === "later" ? stored : null;
	} catch {
		return null;
	}
}
function writeConsent(value) {
	try {
		window.localStorage.setItem(CONSENT_KEY, value);
	} catch {}
}
function distance2d(ax, az, bx, bz) {
	const dx = ax - bx;
	const dz = az - bz;
	return Math.sqrt(dx * dx + dz * dz);
}
/** Coarse signature so the UI re-renders on real changes, not on every 15 cm. */
function speakerSignature(speakers) {
	return speakers.map((s) => `${s.id}:${Math.round(s.distance * 2)}:${s.speaking ? 1 : 0}:${s.muted ? 1 : 0}:${s.audible ? 1 : 0}`).join("|");
}
function useProximityVoice({ selfId, send, subscribe, getSnapshot, pushToTalkKey = "KeyV" }) {
	const available = (0, import_react.useMemo)(() => webRtcAvailable(), []);
	const [micStatus, setMicStatus] = (0, import_react.useState)("idle");
	const [pttActive, setPttActiveState] = (0, import_react.useState)(false);
	const [pushToTalk, setPushToTalkState] = (0, import_react.useState)(false);
	const [speakers, setSpeakers] = (0, import_react.useState)([]);
	const [mutedIds, setMutedIds] = (0, import_react.useState)([]);
	const [blockedIds, setBlockedIds] = (0, import_react.useState)([]);
	const [nearStage, setNearStage] = (0, import_react.useState)(false);
	const [networkWarning, setNetworkWarning] = (0, import_react.useState)(false);
	const [consentAnswered, setConsentAnswered] = (0, import_react.useState)(() => typeof window === "undefined" ? true : readConsent() === "later");
	const sendRef = (0, import_react.useRef)(send);
	const subscribeRef = (0, import_react.useRef)(subscribe);
	const snapshotRef = (0, import_react.useRef)(getSnapshot);
	(0, import_react.useEffect)(() => {
		sendRef.current = send;
		subscribeRef.current = subscribe;
		snapshotRef.current = getSnapshot;
	});
	const meshRef = (0, import_react.useRef)(null);
	const spatialRef = (0, import_react.useRef)(null);
	const micStreamRef = (0, import_react.useRef)(null);
	const mutedRef = (0, import_react.useRef)(/* @__PURE__ */ new Set());
	const blockedRef = (0, import_react.useRef)(/* @__PURE__ */ new Set());
	const speakerSigRef = (0, import_react.useRef)("");
	const duckUntilRef = (0, import_react.useRef)(0);
	const talkingRef = (0, import_react.useRef)(false);
	const spatial = (0, import_react.useCallback)(() => {
		spatialRef.current ??= new SpatialVoice();
		return spatialRef.current;
	}, []);
	(0, import_react.useEffect)(() => {
		if (!available || !selfId) return;
		const graph = spatial();
		const mesh = new PeerMesh({
			selfId,
			send: (signal) => {
				sendRef.current(signal);
			},
			onStream: (peerId, stream) => {
				graph.attach(peerId, stream);
			},
			onPeerClosed: (peerId) => {
				graph.detach(peerId);
			},
			onProblem: (_peerId, problem) => {
				if (problem === "needs-turn") setNetworkWarning(true);
			}
		});
		mesh.setBlocked(blockedRef.current);
		meshRef.current = mesh;
		const unsubscribe = subscribeRef.current((message) => {
			if (isVoiceSignal(message)) mesh.handleSignal(message);
		});
		return () => {
			unsubscribe();
			mesh.close();
			meshRef.current = null;
			voiceBus.reset();
		};
	}, [
		available,
		selfId,
		spatial
	]);
	(0, import_react.useEffect)(() => {
		if (selfId) return;
		micStreamRef.current?.getTracks().forEach((track) => {
			track.stop();
		});
		micStreamRef.current = null;
		spatialRef.current?.dispose();
		spatialRef.current = null;
		setMicStatus("idle");
		setSpeakers([]);
		speakerSigRef.current = "";
	}, [selfId]);
	(0, import_react.useEffect)(() => {
		if (!available || !selfId) return;
		const graph = spatial();
		const tick = () => {
			const mesh = meshRef.current;
			if (!mesh) return;
			const snapshot = snapshotRef.current();
			const { self } = snapshot;
			const stageProximity = Math.max(0, Math.min(1, snapshot.stageProximity ?? 0));
			const blocked = blockedRef.current;
			const muted = mutedRef.current;
			const distances = /* @__PURE__ */ new Map();
			const nearby = [];
			for (const peer of snapshot.peers) {
				if (peer.id === selfId || blocked.has(peer.id)) continue;
				const d = distance2d(self.x, self.z, peer.x, peer.z);
				distances.set(peer.id, d);
				if (d <= 10) nearby.push({
					peer,
					distance: d
				});
			}
			mesh.syncPeers(distances);
			graph.setListener(self.x, self.z, self.heading);
			nearby.sort((a, b) => a.distance - b.distance);
			const stageGain = 1 - STAGE_MAX_ATTENUATION * stageProximity;
			const audible = /* @__PURE__ */ new Set();
			nearby.forEach(({ peer }, index) => {
				const withinBudget = index < 8;
				const isMuted = muted.has(peer.id);
				const gain = withinBudget && !isMuted ? stageGain : 0;
				if (withinBudget && !isMuted) audible.add(peer.id);
				graph.setVoice(peer.id, peer.x, peer.z, gain);
			});
			const { remote, localSpeaking } = graph.sampleSpeaking();
			const speakingSet = new Set(remote);
			const speakingIds = [];
			if (localSpeaking && talkingRef.current) speakingIds.push(selfId);
			let duckNow = false;
			const next = nearby.map(({ peer, distance }) => {
				const speaking = speakingSet.has(peer.id);
				if (speaking) speakingIds.push(peer.id);
				if (speaking && !muted.has(peer.id) && distance <= 5) duckNow = true;
				return {
					id: peer.id,
					name: peer.name,
					distance,
					speaking,
					muted: muted.has(peer.id),
					audible: audible.has(peer.id),
					level: speaking ? Math.min(1, voiceGainForDistance(distance) + .25) : 0
				};
			});
			const now = performance.now();
			if (duckNow) duckUntilRef.current = now + DUCK_RELEASE_MS;
			const busState = {
				ducking: now < duckUntilRef.current,
				speakingIds,
				blockedIds: [...blocked]
			};
			voiceBus.publish(busState);
			const signature = speakerSignature(next);
			if (signature !== speakerSigRef.current) {
				speakerSigRef.current = signature;
				setSpeakers(next);
			}
			setNearStage(stageProximity >= STAGE_HINT_THRESHOLD);
		};
		const handle = window.setInterval(tick, VOICE_TICK_MS);
		tick();
		return () => {
			window.clearInterval(handle);
		};
	}, [
		available,
		selfId,
		spatial
	]);
	/** Apply "should my track actually be sending right now?" */
	const applyTalkState = (0, import_react.useCallback)((talking) => {
		talkingRef.current = talking;
		const stream = micStreamRef.current;
		if (!stream) return;
		for (const track of stream.getAudioTracks()) track.enabled = talking;
	}, []);
	(0, import_react.useEffect)(() => {
		if (micStatus !== "on") {
			applyTalkState(false);
			return;
		}
		applyTalkState(!pushToTalk || pttActive);
	}, [
		micStatus,
		pushToTalk,
		pttActive,
		applyTalkState
	]);
	const disableMic = (0, import_react.useCallback)(() => {
		const stream = micStreamRef.current;
		micStreamRef.current = null;
		meshRef.current?.setLocalTrack(null);
		spatialRef.current?.attachLocal(null);
		if (stream) for (const track of stream.getTracks()) {
			track.onended = null;
			track.stop();
		}
		setMicStatus("idle");
	}, []);
	const disableMicRef = (0, import_react.useRef)(disableMic);
	(0, import_react.useEffect)(() => {
		disableMicRef.current = disableMic;
	}, [disableMic]);
	const enableMic = (0, import_react.useCallback)(async () => {
		setConsentAnswered(true);
		writeConsent("allow");
		if (!available) {
			setMicStatus("unavailable");
			return;
		}
		const graph = spatial();
		await graph.start();
		const media = typeof navigator === "undefined" ? void 0 : navigator.mediaDevices;
		if (!media?.getUserMedia) {
			setMicStatus("unavailable");
			return;
		}
		if (micStreamRef.current) {
			setMicStatus("on");
			return;
		}
		setMicStatus("requesting");
		try {
			const stream = await media.getUserMedia({
				audio: {
					echoCancellation: true,
					noiseSuppression: true,
					autoGainControl: true,
					channelCount: 1
				},
				video: false
			});
			micStreamRef.current = stream;
			const [track] = stream.getAudioTracks();
			if (!track) {
				setMicStatus("unavailable");
				return;
			}
			track.enabled = !pushToTalk;
			track.onended = () => {
				disableMicRef.current();
			};
			meshRef.current?.setLocalTrack(track);
			graph.attachLocal(stream);
			setMicStatus("on");
		} catch (error) {
			const denied = error instanceof DOMException && error.name === "NotAllowedError";
			setMicStatus(denied ? "denied" : "unavailable");
		}
	}, [
		available,
		pushToTalk,
		spatial
	]);
	const declineMic = (0, import_react.useCallback)(() => {
		setConsentAnswered(true);
		writeConsent("later");
		spatial().start();
	}, [spatial]);
	const setPttActive = (0, import_react.useCallback)((active) => {
		setPttActiveState(active);
	}, []);
	const setPushToTalk = (0, import_react.useCallback)((on) => {
		setPushToTalkState(on);
		if (on) setPttActiveState(false);
	}, []);
	(0, import_react.useEffect)(() => {
		if (!pushToTalk || micStatus !== "on") return;
		const isTyping = (target) => {
			if (!(target instanceof HTMLElement)) return false;
			return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
		};
		const down = (event) => {
			if (event.code !== pushToTalkKey || event.repeat || isTyping(event.target)) return;
			setPttActiveState(true);
		};
		const up = (event) => {
			if (event.code !== pushToTalkKey) return;
			setPttActiveState(false);
		};
		const release = () => {
			setPttActiveState(false);
		};
		window.addEventListener("keydown", down);
		window.addEventListener("keyup", up);
		window.addEventListener("blur", release);
		document.addEventListener("visibilitychange", release);
		return () => {
			window.removeEventListener("keydown", down);
			window.removeEventListener("keyup", up);
			window.removeEventListener("blur", release);
			document.removeEventListener("visibilitychange", release);
			setPttActiveState(false);
		};
	}, [
		pushToTalk,
		micStatus,
		pushToTalkKey
	]);
	const mute = (0, import_react.useCallback)((playerId, muted) => {
		const set = mutedRef.current;
		if (muted ?? !set.has(playerId)) set.add(playerId);
		else set.delete(playerId);
		setMutedIds([...set]);
		speakerSigRef.current = "";
	}, []);
	const block = (0, import_react.useCallback)((playerId, blocked) => {
		const set = blockedRef.current;
		const next = blocked ?? !set.has(playerId);
		if (next) set.add(playerId);
		else set.delete(playerId);
		setBlockedIds([...set]);
		meshRef.current?.setBlocked(set);
		if (next) spatialRef.current?.detach(playerId);
		voiceBus.publish({
			...voiceBus.state,
			blockedIds: [...set]
		});
		speakerSigRef.current = "";
	}, []);
	const report = (0, import_react.useCallback)((playerId, reason, note) => {
		if (!selfId) return;
		sendRef.current(reportSignal(selfId, playerId, reason, note));
		mute(playerId, true);
	}, [selfId, mute]);
	return {
		micEnabled: micStatus === "on",
		micStatus,
		enableMic,
		disableMic,
		declineMic,
		consentNeeded: available && selfId !== null && !consentAnswered,
		pttActive,
		pushToTalk,
		setPushToTalk,
		setPttActive,
		speakers,
		mute,
		block,
		report,
		mutedIds,
		blockedIds,
		nearStage,
		available,
		networkWarning
	};
}
// src/App.tsx
/**
* How far through the evening we are, 0 to 1. This is what fills the world:
* the dance floor in front of the DJ, the play park, the stalls and the stage
* all read it, and at 0 the ground is nearly empty.
*
* Keyed to the KOCHI CLOCK, not to the countdown. The countdown is thirteen
* days out, so driving this from it would pin the world at "nobody here yet"
* every day until the 31st — you would never see the festival you are building.
* An evening in Kochi should look like an evening in Kochi.
*
* Runs 17:00 (empty) to midnight (packed), holds through the small hours while
* the after-party thins, and is flat and empty through the day.
*/
function eveningPhase(hour, countdown) {
	if (!countdown.arrived) {
		const SPAN_MS = 216e5;
		if (countdown.remaining < SPAN_MS) return 1 - countdown.remaining / SPAN_MS;
	}
	if (hour >= 17) return Math.min((hour - 17) / 7, 1);
	if (hour < 3) return Math.max(1 - hour / 3, .2);
	return 0;
}
/** The show builds through the last hour, peaks at midnight, then eases off. */
function fireworkIntensity(countdown) {
	if (countdown.arrived) return 3.6 - Math.min(countdown.elapsed / FINALE_DURATION_MS, 1) * 2.2;
	const minutesLeft = countdown.remaining / 6e4;
	if (minutesLeft <= 10) return 2.6;
	if (minutesLeft <= 60) return 1.8;
	return 1;
}
function App() {
	const countdown = useCountdown(EVENT.target);
	const daylight = useDaylight();
	const coarsePointer = useCoarsePointer();
	const [canRender3D] = (0, import_react.useState)(supportsWebGL);
	const [visitor, setVisitor] = (0, import_react.useState)(null);
	const audio = useSpatialAudio({ autoUnlock: true });
	const room = useRoom({
		enabled: visitor !== null,
		name: visitor?.name ?? "",
		appearance: [
			2,
			3,
			170
		],
		spawnX: localPose.x,
		spawnZ: localPose.z
	});
	const voice = useProximityVoice({
		selfId: room.selfId,
		send: room.sendVoice,
		subscribe: room.subscribeVoice,
		getSnapshot: () => ({
			self: localPose,
			peers: readVoicePeers(room.sample)
		})
	});
	const inWorld = visitor !== null && canRender3D;
	const appearance = appearanceOf(avatarPresetOrDefault(visitor?.avatarId));
	const blockedIds = (0, import_react.useMemo)(() => new Set(voice.blockedIds), [voice.blockedIds]);
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "relative h-full w-full bg-[#050912]",
		children: [
			canRender3D ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Canvas, {
				shadows: true,
				dpr: [1, 2],
				camera: {
					position: [
						30,
						26,
						108
					],
					fov: 38,
					near: .1,
					far: 700
				},
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Scene, {
					daylight,
					intensity: fireworkIntensity(countdown),
					inWorld,
					appearance,
					audio,
					room,
					blockedIds,
					phase: eveningPhase(daylight.hour, countdown),
					secondsToMidnight: countdown.arrived ? -countdown.elapsed / 1e3 : countdown.remaining / 1e3
				})
			}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StaticBackdrop, {}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Hud, {
				value: countdown,
				inWorld,
				canRender3D,
				coarsePointer
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "pointer-events-none absolute top-0 right-0 z-20 flex max-w-full flex-col items-end gap-2 pt-[calc(0.75rem+env(safe-area-inset-top))] pr-[calc(0.75rem+env(safe-area-inset-right))] pb-3 pl-3 sm:pt-[calc(1.5rem+env(safe-area-inset-top))] sm:pr-[calc(1.5rem+env(safe-area-inset-right))] sm:pb-6 sm:pl-6",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)(EntryPanel, {
					inWorld,
					onEnter: setVisitor,
					onLeave: () => setVisitor(null)
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)(AudioControls, { onEnable: audio.unlock })]
			}),
			inWorld && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "pointer-events-none absolute right-0 bottom-0 z-20 flex justify-end pt-3 pr-[calc(0.75rem+env(safe-area-inset-right))] pb-[calc(0.75rem+env(safe-area-inset-bottom))] pl-3 sm:pt-6 sm:pr-[calc(1.5rem+env(safe-area-inset-right))] sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pl-6",
				children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(VoiceControls, { voice })
			}),
			inWorld && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TouchJoystick, {}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(Attribution, {}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)(VoiceConsent, {
				open: inWorld && voice.consentNeeded,
				onAllow: () => void voice.enableMic(),
				onDecline: voice.declineMic
			})
		]
	});
}
var voicePeers = [];
var peerViews = [];
function readVoicePeers(sample) {
	const n = sample(peerViews);
	voicePeers.length = 0;
	for (let i = 0; i < n; i++) {
		const v = peerViews[i];
		voicePeers.push({
			id: v.id,
			name: v.name,
			x: v.x,
			z: v.z
		});
	}
	return voicePeers;
}
// src/main.tsx
(0, import_client.createRoot)(document.getElementById("root")).render(/* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_react.StrictMode, { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(App, {}) }));
