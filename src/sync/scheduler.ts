// Automatic sync triggers (architecture §7.1): start, interval, debounce after saving, foreground. Obsidian-free; timers are injected.
// The scheduler only decides when to ask for a run; the controller serializes the runs (mutex with re-run flag).

export type AutoTrigger = 'startup' | 'interval' | 'save' | 'foreground';

/** How wide an automatic request is (ADR 0039): 'queued' = only the pages changed in the debounce window, 'full' = the whole vault. */
export type AutoBreadth = 'full' | 'queued';

/** What a vault event was: text edits stay scoped, create/rename/delete need the full run (ADR 0039). */
export type ChangeKind = 'modify' | 'structure';

export interface SchedulerConfig {
	/** Minutes between runs; 0 = no interval. */
	intervalMinutes: number;
	syncOnStartup: boolean;
	syncOnSave: boolean;
	syncOnForeground: boolean;
	/** Seconds after the last change before a run starts. */
	debounceSec: number;
}

export interface Timers {
	setTimeout(fn: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
	setInterval(fn: () => void, ms: number): unknown;
	clearInterval(handle: unknown): void;
}

/** A foreground event within this time after the last automatic request is ignored (mobile OSes fire it often). */
export const FOREGROUND_MIN_GAP_MS = 30_000;

/** Pause between the ready layout and the startup sync: Obsidian is busy indexing then (mobile first of all). */
export const STARTUP_DELAY_MS = 2000;

export class SyncScheduler {
	private config: SchedulerConfig | null = null;
	private interval: unknown = null;
	private debounce: unknown = null;
	private debounceStructure = false;
	private startup: unknown = null;
	private lastRequestAt = Number.NEGATIVE_INFINITY;
	private started = false;

	constructor(
		private readonly request: (trigger: AutoTrigger, breadth: AutoBreadth) => void,
		private readonly timers: Timers,
		private readonly now: () => number = () => Date.now(),
	) {}

	/** Applies new settings: restarts the interval and drops a pending debounce that is no longer wanted. */
	configure(config: SchedulerConfig): void {
		this.config = config;
		this.clearInterval();
		if (!this.started) return;
		if (config.intervalMinutes > 0) {
			this.interval = this.timers.setInterval(() => { this.fire('interval'); }, config.intervalMinutes * 60_000);
		}
		if (!config.syncOnSave) this.clearDebounce();
	}

	/** Called once the layout is ready: arms the interval and runs the startup sync if wanted. */
	start(): void {
		this.started = true;
		if (this.config === null) return;
		this.configure(this.config);
		if (this.config.syncOnStartup) {
			this.startup = this.timers.setTimeout(() => {
				this.startup = null;
				this.fire('startup');
			}, STARTUP_DELAY_MS);
		}
	}

	/** A synced note changed: the run starts after the quiet period; every further change restarts it. */
	noteChanged(kind: ChangeKind): void {
		if (!this.started || this.config === null || !this.config.syncOnSave) return;
		this.clearTimer();
		// One create/rename/delete in the window is enough: the run covers the full vault (ADR 0039).
		if (kind === 'structure') this.debounceStructure = true;
		this.debounce = this.timers.setTimeout(() => {
			this.debounce = null;
			const structure = this.debounceStructure;
			this.debounceStructure = false;
			this.fire('save', structure ? 'full' : 'queued');
		}, this.config.debounceSec * 1000);
	}

	/** The app came to the foreground again. */
	noteForeground(): void {
		if (!this.started || this.config === null || !this.config.syncOnForeground) return;
		if (this.now() - this.lastRequestAt < FOREGROUND_MIN_GAP_MS) return;
		this.fire('foreground');
	}

	stop(): void {
		this.started = false;
		this.clearInterval();
		this.clearDebounce();
		if (this.startup !== null) this.timers.clearTimeout(this.startup);
		this.startup = null;
	}

	private fire(trigger: AutoTrigger, breadth: AutoBreadth = 'full'): void {
		this.lastRequestAt = this.now();
		this.request(trigger, breadth);
	}

	private clearInterval(): void {
		if (this.interval !== null) this.timers.clearInterval(this.interval);
		this.interval = null;
	}

	private clearTimer(): void {
		if (this.debounce !== null) this.timers.clearTimeout(this.debounce);
		this.debounce = null;
	}

	/** Drops a pending debounce and its window: used where an open window must not reach the next one. */
	private clearDebounce(): void {
		this.clearTimer();
		this.debounceStructure = false;
	}
}
