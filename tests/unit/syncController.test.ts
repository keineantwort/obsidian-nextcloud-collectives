import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { asCollectiveId, asPageId } from '../../src/api/types';
import { createTranslator } from '../../src/i18n';
import { STARTUP_DELAY_MS } from '../../src/sync/scheduler';
import { DEFAULT_SETTINGS } from '../../src/settings/types';
import type { NcSettings } from '../../src/settings/types';
import type { SyncRunDeps } from '../../src/sync/syncRun';
import type { SyncRunOutcome } from '../../src/sync/types';
import { emptyResult } from '../../src/sync/types';
import type { PageState, SyncState } from '../../src/sync/state';
import type { SyncNoticeSpec } from '../../src/ui/syncNotices';
import { AuthError, ConfigError, NetworkError } from '../../src/util/errors';
import { Logger } from '../../src/util/logger';

const runSyncMock = vi.hoisted(() => vi.fn());
const shown = vi.hoisted(() => ({ notices: [] as unknown[] }));
const dialogs = vi.hoisted(() => ({ confirm: vi.fn(), initial: vi.fn() }));

vi.mock('../../src/sync/syncRun', () => ({ runSync: runSyncMock }));
vi.mock('../../src/sync/obsidianVault', () => ({ createObsidianVault: () => ({ cachedPageId: () => undefined, listFiles: () => [] }) }));
vi.mock('../../src/ui/showSyncNotice', () => ({ showSyncNotice: (spec: unknown) => { shown.notices.push(spec); } }));
vi.mock('../../src/ui/confirmModal', () => ({ confirmProposals: dialogs.confirm }));
vi.mock('../../src/ui/initialSyncModal', () => ({ confirmInitialSync: dialogs.initial }));
vi.mock('../../src/ui/conflictModal', () => ({ openConflictModal: vi.fn() }));

// Imported after the mocks are registered.
const { SyncController } = await import('../../src/syncController');

const t = createTranslator('en');
const done = (over: Partial<ReturnType<typeof emptyResult>> = {}): SyncRunOutcome => ({
	kind: 'done', result: { ...emptyResult(), ...over }, skips: [], openConflicts: 0, pages: 3,
});

/** A run that the test finishes by hand. */
function gate() {
	let release: (outcome: SyncRunOutcome) => void = () => undefined;
	let fail: (err: unknown) => void = () => undefined;
	const promise = new Promise<SyncRunOutcome>((resolve, reject) => { release = resolve; fail = reject; });
	return { promise, release, fail };
}

function setup(settings: Partial<NcSettings> = {}, initial: SyncState | null = null) {
	const current: NcSettings = { ...DEFAULT_SETTINGS, syncIntervalMinutes: 0, syncOnStartup: false, ...settings };
	const state = { load: vi.fn().mockResolvedValue(initial), save: vi.fn() };
	const controller = new SyncController({
		app: { workspace: {} } as unknown as App,
		t,
		log: new Logger(),
		settings: () => current,
		readPassword: () => Promise.resolve('pw'),
		stateStore: () => state as never,
		onStatusChange: () => undefined,
	});
	return { controller, current };
}

const texts = (): string[] => shown.notices.map((n) => (n as SyncNoticeSpec).lines.join(' | '));

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('window', globalThis);
	runSyncMock.mockReset();
	dialogs.confirm.mockReset();
	dialogs.initial.mockReset();
	shown.notices = [];
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('SyncController: mutex with re-run flag', () => {
	it('runs once more after the current run when triggers came in meanwhile', async () => {
		const first = gate();
		runSyncMock.mockReturnValueOnce(first.promise).mockResolvedValue(done());
		const { controller } = setup();

		const running = controller.runFromUi();
		await vi.advanceTimersByTimeAsync(0);
		void controller.runFromUi();
		void controller.runFromUi();
		expect(runSyncMock).toHaveBeenCalledTimes(1);

		first.release(done());
		await running;

		expect(runSyncMock).toHaveBeenCalledTimes(2);
	});

	it('tells the user that a second manual request waits', async () => {
		const first = gate();
		runSyncMock.mockReturnValueOnce(first.promise).mockResolvedValue(done());
		const { controller } = setup();
		const running = controller.runFromUi();
		await vi.advanceTimersByTimeAsync(0);

		void controller.runFromUi();
		first.release(done());
		await running;

		expect(texts()).toContain(t('sync.rerunQueued'));
	});

	it('never runs two syncs at the same time', async () => {
		let active = 0;
		let maxActive = 0;
		runSyncMock.mockImplementation(async () => {
			active++;
			maxActive = Math.max(maxActive, active);
			await Promise.resolve();
			active--;
			return done();
		});
		const { controller } = setup();

		const runs = [controller.runFromUi(), controller.runFromUi(), controller.runFromUi()];
		await Promise.all(runs);
		await vi.advanceTimersByTimeAsync(0);

		expect(maxActive).toBe(1);
	});

	it('runs a request that comes after a finished run', async () => {
		runSyncMock.mockResolvedValue(done());
		const { controller } = setup();
		await controller.runFromUi();
		await controller.runFromUi();
		expect(runSyncMock).toHaveBeenCalledTimes(2);
	});
});

describe('SyncController: automatic runs', () => {
	const auto = async (controller: InstanceType<typeof SyncController>): Promise<void> => {
		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(10_000);
	};

	it('starts a run after the quiet period following a change', async () => {
		runSyncMock.mockResolvedValue(done());
		const { controller } = setup();
		controller.startAutomation();

		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(9_999);
		expect(runSyncMock).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);

		expect(runSyncMock).toHaveBeenCalledTimes(1);
	});

	it('runs on startup when the setting is on', async () => {
		runSyncMock.mockResolvedValue(done());
		const { controller } = setup({ syncOnStartup: true });
		controller.startAutomation();
		await vi.advanceTimersByTimeAsync(STARTUP_DELAY_MS);
		expect(runSyncMock).toHaveBeenCalledTimes(1);
	});

	it('stays quiet when nothing needs attention', async () => {
		runSyncMock.mockResolvedValue(done({ pushed: 2 }));
		const { controller } = setup();
		controller.startAutomation();
		await auto(controller);
		expect(shown.notices).toEqual([]);
	});

	it('shows a warning once and not again for the same text', async () => {
		runSyncMock.mockResolvedValue(done({ conflicts: 1 }));
		const { controller } = setup();
		controller.startAutomation();

		await auto(controller);
		await auto(controller);

		expect(shown.notices).toHaveLength(1);
		expect((shown.notices[0] as SyncNoticeSpec).level).toBe('warning');
	});

	it('shows a repeated warning again after a quiet run in between', async () => {
		runSyncMock.mockResolvedValueOnce(done({ conflicts: 1 })).mockResolvedValueOnce(done()).mockResolvedValueOnce(done({ conflicts: 1 }));
		const { controller } = setup();
		controller.startAutomation();

		await auto(controller);
		await auto(controller);
		await auto(controller);

		expect(shown.notices).toHaveLength(2);
	});

	it('opens no dialog and defers the questions, with a hint', async () => {
		runSyncMock.mockImplementation(async (deps: SyncRunDeps) => {
			expect(await deps.confirmInitialSync()).toBe(false);
			const answers = await deps.confirm([{ id: 'x' } as never]);
			expect(answers.size).toBe(0);
			return done();
		});
		const { controller } = setup();
		controller.startAutomation();

		await auto(controller);

		expect(dialogs.confirm).not.toHaveBeenCalled();
		expect(dialogs.initial).not.toHaveBeenCalled();
		expect(texts()).toEqual([expect.stringContaining(t('sync.auto.questionsPending'))]);
	});

	it('a manual run opens the dialogs', async () => {
		dialogs.confirm.mockResolvedValue(new Map());
		runSyncMock.mockImplementation(async (deps: SyncRunDeps) => {
			await deps.confirm([{ id: 'x' } as never]);
			return done();
		});
		const { controller } = setup();
		await controller.runFromUi();
		expect(dialogs.confirm).toHaveBeenCalledTimes(1);
	});

	it('tells once that the first sync of the vault must be started by hand, and opens no dialog', async () => {
		runSyncMock.mockResolvedValue({ kind: 'cancelled' });
		const { controller } = setup();
		controller.startAutomation();

		await auto(controller);
		await auto(controller);

		expect(texts()).toEqual([t('sync.auto.initialPending')]);
		expect(dialogs.initial).not.toHaveBeenCalled();
	});

	it('stays quiet without a network and keeps running', async () => {
		runSyncMock.mockRejectedValue(new NetworkError('offline'));
		const { controller } = setup();
		controller.startAutomation();
		await auto(controller);
		await auto(controller);
		expect(shown.notices).toEqual([]);
		expect(runSyncMock).toHaveBeenCalledTimes(2);
	});

	it('stays quiet without configuration', async () => {
		runSyncMock.mockRejectedValue(new ConfigError('appPassword', 'missing'));
		const { controller } = setup();
		controller.startAutomation();
		await auto(controller);
		expect(shown.notices).toEqual([]);
	});

	it('pauses after rejected credentials, shows one error, and resumes after a settings change', async () => {
		runSyncMock.mockRejectedValue(new AuthError(401));
		const { controller } = setup();
		controller.startAutomation();

		await auto(controller);
		await auto(controller);
		expect(runSyncMock).toHaveBeenCalledTimes(1);
		expect(shown.notices).toHaveLength(1);
		expect((shown.notices[0] as SyncNoticeSpec).level).toBe('error');

		runSyncMock.mockResolvedValue(done());
		controller.settingsChanged();
		await auto(controller);
		expect(runSyncMock).toHaveBeenCalledTimes(2);
	});

	it('a manual run works while paused and ends the pause when it succeeds', async () => {
		runSyncMock.mockRejectedValueOnce(new AuthError(401)).mockResolvedValue(done());
		const { controller } = setup();
		controller.startAutomation();
		await auto(controller);

		await controller.runFromUi();
		await auto(controller);

		expect(runSyncMock).toHaveBeenCalledTimes(3);
	});

	it('does not repeat an automatic re-run once paused by the run in progress', async () => {
		const first = gate();
		runSyncMock.mockReturnValueOnce(first.promise).mockResolvedValue(done());
		const { controller } = setup();
		controller.startAutomation();
		await auto(controller);
		await auto(controller);
		expect(runSyncMock).toHaveBeenCalledTimes(1);

		first.fail(new AuthError(401));
		await vi.advanceTimersByTimeAsync(0);

		expect(runSyncMock).toHaveBeenCalledTimes(1);
	});
});

describe('SyncController: queued requests', () => {
	it('keeps a manual request that arrives while an automatic run is still queued behind the lock', async () => {
		const held = gate();
		const kinds: string[] = [];
		runSyncMock.mockImplementation(async (deps: SyncRunDeps) => {
			// A manual run may ask; an automatic one defers.
			kinds.push((await deps.confirmInitialSync()) ? 'manual' : 'auto');
			return done();
		});
		dialogs.initial.mockResolvedValue(true);
		const { controller } = setup();
		controller.startAutomation();
		// Occupy the lock the way a conflict resolution does.
		const blocker = (controller as unknown as { lock: { run: (task: () => Promise<unknown>) => Promise<unknown> } }).lock.run(() => held.promise);
		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(10_000);
		void controller.runFromUi();

		held.release(done());
		await blocker;
		await vi.advanceTimersByTimeAsync(0);

		expect(kinds[0]).toBe('manual');
	});

	it('a new app password ends the pause like a settings change', async () => {
		runSyncMock.mockRejectedValueOnce(new AuthError(401)).mockResolvedValue(done());
		const { controller } = setup();
		controller.startAutomation();
		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(10_000);
		expect(runSyncMock).toHaveBeenCalledTimes(1);

		controller.settingsChanged();
		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(10_000);

		expect(runSyncMock).toHaveBeenCalledTimes(2);
	});

	it('shows the same login error again after the pause was lifted', async () => {
		runSyncMock.mockRejectedValue(new AuthError(401));
		const { controller } = setup();
		controller.startAutomation();
		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(10_000);
		controller.settingsChanged();
		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(10_000);

		expect(shown.notices).toHaveLength(2);
	});
});

describe('SyncController: dirty keys of unfinished runs', () => {
	it('puts the keys back when the run fails', async () => {
		runSyncMock.mockImplementation(async (deps: SyncRunDeps) => {
			deps.dirty();
			throw new NetworkError('offline');
		});
		const { controller } = setup();
		controller.dirtyQueue.noteModified('A/B.md');

		await controller.runFromUi();

		expect(controller.dirtyQueue.drain()).toEqual(new Set(['a/b.md']));
	});

	it('puts the keys back when a page failed', async () => {
		runSyncMock.mockImplementation(async (deps: SyncRunDeps) => {
			deps.dirty();
			return done({ failed: 1 });
		});
		const { controller } = setup();
		controller.dirtyQueue.noteModified('A/B.md');

		await controller.runFromUi();

		expect(controller.dirtyQueue.drain()).toEqual(new Set(['a/b.md']));
	});

	it('does not put them back after a clean run', async () => {
		runSyncMock.mockImplementation(async (deps: SyncRunDeps) => {
			deps.dirty();
			return done({ pushed: 1 });
		});
		const { controller } = setup();
		controller.dirtyQueue.noteModified('A/B.md');

		await controller.runFromUi();

		expect(controller.dirtyQueue.drain()).toEqual(new Set());
	});
});

describe('SyncController: Nextcloud version check', () => {
	/** A run that reports the given server version to the controller, as runSync does. */
	function runReporting(major: number, minor = 0) {
		runSyncMock.mockImplementationOnce((deps: { onServerVersion?: (v: unknown) => void }) => {
			deps.onServerVersion?.({ major, minor, micro: 1, string: `${major}.${minor}.1` });
			return Promise.resolve(done());
		});
	}

	it('stays silent for a tested version', async () => {
		runReporting(33);
		const { controller } = setup();
		await controller.runFromUi();
		expect(texts().filter((x) => x.includes('not been tested'))).toEqual([]);
	});

	it('warns once per session and version about an untested version', async () => {
		runReporting(40);
		runReporting(40);
		const { controller } = setup();
		await controller.runFromUi();
		await controller.runFromUi();
		expect(texts().filter((x) => x.includes('Nextcloud 40.0.1 has not been tested'))).toHaveLength(1);
		expect((shown.notices[0] as SyncNoticeSpec).level).toBe('warning');
	});

	it('warns again for another untested version', async () => {
		runReporting(40);
		runReporting(41);
		const { controller } = setup();
		await controller.runFromUi();
		await controller.runFromUi();
		expect(texts().filter((x) => x.includes('has not been tested'))).toHaveLength(2);
	});
});

// ---------------------------------------------------------------------------
// ONC-34: scoped runs and the "Sync current page" command (ADR 0039).
// ---------------------------------------------------------------------------

const { mergeRunRequests } = await import('../../src/syncController');

function stateWith(pages: PageState[]): SyncState {
	const byId: Record<string, PageState> = {};
	for (const page of pages) byId[String(page.pageId)] = page;
	return { schemaVersion: 2, serverUrl: 'https://cloud.example.com', user: 'alice', collectives: {}, pages: byId, tags: {} };
}

function statePage(localPath: string, status: PageState['status'], pageId = 10): PageState {
	return {
		pageId: asPageId(pageId),
		collectiveId: asCollectiveId(1),
		localPath,
		localMtime: 1,
		remoteFilePath: '',
		remoteFileName: 'A.md',
		parentId: asPageId(1),
		remoteEtag: 'etag',
		remoteMtime: 1,
		remoteSize: 1,
		baseHash: 'base',
		metaHash: 'meta',
		status,
		conflictPath: null,
		attachments: [],
		lastSyncedAt: 1,
	};
}

const scopes = (): unknown[] => runSyncMock.mock.calls.map((call) => (call[0] as SyncRunDeps).scope);

describe('SyncController: mergeRunRequests', () => {
	const pageScope = (pageId: number, key: string) => ({ kind: 'manual' as const, breadth: { queued: false, targets: [{ pageId: asPageId(pageId), key }] } });

	it('lets manual win over automatic and full win over scoped', () => {
		expect(mergeRunRequests(pageScope(1, 'a.md'), { kind: 'save', breadth: 'full' })).toEqual({ kind: 'manual', breadth: 'full' });
		expect(mergeRunRequests({ kind: 'save', breadth: { queued: true, targets: [] } }, { kind: 'interval', breadth: 'full' })).toEqual({ kind: 'save', breadth: 'full' });
	});

	it('unites the page sets of two scopes and keeps the change-window flag', () => {
		const merged = mergeRunRequests(pageScope(10, 'coll/a.md'), { kind: 'save', breadth: { queued: true, targets: [{ pageId: asPageId(20), key: 'coll/b.md' }] } });

		expect(merged).toEqual({
			kind: 'manual',
			breadth: { queued: true, targets: [{ pageId: asPageId(10), key: 'coll/a.md' }, { pageId: asPageId(20), key: 'coll/b.md' }] },
		});
	});

	it('drops a duplicate page and key pair when uniting scopes', () => {
		const merged = mergeRunRequests(pageScope(10, 'coll/a.md'), pageScope(10, 'coll/a.md'));

		expect(merged).toEqual({ kind: 'manual', breadth: { queued: false, targets: [{ pageId: asPageId(10), key: 'coll/a.md' }] } });
	});
});

describe('SyncController: scoped runs (ADR 0039)', () => {
	it('scopes an automatic run to the changed pages of the change window', async () => {
		runSyncMock.mockResolvedValue(done());
		const { controller } = setup();
		controller.startAutomation();

		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(10_000);

		expect(scopes()).toEqual([{ queued: true, targets: [] }]);
	});

	it('runs the full vault when a create, rename or delete started the window', async () => {
		runSyncMock.mockResolvedValue(done());
		const { controller } = setup();
		controller.startAutomation();

		controller.noteUserChange('structure');
		await vi.advanceTimersByTimeAsync(10_000);

		expect(scopes()).toEqual([undefined]);
	});

	it('widens a scoped request to a full run during a full run, whose pass may already have taken its keys', async () => {
		const first = gate();
		runSyncMock.mockReturnValueOnce(first.promise).mockResolvedValue(done());
		const { controller } = setup({ syncOnSave: true });
		controller.startAutomation();

		const running = controller.runFromUi();
		await vi.advanceTimersByTimeAsync(0);
		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(10_000);
		first.release(done());
		await running;

		expect(scopes()).toEqual([undefined, undefined]);
	});

	it('merges two commands issued at the same time into one run with both pages', async () => {
		runSyncMock.mockResolvedValue(done());
		const { controller } = setup({}, stateWith([statePage('Coll/A.md', 'synced', 10), statePage('Coll/B.md', 'synced', 20)]));
		await controller.loadInitialState();

		void controller.runPageFromUi('Coll/A.md');
		void controller.runPageFromUi('Coll/B.md');
		await vi.advanceTimersByTimeAsync(0);

		expect(runSyncMock).toHaveBeenCalledTimes(1);
		expect(scopes()).toEqual([{
			queued: false,
			targets: [{ pageId: asPageId(10), key: 'coll/a.md' }, { pageId: asPageId(20), key: 'coll/b.md' }],
		}]);
	});

	it('merges two commands that arrive during a scoped run into one follow-up run', async () => {
		const first = gate();
		runSyncMock.mockReturnValueOnce(first.promise).mockResolvedValue(done());
		const { controller } = setup({}, stateWith([statePage('Coll/A.md', 'synced', 10), statePage('Coll/B.md', 'synced', 20), statePage('Coll/C.md', 'synced', 30)]));
		await controller.loadInitialState();

		const running = controller.runPageFromUi('Coll/A.md');
		await vi.advanceTimersByTimeAsync(0);
		void controller.runPageFromUi('Coll/B.md');
		void controller.runPageFromUi('Coll/C.md');
		first.release(done());
		await running;

		expect(scopes()).toHaveLength(2);
		expect(scopes()[1]).toEqual({
			queued: false,
			targets: [{ pageId: asPageId(20), key: 'coll/b.md' }, { pageId: asPageId(30), key: 'coll/c.md' }],
		});
	});

	it('keeps an automatic re-run scoped when it arrives during a running scoped command', async () => {
		const first = gate();
		runSyncMock.mockReturnValueOnce(first.promise).mockResolvedValue(done());
		const { controller } = setup({ syncOnSave: true }, stateWith([statePage('Coll/A.md', 'synced', 10)]));
		await controller.loadInitialState();
		controller.startAutomation();

		const running = controller.runPageFromUi('Coll/A.md');
		await vi.advanceTimersByTimeAsync(0);
		controller.noteUserChange('modify');
		await vi.advanceTimersByTimeAsync(10_000);
		first.release(done());
		await running;

		expect(scopes()).toEqual([
			{ queued: false, targets: [{ pageId: asPageId(10), key: 'coll/a.md' }] },
			{ queued: true, targets: [] },
		]);
	});

	it('takes only the keys of the scope and leaves the rest of the dirty queue alone', async () => {
		runSyncMock.mockImplementation(async (deps: SyncRunDeps) => {
			expect([...deps.dirty(['coll/a.md'])]).toEqual(['coll/a.md']);
			return done();
		});
		const { controller } = setup({}, stateWith([statePage('Coll/A.md', 'synced', 10)]));
		await controller.loadInitialState();
		controller.dirtyQueue.noteModified('Coll/A.md');
		controller.dirtyQueue.noteModified('Coll/B.md');

		await controller.runPageFromUi('Coll/A.md');

		expect(controller.dirtyQueue.drain()).toEqual(new Set(['coll/b.md']));
	});

	it('requeues the taken keys and queues a full run when the scoped run escalates', async () => {
		runSyncMock.mockImplementationOnce(async (deps: SyncRunDeps) => {
			deps.dirty(['coll/a.md']);
			return { kind: 'escalated', reason: 'structureOp', pageId: asPageId(10), operation: 'renameLocal' } satisfies SyncRunOutcome;
		}).mockResolvedValue(done());
		const { controller } = setup({}, stateWith([statePage('Coll/A.md', 'synced', 10)]));
		await controller.loadInitialState();
		controller.dirtyQueue.noteModified('Coll/A.md');

		await controller.runPageFromUi('Coll/A.md');

		expect(scopes()).toEqual([{ queued: false, targets: [{ pageId: asPageId(10), key: 'coll/a.md' }] }, undefined]);
		expect(controller.dirtyQueue.drain()).toEqual(new Set(['coll/a.md']));
		expect(texts()).toContain('This page needs a full sync. Syncing the whole vault now.');
	});

	it('hints at the conflict dialog and runs nothing for a conflict page', async () => {
		const { controller } = setup({}, stateWith([statePage('Coll/A.md', 'conflict', 10)]));
		await controller.loadInitialState();

		await controller.runPageFromUi('Coll/A.md');

		expect(runSyncMock).not.toHaveBeenCalled();
		expect(texts()).toContain('This page has an open conflict. Use the command “Show conflicts” to decide which version to keep.');
	});

	it('hints at the conflict dialog for a collision file, which is found by its path', async () => {
		const { controller } = setup({}, stateWith([statePage('Coll/A.md', 'collision', 10)]));
		await controller.loadInitialState();

		await controller.runPageFromUi('Coll/a.md');

		expect(runSyncMock).not.toHaveBeenCalled();
		expect(texts().some((x) => x.includes('open conflict'))).toBe(true);
	});

	it('explains an unlinked note and changes nothing', async () => {
		const { controller } = setup({}, stateWith([statePage('Coll/A.md', 'synced', 10)]));
		await controller.loadInitialState();

		await controller.runPageFromUi('Coll/Roh.md');

		expect(runSyncMock).not.toHaveBeenCalled();
		expect(texts()).toContain('This note is not linked to a synced page yet. Run “Sync now” to sync it.');
	});
});
