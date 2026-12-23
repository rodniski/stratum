// O motor da íris do Vetro, portado do C# que roda na TV (dock/src/Core/IrisCore.cs no fork do Gui). A geometria, as
// molas, as curvas e as durações são as de lá, no mesmo espaço de 1920×1080 com a origem no canto de baixo à direita.
// Só conta: quem desenha é o iris.ts, que chama `tick(dt)` na cadência escolhida e lê as posições.

export const TV = { width: 1920, height: 1080 } as const;
export const PILL = 144;

const SHOW_SECONDS = 0.3;
const HIDE_SECONDS = 0.16;
const TITLE_SECONDS = 0.18;
const STAGGER = 0.1;

type SpringSpec = { k: number; c: number; pos: number; vel: number };
const RING_SPRING: SpringSpec = { k: 280, c: 24, pos: 0.0015, vel: 0.02 };
const WEIGHT_SPRING: SpringSpec = { k: 300, c: 28, pos: 0.0015, vel: 0.02 };
const PILL_SPRING: SpringSpec = { k: 340, c: 29, pos: 0.4, vel: 2 };

export type App = {
	id: string;
	name: string;
	color: string;
	/** Logo escuro sobre a pílula, pra cor clara. */
	darkInk?: boolean;
};

export type Ring = {
	name: string;
	radius: number;
	stepDeg: number;
	logo: number;
	apps: readonly App[];
};

// Os três anéis como aparecem na captura da TV, com os nomes em inglês.
export const RINGS: readonly [Ring, Ring, Ring] = [
	{
		name: "Streaming",
		radius: 726,
		stepDeg: 14.5,
		logo: 76,
		apps: [
			{ id: "disney", name: "Disney+", color: "#1c6bff" },
			{ id: "max", name: "Max", color: "#6344ff" },
			{ id: "netflix", name: "Netflix", color: "#e50914" },
			{ id: "primevideo", name: "Prime Video", color: "#00a8e1" },
			{ id: "appletv", name: "Apple TV", color: "#f2f5fa", darkInk: true },
		],
	},
	{
		name: "Anime, Music & Video",
		radius: 518,
		stepDeg: 19.5,
		logo: 68,
		apps: [
			{ id: "crunchyroll", name: "Crunchyroll", color: "#f47521" },
			{ id: "youtube", name: "YouTube", color: "#ff0033" },
			{ id: "spotify", name: "Spotify", color: "#1db954" },
			{ id: "moonlight", name: "Moonlight", color: "#3b82f6" },
		],
	},
	{
		name: "Inputs & Open apps",
		radius: 318,
		stepDeg: 27,
		logo: 60,
		apps: [
			{ id: "hdmi1", name: "HDMI 1", color: "#f59e0b", darkInk: true },
			{ id: "ps5", name: "PS5", color: "#006fcd" },
			{ id: "frame", name: "Gallery", color: "#d4a373", darkInk: true },
			{ id: "tasks", name: "Open apps", color: "#06b6d4" },
		],
	},
];

type Phase = "hidden" | "showing" | "shown" | "hiding";
type Spring = { value: number; velocity: number };

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const easeOutExpo = (t: number) =>
	t <= 0 ? 0 : t >= 1 ? 1 : 1 - 2 ** (-8.5 * t);
const easeOutCubic = (t: number) => 1 - (1 - clamp01(t)) ** 3;

// Euler semi-implícito em subpassos de 8 ms, como na TV: estável mesmo a 9 quadros por segundo.
function step(s: Spring, target: number, spec: SpringSpec, dt: number) {
	const settled = () =>
		Math.abs(s.value - target) < spec.pos && Math.abs(s.velocity) < spec.vel;
	if (!settled()) {
		const n = dt > 0.012 ? Math.ceil(dt / 0.008) : 1;
		const h = dt / n;
		for (let i = 0; i < n; i++) {
			s.velocity += (-spec.k * (s.value - target) - spec.c * s.velocity) * h;
			s.value += s.velocity * h;
		}
		if (!settled()) return true;
	}
	s.value = target;
	s.velocity = 0;
	return false;
}

export class Iris {
	phase: Phase = "hidden";
	ring = 0;
	/** O item em foco de cada anel. */
	readonly focus = RINGS.map((r) => Math.floor(r.apps.length / 2));
	readonly pill = { x: 0, y: 0 };

	private presence = 0;
	private title = 1;
	private firstFrame = false;
	private readonly turn: Spring[] = this.focus.map((value) => ({
		value,
		velocity: 0,
	}));
	private readonly emphasis: Spring[] = RINGS.map((_, r) => ({
		value: r === 0 ? 1 : 0,
		velocity: 0,
	}));
	private readonly px: Spring = { value: 0, velocity: 0 };
	private readonly py: Spring = { value: 0, velocity: 0 };

	/** `instant` pula toda animação (movimento reduzido); a TV tem o mesmo modo. */
	constructor(public instant = false) {
		this.snapPill();
	}

	get open() {
		return this.phase === "shown" || this.phase === "showing";
	}

	get app(): App {
		const { apps } = RINGS[this.ring] ?? RINGS[0];
		const app = apps[this.focus[this.ring] ?? 0];
		if (!app) throw new Error("iris: foco fora do anel");
		return app;
	}

	show() {
		if (this.open) return;
		this.phase = this.instant ? "shown" : "showing";
		this.presence = this.instant ? 1 : 0;
		this.firstFrame = true;
		this.snapPill();
	}

	hide() {
		if (!this.open) return;
		this.phase = this.instant ? "hidden" : "hiding";
		if (this.instant) this.presence = 0;
		this.firstFrame = true;
	}

	/** Some na hora, sem saída: pra repetir a abertura do zero. */
	vanish() {
		this.phase = "hidden";
		this.presence = 0;
	}

	/** Leva o foco a um item; devolve se ele mudou. Fora do anel, para na ponta. */
	select(ring: number, item: number) {
		const target = RINGS[ring];
		if (!target) return false;
		const next = Math.max(0, Math.min(target.apps.length - 1, item));
		if (ring === this.ring && next === this.focus[ring]) return false;
		this.ring = ring;
		this.focus[ring] = next;
		this.title = this.instant ? 1 : 0;
		if (this.instant) this.settle();
		return true;
	}

	moveItem(delta: 1 | -1) {
		return this.select(this.ring, (this.focus[this.ring] ?? 0) + delta);
	}

	moveRing(delta: 1 | -1) {
		const next = this.ring + delta;
		return this.select(next, this.focus[next] ?? 0);
	}

	/** Anda o tempo; devolve se ainda há algo se mexendo. */
	tick(seconds: number) {
		// Como na TV, um quadro longo não pula a coreografia: o primeiro vale 1/60 s, e os outros no máximo 50 ms.
		const dt = Math.min(Math.max(seconds, 0), this.firstFrame ? 0.017 : 0.05);
		this.firstFrame = false;

		if (this.phase === "showing") {
			this.presence += dt / SHOW_SECONDS;
			if (this.presence >= 1) {
				this.presence = 1;
				this.phase = "shown";
			}
		} else if (this.phase === "hiding") {
			this.presence -= dt / HIDE_SECONDS;
			if (this.presence <= 0) this.vanish();
		}

		let moving = false;
		this.turn.forEach((s, r) => {
			if (step(s, this.focus[r] ?? 0, RING_SPRING, dt)) moving = true;
		});
		this.emphasis.forEach((s, r) => {
			if (step(s, r === this.ring ? 1 : 0, WEIGHT_SPRING, dt)) moving = true;
		});

		if (this.phase === "shown") {
			const to = this.pillTarget();
			if (step(this.px, to.x, PILL_SPRING, dt)) moving = true;
			if (step(this.py, to.y, PILL_SPRING, dt)) moving = true;
			this.pill.x = this.px.value;
			this.pill.y = this.py.value;
		} else {
			this.snapPill();
		}

		if (this.title < 1) {
			this.title = Math.min(1, this.title + dt / TITLE_SECONDS);
			if (this.title < 1) moving = true;
		}
		return moving || this.phase === "showing" || this.phase === "hiding";
	}

	/** A presença do véu e dos fios dos anéis. */
	get veil() {
		return this.phase === "hiding"
			? this.presence ** 2
			: easeOutExpo(this.presence);
	}

	get blur() {
		return this.phase === "hiding"
			? this.presence ** 2
			: 1 - (1 - this.presence) ** 2;
	}

	get titleProgress() {
		return easeOutCubic(this.title);
	}

	ringWeight(r: number) {
		return clamp01(this.emphasis[r]?.value ?? 0);
	}

	/** De dentro pra fora: o anel menor sai primeiro. */
	ringPresence(r: number) {
		if (this.phase === "hiding") return this.presence ** 2;
		if (this.presence >= 1) return 1;
		return easeOutExpo((this.presence - (2 - r) * STAGGER) / (1 - 2 * STAGGER));
	}

	/** O texto da esquerda entra em três partes: categoria, nome, lista. */
	readout(part: 0 | 1 | 2) {
		if (this.phase === "hiding") return this.presence ** 2;
		const delay = 0.05 + part * 0.08;
		return easeOutExpo((this.presence - delay) / (1 - delay));
	}

	/** Onde o logo está e quão visível; `ink` diz o quanto a pílula o cobre. */
	item(
		r: number,
		i: number,
	): { x: number; y: number; alpha: number; ink: number } | null {
		const ring = RINGS[r];
		const rp = this.ringPresence(r);
		if (!ring || rp <= 0.005) return null;
		const d = i - (this.turn[r]?.value ?? 0);
		const deg = 45 + this.twist(rp) + d * ring.stepDeg;
		if (deg < 2 || deg > 88) return null;
		const { x, y } = this.at(ring.radius * this.spread(rp), deg);

		const near = clamp01(
			1 - Math.hypot(x - this.pill.x, y - this.pill.y) / (PILL * 0.48),
		);
		const ink = near * near * (3 - 2 * near);
		const dist = Math.abs(d);
		const active = Math.max(0.28, 0.72 - dist * 0.15) + 0.28 * ink;
		const idle = dist < 0.5 ? 0.3 : 0.18;
		let alpha = idle + (active - idle) * this.ringWeight(r);
		if (ink > 0.5) alpha = Math.max(alpha, 0.85 + 0.15 * ink);
		const edge = deg < 12 ? (deg - 2) / 10 : deg > 78 ? (88 - deg) / 10 : 1;
		return { x, y, alpha: clamp01(alpha * edge * rp), ink };
	}

	private spread(rp: number) {
		return this.phase === "hiding" ? 0.68 + 0.32 * rp : 0.42 + 0.58 * rp;
	}

	private twist(rp: number) {
		return this.phase === "hiding" ? -(1 - rp) * 10 : (1 - rp) * 24;
	}

	private at(radius: number, deg: number) {
		const rad = (deg * Math.PI) / 180;
		return {
			x: TV.width - Math.cos(rad) * radius,
			y: TV.height - Math.sin(rad) * radius,
		};
	}

	private pillTarget() {
		const rp = this.ringPresence(this.ring);
		const { radius } = RINGS[this.ring] ?? RINGS[0];
		return this.at(radius * this.spread(rp), 45 + this.twist(rp));
	}

	private snapPill() {
		const { x, y } = this.pillTarget();
		Object.assign(this.px, { value: x, velocity: 0 });
		Object.assign(this.py, { value: y, velocity: 0 });
		Object.assign(this.pill, { x, y });
	}

	private settle() {
		this.turn.forEach((s, r) => {
			Object.assign(s, { value: this.focus[r] ?? 0, velocity: 0 });
		});
		this.emphasis.forEach((s, r) => {
			Object.assign(s, { value: r === this.ring ? 1 : 0, velocity: 0 });
		});
		this.snapPill();
	}
}
