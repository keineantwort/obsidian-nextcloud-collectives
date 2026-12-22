// Orchestrates sync runs and conflict resolutions in the plugin: lock, dirty queue, run status, last state (architecture §7.1, §8).
// Obsidian-facing: shows notices and dialogs. The sync itself lives in src/sync/.
import { Notice } from 'obsidian';
import type { App } from 'obsidian';
import { createApiClients } from './api/clients';
import { normalizeServerUrl } from './api/connection';
import { obsidianRequest } from './api/obsidianRequest';
import type { WebdavClient } from './api/webdavClient';
import { versionStatus, type ServerVersion } from './api/versionCheck';
import type { Translator } from './i18n';
import { readPageId, toRemote } from './mapping/frontmatter';
import type { PageId } from './api/types';
import { collectivesWebUrl } from './mapping/links';
import type { LinkContext, LinkIndex } from './mapping/links';
import { pathKey } from './mapping/paths';
import { describeConnectionError } from './settings/connectionMessages';
import type { NcSettings } from './settings/types';
import { applyResolution, countConflicts, listConflicts, withCurrentPaths } from './sync/conflicts';
import type { ConflictChoice, ConflictEntry, ResolutionVault } from './sync/conflicts';
import { DirtyQueue, suppressingWriter } from './sync/dirtyQueue';
import { supplyHeadings } from './sync/headings';
import { createObsidianVault } from './sync/obsidianVault';
import type { PageTarget, SyncScope } from './sync/scopePlan';
import { SyncScheduler } from './sync/scheduler';
import type { AutoTrigger, ChangeKind, Timers } from './sync/scheduler';
import type { PageState, SyncState } from './sync/state';
import type { StateStore } from './sync/stateStore';
import { runSync } from './sync/syncRun';
import type { SyncRunOutcome } from './sync/syncRun';
import { openConflictModal } from './ui/conflictModal';
import type { ConflictModalSource } from './ui/conflictModal';
import { confirmProposals } from './ui/confirmModal';
import { confirmInitialSync } from './ui/initialSyncModal';
import { showSyncNotice } from './ui/showSyncNotice';
import type { LastRun } from './ui/statusBar';
import { describeSyncError, describeSyncOutcome } from './ui/syncNotices';
import type { SyncNoticeSpec } from './ui/syncNotices';
import { AuthError, ApiChangedError, ConfigError, NetworkError, NotFoundError, errorLogFields } from './util/errors';
import type { Logger } from './util/logger';

/** What the controller needs from the plugin. */
export interface ControllerHost {
	app: App;
	t: Translator;
	log: Logger;
	settings(): NcSettings;
	readPassword(): Promise<string | null>;
	stateStore(): StateStore;
	/** The run status or the open conflicts changed. */
	onStatusChange(): void;
}

/** Status the status bar shows. */
export interface SyncStatus {
	running: boolean;
	lastRun: LastRun;
	openConflicts: number;
}

/** Who asked for a run: the user (command, ribbon, conflict resolution) or one of the automatic triggers. */
type RunKind = 'manual' | AutoTrigger;

/** What a run covers (ADR 0041): the whole vault, or only the pages of the scope. */
export type RunBreadth = 'full' | SyncScope;

/** One sync request. Concurrent requests merge: manual beats automatic, full beats scoped, scopes unite. */
export interface RunRequest {
	kind: RunKind;
	breadth: RunBreadth;
}

/** The scope of an automatic change window: every dirty pathKey of the queue at run start (debounce, ADR 0041). */
const CHANGE_WINDOW: SyncScope = { queued: true, targets: [] };

/**
 * Combines two concurrent requests (architecture §7.1, ADR 0041): manual beats automatic, full beats scoped, and two
 * scopes are united (page sets and the change-window flag). Used for a running request and the queued re-run.
 */
export function mergeRunRequests(a: RunRequest, b: RunRequest): RunRequest {
	const kind = a.kind === 'manual' || b.kind === 'manual' ? 'manual' : a.kind;
	if (a.breadth === 'full' || b.breadth === 'full') return { kind, breadth: 'full' };
	return {
		kind,
		breadth: {
			queued: a.breadth.queued || b.breadth.queued,
			targets: unionTargets(a.breadth.targets, b.breadth.targets),
		},
	};
}

/** Union of the named pages, keeping one entry per page and dirty key. */
function unionTargets(a: readonly PageTarget[], b: readonly PageTarget[]): PageTarget[] {
	const seen = new Set<string>();
	const targets: PageTarget[] = [];
	for (const target of [...a, ...b]) {
		const id = `${String(target.pageId)}\u0000${target.key}`;
		if (seen.has(id)) continue;
		seen.add(id);
		targets.push(target);
	}
	return targets;
}

/** True when the request covers the full vault. A scoped request next to it becomes a full run (ADR 0041). */
function isWide(request: RunRequest | null): boolean {
	return request !== null && request.breadth === 'full';
}

/** Browser timers; the scheduler is Obsidian-free and takes them as a parameter. */
const windowTimers: Timers = {
	setTimeout: (fn, ms) => window.setTimeout(fn, ms),
	clearTimeout: (handle) => { window.clearTimeout(handle as number); },
	setInterval: (fn, ms) => window.setInterval(fn, ms),
	clearInterval: (handle) => { window.clearInterval(handle as number); },
};

/** Runs async tasks one after another: a task starts only after the tasks queued before it have finished. */
class SerialQueue {
	private tail: Promise<unknown> = Promise.resolve();

	run<T>(task: () => Promise<T>): Promise<T> {
		const result = this.tail.then(task);
		// The queue itself never rejects; the caller gets the error through `result`.
		this.tail = result.catch(() => undefined);
		return result;
	}
}

export class SyncController {
	/** Sync runs and conflict resolutions take turns here, so a resolution never changes the state during a run. */
	private readonly lock = new SerialQueue();
	/** Vault changes by the user since the last sync run; the input for pushing local changes (architecture §7.2). */
	readonly dirtyQueue = new DirtyQueue();
	/** True from a sync request until its run has finished. Requests in that time only set `rerun` (mutex, architecture §7.1). */
	private syncRequested = false;
	/** The request being processed (running, or waiting in the lock); requests arriving now only set `rerun`. */
	private active: RunRequest | null = null;
	/** A trigger came in during a run: one more request follows. Concurrent ones merge (manual beats automatic). */
	private rerun: RunRequest | null = null;
	/** After a login failure automatic runs stop until the user runs a sync or changes the settings (architecture §12). */
	private paused = false;
	/** Server versions already warned about in this session. */
	private readonly warnedVersions = new Set<string>();
	/** Last automatic notice; the same text is not shown again until something else happened. */
	private lastAutoNotice: string | null = null;
	/** Keys that the running sync took from the dirty queue; they go back if the run does not finish cleanly. */
	private takenDirty = new Set<string>();
	private readonly scheduler = new SyncScheduler((trigger, breadth) => {
		void this.request(trigger, breadth === 'full' ? 'full' : CHANGE_WINDOW);
	}, windowTimers);
	private running = false;
	private lastRun: LastRun = null;
	/** Pages with an open conflict (architecture §4); the status bar shows this number. */
	private openConflicts = 0;
	/** State as last loaded or written; the conflict list is built from it. */
	private lastState: SyncState | null = null;
	/** Page index of the last sync pass: conflict texts and hashes convert links like the sync (architecture §9). */
	private lastLinks: LinkIndex | null = null;
	/** pathKey → the nc_page_id the last sync read from that file's text, with the mtime it read it at. */
	private lastFileIds = new Map<string, { pageId: PageId; mtime: number }>();

	constructor(private readonly host: ControllerHost) {}

	status(): SyncStatus {
		return { running: this.running, lastRun: this.lastRun, openConflicts: this.openConflicts };
	}

	/** Runs a sync from the UI (command or ribbon) and shows the outcome as notice. */
	runFromUi(): Promise<void> {
		return this.request('manual');
	}

	/**
	 * The command "Sync current page": a scoped run for the active synced note, or a localised hint without a run
	 * (ADR 0041). A note of an open conflict points at the conflict dialog instead.
	 */
	async runPageFromUi(path: string): Promise<void> {
		const known = this.pageOf(path);
		if (known === undefined) {
			showSyncNotice({ lines: [this.host.t('sync.pageNotSynced')], level: 'info' });
			return;
		}
		if (known.status !== 'synced') {
			showSyncNotice({ lines: [this.host.t('sync.conflictHint')], level: 'info' });
			return;
		}
		await this.request('manual', { queued: false, targets: [{ pageId: known.pageId, key: pathKey(path) }] });
	}

	/** True when the note is linked to a page of the sync state — the target the "Open in Collectives" menu entry needs. */
	hasKnownPage(path: string): boolean {
		return this.knownPage(path) !== undefined;
	}

	/**
	 * The command "Open current page in Collectives": the browser shows the page of the note (architecture §11). Neither a
	 * sync run nor any state change; a note without a known page gets a hint. `open` performs the browser call in main.ts.
	 */
	async openPageInCollectives(path: string, open: (url: string) => void): Promise<void> {
		const { t, log } = this.host;
		const page = await this.fileKnownPage(path);
		if (page === undefined) {
			showSyncNotice({ lines: [t('open.unknownTarget')], level: 'info' });
			return;
		}
		let serverUrl: string;
		try {
			serverUrl = normalizeServerUrl(this.host.settings().serverUrl);
		} catch (err) {
			showSyncNotice({ lines: [t('open.failed', { reason: describeConnectionError(err, t, 'sync.error.unknown') })], level: 'error' });
			return;
		}
		// The page IDs of the state belong to the server they were synced with; a changed address is answered with a sync.
		if (this.lastState?.serverUrl !== serverUrl) {
			showSyncNotice({ lines: [t('open.serverChanged')], level: 'warning' });
			return;
		}
		const appPassword = await this.host.readPassword();
		if (appPassword === null || appPassword === '') {
			showSyncNotice({ lines: [t('open.noPassword')], level: 'warning' });
			return;
		}
		try {
			const collectives = createApiClients({
				baseUrl: serverUrl,
				username: this.host.settings().username.trim(),
				appPassword,
				request: obsidianRequest,
				retry: true,
			}).collectives;
			const collective = (await collectives.listCollectives()).find((entry) => entry.id === page.collectiveId);
			if (collective === undefined) {
				showSyncNotice({ lines: [t('open.unknownTarget')], level: 'info' });
				return;
			}
			const landing = page.parentId === 0;
			const target = landing
				? undefined
				: { slug: (await collectives.getPage(page.collectiveId, page.pageId)).slug, id: page.pageId };
			open(collectivesWebUrl(serverUrl, { slug: collective.slug, id: collective.id }, target));
		} catch (err) {
			// A deleted page or a missing collective is the same unknown target as a missing id; reachability is an error.
			if (err instanceof NotFoundError) {
				showSyncNotice({ lines: [t('open.unknownTarget')], level: 'info' });
				return;
			}
			log.warn('Open in Collectives failed', errorLogFields(err));
			showSyncNotice({ lines: [t('open.failed', { reason: describeConnectionError(err, t, 'sync.error.unknown') })], level: 'error' });
		}
	}

	/**
	 * Asks for a run. A request while one is queued or running does not start a second run: it is merged into the
	 * re-run request (manual beats automatic, full beats scoped, scopes unite; ADR 0041).
	 */
	private request(kind: RunKind, breadth: RunBreadth = 'full'): Promise<void> {
		if (kind !== 'manual' && this.paused) return Promise.resolve();
		let incoming: RunRequest = { kind, breadth };
		if (this.syncRequested) {
			// A scoped request next to a full run becomes a full run: the running pass may already have taken its
			// dirty keys (ADR 0041).
			if (incoming.breadth !== 'full' && (isWide(this.active) || isWide(this.rerun))) incoming = { ...incoming, breadth: 'full' };
			this.queueRerun(incoming);
			if (kind === 'manual') showSyncNotice({ lines: [this.host.t('sync.rerunQueued')], level: 'info' });
			return Promise.resolve();
		}
		this.syncRequested = true;
		this.active = incoming;
		return this.lock.run(() => this.runLoop(incoming)).finally(() => {
			this.syncRequested = false;
			this.active = null;
		});
	}

	/** Merges a request into the pending re-run (architecture §7.1). */
	private queueRerun(request: RunRequest): void {
		this.rerun = this.rerun === null ? request : mergeRunRequests(this.rerun, request);
	}

	/** The pending re-run request, and the flag is cleared for the next one. */
	private takeRerun(): RunRequest | null {
		const request = this.rerun;
		this.rerun = null;
		return request;
	}

	private async runLoop(first: RunRequest): Promise<void> {
		// A request that came in while this run was still queued merges with it (manual beats automatic).
		const pending = this.takeRerun();
		let next: RunRequest | null = pending === null ? first : mergeRunRequests(first, pending);
		while (next !== null) {
			this.active = next;
			await this.runOnce(next);
			next = this.takeRerun();
			if (next !== null && next.kind !== 'manual' && this.paused) next = null;
		}
	}

	/** Arms the automatic triggers once the layout is ready. */
	startAutomation(): void {
		this.applySettings();
		this.scheduler.start();
	}

	stopAutomation(): void {
		this.scheduler.stop();
	}

	/** Settings changed: new timer values, and a login problem may be fixed now. */
	settingsChanged(): void {
		this.paused = false;
		this.lastAutoNotice = null;
		this.applySettings();
	}

	private applySettings(): void {
		const { syncIntervalMinutes, syncOnStartup, syncOnSave, syncOnForeground, syncOnSaveDebounceSec } = this.host.settings();
		this.scheduler.configure({ intervalMinutes: syncIntervalMinutes, syncOnStartup, syncOnSave, syncOnForeground, debounceSec: syncOnSaveDebounceSec });
	}

	/** A synced note was changed, created, renamed or deleted by the user. */
	noteUserChange(kind: ChangeKind): void { this.scheduler.noteChanged(kind); }

	/** The app became visible again (mobile: the user came back). */
	noteForeground(): void { this.scheduler.noteForeground(); }

	/** Reads the saved state once, so the status bar shows the open conflicts from the start. Errors are ignored. */
	async loadInitialState(): Promise<void> {
		await this.lock.run(() => this.refreshState());
		this.host.onStatusChange();
	}

	/**
	 * One sync run, called under the lock: shows progress and the outcome, and keeps the status and state current.
	 * An automatic run is quiet: no progress notice, no dialogs (questions wait for a manual run), and only news is shown.
	 */
	private async runOnce(request: RunRequest): Promise<void> {
		const { app, t, log } = this.host;
		const manual = request.kind === 'manual';
		this.running = true;
		this.takenDirty = new Set<string>();
		let questionsDeferred = false;
		this.host.onStatusChange();
		let progress: Notice | null = manual ? new Notice(t('sync.running'), 0) : null;
		const hideProgress = (): void => {
			progress?.hide();
			progress = null;
		};
		/** Shows a dialog: the "running" notice must not stay behind it. */
		const ask = async <T>(dialog: () => Promise<T>): Promise<T> => {
			hideProgress();
			const answer = await dialog();
			progress = new Notice(t('sync.running'), 0);
			return answer;
		};
		try {
			const outcome = await runSync({
				settings: this.host.settings(),
				readPassword: () => this.host.readPassword(),
				request: obsidianRequest,
				vault: suppressingWriter(createObsidianVault(app), this.dirtyQueue),
				// Without `keys` the run takes the whole queue, with `keys` only the keys of its scope (ADR 0041).
				dirty: (keys) => {
					const taken = keys === undefined ? this.dirtyQueue.drain() : this.dirtyQueue.take(keys);
					for (const key of taken) this.takenDirty.add(key);
					return taken;
				},
				scope: request.breadth === 'full' ? undefined : request.breadth,
				stateStore: this.host.stateStore(),
				t,
				log,
				onServerVersion: (version) => { this.noteServerVersion(version); },
				onLinks: (links) => {
					this.lastLinks = links;
				},
				onLocalIds: (ids) => {
					this.lastFileIds = new Map(ids);
				},
				// An automatic run never opens a dialog: it cancels the initial sync and defers all questions.
				confirmInitialSync: () => (manual ? ask(() => confirmInitialSync(app, t)) : Promise.resolve(false)),
				confirm: (proposals) => {
					if (manual) return ask(() => confirmProposals(app, t, proposals));
					questionsDeferred = true;
					return Promise.resolve(new Map());
				},
			});
			hideProgress();
			this.recordOutcome(outcome);
			if (outcome.kind === 'done' && outcome.result.failed === 0) this.paused = false;
			if (outcome.kind === 'escalated') {
				// Nothing of the scoped plan ran (ADR 0041); the full run takes over. Manual keeps its dialogs.
				this.queueRerun({ kind: request.kind, breadth: 'full' });
			}
			if (outcome.kind !== 'done' || outcome.result.failed > 0) this.dirtyQueue.requeue(this.takenDirty);
			const notice = describeSyncOutcome(outcome, t);
			if (manual) {
				showSyncNotice(notice);
				this.lastAutoNotice = null;
			} else {
				if (outcome.kind === 'cancelled') {
					// The first sync of a vault with notes needs the user's decision; tell them once.
					this.showAutoNotice({ lines: [t('sync.auto.initialPending')], level: 'warning' });
					return;
				}
				if (questionsDeferred) {
					notice.lines.push(t('sync.auto.questionsPending'));
					notice.level = notice.level === 'error' ? 'error' : 'warning';
				}
				this.showAutoNotice(notice);
			}
		} catch (err) {
			hideProgress();
			this.lastRun = { kind: 'failed', at: Date.now() };
			this.dirtyQueue.requeue(this.takenDirty);
			// Log only the error class and the cleaned server detail, never the message (may contain URLs).
			log.error('Sync failed', errorLogFields(err));
			if (manual) {
				showSyncNotice(describeSyncError(err, t));
			} else {
				this.handleAutoError(err);
			}
		} finally {
			hideProgress();
			this.running = false;
			await this.refreshState();
			this.host.onStatusChange();
		}
	}

	/** Version check (architecture §12): logged every run, shown at most once per session and version. */
	private noteServerVersion(version: ServerVersion): void {
		const status = versionStatus(version);
		this.host.log.info('Nextcloud version', { version: version.string, tested: status === 'tested' });
		if (status === 'tested' || this.warnedVersions.has(version.string)) return;
		this.warnedVersions.add(version.string);
		showSyncNotice({ lines: [this.host.t('sync.versionUntested', { version: version.string })], level: 'warning' });
	}

	/** An automatic notice: only warnings and errors, and the same text only once in a row. */
	private showAutoNotice(notice: SyncNoticeSpec): void {
		if (notice.level === 'info') {
			this.lastAutoNotice = null;
			return;
		}
		const key = notice.lines.join('\n');
		if (key === this.lastAutoNotice) return;
		this.lastAutoNotice = key;
		showSyncNotice(notice);
	}

	/**
	 * An automatic run failed. No connection is normal on a phone and stays quiet; a missing configuration too.
	 * Rejected credentials or an unknown API stop the automatic runs until the user acts.
	 */
	private handleAutoError(err: unknown): void {
		if (err instanceof NetworkError || err instanceof ConfigError) return;
		if (err instanceof AuthError || err instanceof ApiChangedError) this.paused = true;
		this.showAutoNotice(describeSyncError(err, this.host.t));
	}

	/** Last run after a run. A cancelled or escalated run changes nothing (architecture §7.2). The conflict count comes from the state. */
	private recordOutcome(outcome: SyncRunOutcome): void {
		if (outcome.kind === 'cancelled' || outcome.kind === 'escalated') return;
		if (outcome.kind === 'done') {
			this.lastRun = { kind: 'success', at: Date.now() };
			return;
		}
		this.lastRun = { kind: 'failed', at: Date.now() };
	}

	/** Reloads lastState. A failed read keeps the previous value; the next run or resolution loads the state again. */
	private async refreshState(): Promise<void> {
		try {
			this.setLastState(await this.host.stateStore().load());
		} catch {
			// Nothing to show from a failed read; the state is loaded again on the next run or resolution.
		}
	}

	/** The only place that assigns lastState: the open conflict count is always derived from it. */
	private setLastState(state: SyncState | null): void {
		this.lastState = state;
		this.openConflicts = state === null ? 0 : countConflicts(state);
	}

	/** Opens the conflict list, or tells the user that there is none. */
	showConflicts(): void {
		if (this.conflictEntries().length === 0) {
			showSyncNotice({ lines: [this.host.t('conflicts.none')], level: 'info' });
			return;
		}
		openConflictModal(this.host.app, this.host.t, this.conflictSource());
	}

	/** Open conflicts with the current local paths: a page renamed by the user keeps its nc_page_id under the new name. */
	private conflictEntries(): ConflictEntry[] {
		if (this.lastState === null) return [];
		const vault = createObsidianVault(this.host.app);
		const files = vault.listFiles().map((file) => ({ path: file.path, pageId: vault.cachedPageId(file.path) ?? null }));
		return withCurrentPaths(listConflicts(this.lastState), files);
	}

	private conflictSource(): ConflictModalSource {
		return {
			entries: () => this.conflictEntries(),
			loadTexts: (entry) => this.loadConflictTexts(entry),
			resolve: (entry, choice) => this.resolveConflict(entry, choice),
		};
	}

	/**
	 * Local and remote text in canonical remote format. The local text is null if the local file is not in the vault,
	 * the remote is null if the conflict copy is not in the vault. Supplied like the sync hashes them, so the dialog
	 * shows the same spelling the sync works with (architecture §9).
	 */
	private async loadConflictTexts(entry: ConflictEntry): Promise<{ local: string | null; remote: string | null }> {
		const vault = createObsidianVault(this.host.app);
		const links = this.linkContext(entry.pageId);
		const supply = { vault, webdav: this.webdavForHeadings(), log: this.host.log };
		let local: string | null = null;
		if (vault.exists(entry.localPath)) {
			const text = await vault.read(entry.localPath);
			await supplyHeadings(text, 'local', links, supply);
			local = toRemote(text, links);
		}
		const copy = entry.conflictPath;
		if (copy === null || !vault.exists(copy)) return { local, remote: null };
		const copyText = await vault.read(copy);
		await supplyHeadings(copyText, 'local', links, supply);
		return { local, remote: toRemote(copyText, links) };
	}

	/**
	 * Applies a conflict choice, then runs a sync. The change waits for a running sync (lock).
	 * Resolves true if the choice was applied, false if the entry was no longer open; rejects only if applying failed.
	 */
	private async resolveConflict(entry: ConflictEntry, choice: ConflictChoice): Promise<boolean> {
		const applied = await this.lock.run(() => this.applyChoice(entry, choice));
		if (applied) await this.runFromUi();
		return applied;
	}

	/** Under the lock: loads the state, applies the choice, saves the state and updates the conflict count. */
	private async applyChoice(entry: ConflictEntry, choice: ConflictChoice): Promise<boolean> {
		// Hashes of notes with links need the page index of a sync pass: without one (just started), a sync comes first.
		if (this.lastLinks === null) await this.runOnce({ kind: 'manual', breadth: 'full' });
		if (this.lastLinks === null) throw new Error('page index unavailable');
		const store = this.host.stateStore();
		const state = await store.load();
		if (state === null) return false;
		const applied = await applyResolution({ vault: this.resolutionVault(), state, log: this.host.log, links: this.lastLinks ?? undefined, webdav: this.webdavForHeadings() }, entry.pageId, choice, {
			localPath: entry.localPath,
			expectedConflictPath: entry.conflictPath,
			expectedBaseHash: entry.baseHash,
		});
		if (!applied) return false;
		await store.save(state);
		this.setLastState(state);
		this.host.onStatusChange();
		return true;
	}

	/**
	 * WebDAV for the heading texts of link targets without a note, created on the first request that needs one (a target
	 * whose note can be read never touches the network). A failed connection leaves the headings unknown; that is logged,
	 * and the sync after the choice reports the difference again instead of hiding it.
	 */
	private webdavForHeadings(): Pick<WebdavClient, 'get'> {
		let client: Promise<Pick<WebdavClient, 'get'> | undefined> | null = null;
		return {
			get: async (path: string) => {
				client ??= this.createWebdav();
				const real = await client;
				if (real === undefined) throw new Error('no connection for heading texts');
				return real.get(path);
			},
		};
	}

	/** The same WebDAV client the sync runs use, or undefined when there is no usable connection (logged). */
	private async createWebdav(): Promise<Pick<WebdavClient, 'get'> | undefined> {
		try {
			const settings = this.host.settings();
			const appPassword = await this.host.readPassword();
			if (appPassword === null || appPassword === '') return undefined;
			const options = {
				baseUrl: normalizeServerUrl(settings.serverUrl),
				username: settings.username.trim(),
				appPassword,
				request: obsidianRequest,
				retry: true,
			};
			const userId = await createApiClients(options).collectives.getCurrentUserId();
			return createApiClients(options, userId).webdav;
		} catch (err) {
			this.host.log.warn('WebDAV for the headings of link targets is unavailable', errorLogFields(err));
			return undefined;
		}
	}

	/**
	 * The state page of a note: by its nc_page_id, or by its path where the file is not linked (a collision keeps the
	 * user's file at the occupied path). Used by "Sync current page" and to check the parent page of a new sub-page.
	 */
	pageOf(path: string): PageState | undefined {
		const pages = this.lastState?.pages;
		if (pages === undefined) return undefined;
		const vault = createObsidianVault(this.host.app);
		const pageId = vault.cachedPageId(path);
		const linked = pageId === null || pageId === undefined ? undefined : pages[String(pageId)];
		if (linked !== undefined) return linked;
		return Object.values(pages).find((page) => pathKey(page.localPath) === pathKey(path));
	}

	/**
	 * The state page a note is linked to by its nc_page_id: the target of the "Open current page in Collectives" menu
	 * entry, without the path fallback of `pageOf`. A note without an id, with an unknown id or a collision note gets
	 * none. The id must belong to the current document: the metadata cache first, and where it has nothing (not indexed
	 * yet) the id the last sync read from this file's text there – only while the file is still that of that reading
	 * (its mtime). An indexed note without a usable id, a missing file, a change or a replacement never falls back to
	 * an older id (PLA-100: no path substitution).
	 */
	private knownPage(path: string): PageState | undefined {
		const pages = this.lastState?.pages;
		if (pages === undefined) return undefined;
		const vault = createObsidianVault(this.host.app);
		const cached = vault.cachedPageId(path);
		if (cached !== undefined) return cached === null ? undefined : pages[String(cached)];
		const evidence = this.lastFileIds.get(pathKey(path));
		if (evidence === undefined || vault.mtime(path) !== evidence.mtime) return undefined;
		return pages[String(evidence.pageId)];
	}

	/**
	 * The state page of a note for the open command: the nc_page_id of the current document, read from its actual
	 * frontmatter through the vault. The cache alone is no proof here – it can still carry an id the file no longer has.
	 */
	private async fileKnownPage(path: string): Promise<PageState | undefined> {
		const pages = this.lastState?.pages;
		if (pages === undefined) return undefined;
		let text: string;
		try {
			text = await createObsidianVault(this.host.app).read(path);
		} catch {
			return undefined;
		}
		const pageId = readPageId(text);
		return pageId === null ? undefined : pages[String(pageId)];
	}

	private linkContext(pageId: PageId): LinkContext | undefined {
		return this.lastLinks === null ? undefined : { index: this.lastLinks, sourceId: pageId };
	}

	/** Vault access for a conflict choice: notes through the vault API, the trash through the file manager. */
	private resolutionVault(): ResolutionVault {
		const { app } = this.host;
		const vault = createObsidianVault(app);
		return {
			read: (path) => vault.read(path),
			process: (path, fn) => vault.process(path, fn),
			exists: (path) => vault.exists(path),
			trash: async (path) => {
				const file = app.vault.getFileByPath(path);
				if (file !== null) await app.fileManager.trashFile(file);
			},
		};
	}
}
