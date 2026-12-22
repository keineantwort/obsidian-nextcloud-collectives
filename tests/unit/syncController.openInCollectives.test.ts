// PLA-103 (ONC-88, PR #91): the open path of "Open current page in Collectives" — the target is the nc_page_id of the
// CURRENT document: fileKnownPage reads the note's actual frontmatter through the vault, never the metadata cache and
// never a path (architecture §11). Around it: the current slugs over the API, the browser URL, no sync run, no state
// change. The visibility of the menu entry (cache, run reading, mtime) lives in syncController.knownPage.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { asCollectiveId, asPageId } from '../../src/api/types';
import { createTranslator } from '../../src/i18n';
import { DEFAULT_SETTINGS } from '../../src/settings/types';
import type { NcSettings } from '../../src/settings/types';
import type { PageState, SyncState } from '../../src/sync/state';
import type { SyncNoticeSpec } from '../../src/ui/syncNotices';
import { NetworkError } from '../../src/util/errors';
import { Logger } from '../../src/util/logger';
import { FakeApi } from '../fakes/fakeApi';
import { FakeDav } from '../fakes/fakeDav';

const runSyncMock = vi.hoisted(() => vi.fn());
const shown = vi.hoisted((): { notices: unknown[] } => ({ notices: [] }));
const api = vi.hoisted((): { current: unknown; options: unknown[] } => ({ current: null, options: [] }));

vi.mock('../../src/sync/syncRun', () => ({ runSync: runSyncMock }));
vi.mock('../../src/ui/showSyncNotice', () => ({ showSyncNotice: (spec: unknown) => { shown.notices.push(spec); } }));
vi.mock('../../src/ui/confirmModal', () => ({ confirmProposals: vi.fn() }));
vi.mock('../../src/ui/initialSyncModal', () => ({ confirmInitialSync: vi.fn() }));
vi.mock('../../src/ui/conflictModal', () => ({ openConflictModal: vi.fn() }));
vi.mock('../../src/api/clients', () => ({
	createApiClients: (options: unknown) => {
		api.options.push(options);
		return api.current;
	},
}));

// Imported after the mocks are registered. createObsidianVault stays real: reading the note's text is the point.
const { SyncController } = await import('../../src/syncController');

const t = createTranslator('en');

/** A note in the vault: its text and mtime, and what its metadata-cache entry says (absent = not indexed). */
interface VaultNote {
	path: string;
	text: string;
	mtime: number;
	/** Frontmatter of the cache entry; undefined = no entry, so the cache (if asked at all) knows nothing. */
	cached?: Record<string, unknown>;
}

/** App for the real createObsidianVault: files with mtime and text, the metadata cache on top. */
function appOf(notes: readonly VaultNote[]): App {
	const files = new Map(notes.map((entry) => [entry.path, entry]));
	const items = new Map(notes.map((entry) => [entry.path, {
		path: entry.path,
		name: entry.path.slice(entry.path.lastIndexOf('/') + 1),
		stat: { mtime: entry.mtime, size: 1 },
	}]));
	return {
		vault: {
			configDir: '.obsidian',
			getFileByPath: (path: string) => items.get(path) ?? null,
			read: async (file: { path: string }) => {
				const entry = files.get(file.path);
				if (entry === undefined) throw new Error(`missing note: ${file.path}`);
				return entry.text;
			},
		},
		metadataCache: {
			getFileCache: (file: { path: string }) => {
				const entry = files.get(file.path);
				return entry?.cached === undefined ? null : { frontmatter: entry.cached };
			},
		},
	} as unknown as App;
}

function stateWith(pages: PageState[]): SyncState {
	const byId: Record<string, PageState> = {};
	for (const page of pages) byId[String(page.pageId)] = page;
	return { schemaVersion: 2, serverUrl: 'https://cloud.example.com', user: 'alice', collectives: {}, pages: byId, tags: {} };
}

function statePage(pageId: number, over: Partial<PageState> = {}): PageState {
	return {
		pageId: asPageId(pageId),
		collectiveId: asCollectiveId(7),
		localPath: 'Handbuch/A.md',
		localMtime: 1,
		remoteFilePath: '',
		remoteFileName: 'A.md',
		parentId: asPageId(700),
		remoteEtag: 'etag',
		remoteMtime: 1,
		remoteSize: 1,
		baseHash: 'base',
		metaHash: 'meta',
		status: 'synced',
		conflictPath: null,
		attachments: [],
		lastSyncedAt: 1,
		...over,
	};
}

/** The server the state was synced with: collective 7 'Handbuch' with the landing page 700 and the page 'Urlaub' (701). */
function server(): FakeApi {
	const fake = new FakeApi(new FakeDav());
	fake.addCollective(7, 'Handbuch');
	fake.addPage(7, { title: 'Urlaub', id: asPageId(701), parentId: asPageId(700), slug: 'urlaub' });
	return fake;
}

function setup(app: App, over: { settings?: Partial<NcSettings>; state?: SyncState | null; password?: string | null } = {}) {
	const current: NcSettings = { ...DEFAULT_SETTINGS, serverUrl: 'https://cloud.example.com', username: 'alice', ...over.settings };
	const store = { load: vi.fn().mockResolvedValue(over.state ?? null), save: vi.fn() };
	const readPassword = vi.fn().mockResolvedValue(over.password !== undefined ? over.password : 'app-password');
	const controller = new SyncController({
		app,
		t,
		log: new Logger(),
		settings: () => current,
		readPassword,
		stateStore: () => store as never,
		onStatusChange: () => undefined,
	});
	return { controller, store };
}

const texts = (): string[] => shown.notices.map((n) => (n as SyncNoticeSpec).lines.join(' | '));

beforeEach(() => {
	runSyncMock.mockReset();
	shown.notices = [];
	api.current = null;
	api.options = [];
});

describe('SyncController: openPageInCollectives (ONC-88)', () => {
	it('opens the page under the slugs the server currently sends, without a sync run', async () => {
		const fake = server();
		api.current = { collectives: fake };
		const { controller, store } = setup(appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10 }]), {
			state: stateWith([statePage(701)]),
			settings: { serverUrl: 'https://cloud.example.com/' },
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual(['https://cloud.example.com/index.php/apps/collectives/handbuch-7/urlaub-701']);
		expect(fake.calls).toEqual(['listCollectives', 'getPage 7 701']);
		expect(api.options).toEqual([expect.objectContaining({ baseUrl: 'https://cloud.example.com' })]);
		expect(runSyncMock).not.toHaveBeenCalled();
		expect(store.save).not.toHaveBeenCalled();
		expect(shown.notices).toEqual([]);
	});

	it('opens by the current text of the note, not by what the metadata cache still says', async () => {
		// The cache entry is older than the file and still carries another id: only the text counts for opening.
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup(appOf([{
			path: 'Handbuch/A.md',
			text: '---\nnc_page_id: 701\n---\n\n# A\n',
			mtime: 20,
			cached: { nc_page_id: 999 },
		}]), { state: stateWith([statePage(701)]) });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual(['https://cloud.example.com/index.php/apps/collectives/handbuch-7/urlaub-701']);
		expect(shown.notices).toEqual([]);
	});

	it('opens the landing page on the collective segment alone, without loading the page', async () => {
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup(appOf([{ path: 'Handbuch/Handbuch.md', text: '---\nnc_page_id: 700\n---\n\n# Handbuch\n', mtime: 10 }]), {
			state: stateWith([statePage(700, { parentId: asPageId(0), localPath: 'Handbuch/Handbuch.md' })]),
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/Handbuch.md', (url) => { opened.push(url); });

		expect(opened).toEqual(['https://cloud.example.com/index.php/apps/collectives/handbuch-7']);
		expect(fake.calls).toEqual(['listCollectives']);
	});

	it('hints at an unknown target for a note without a page id in its text and asks nothing of the server', async () => {
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup(appOf([{ path: 'Handbuch/A.md', text: '# Nur Text, die ID ist weg\n', mtime: 20 }]), {
			state: stateWith([statePage(701)]),
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
		expect(api.options).toEqual([]);
	});

	it('opens no page at the note\'s path when its text carries an unknown id: no path fallback', async () => {
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup(appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 999\n---\n\n# A\n', mtime: 10 }]), {
			state: stateWith([statePage(701)]),
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
		expect(api.options).toEqual([]);
	});

	it('hints at an unknown target for a note that is no longer in the vault', async () => {
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup(appOf([]), { state: stateWith([statePage(701)]) });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
		expect(api.options).toEqual([]);
	});

	it('opens a page with an open conflict and leaves the conflict and the state alone', async () => {
		const fake = server();
		api.current = { collectives: fake };
		const { controller, store } = setup(appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10 }]), {
			state: stateWith([statePage(701, { status: 'conflict', conflictPath: 'Handbuch/A (conflicted copy).md' })]),
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual(['https://cloud.example.com/index.php/apps/collectives/handbuch-7/urlaub-701']);
		expect(runSyncMock).not.toHaveBeenCalled();
		expect(store.save).not.toHaveBeenCalled();
		expect(controller.status().openConflicts).toBe(1);
	});

	it('asks for a sync first when the server address changed, before any API call', async () => {
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup(appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10 }]), {
			state: stateWith([statePage(701)]),
			settings: { serverUrl: 'https://moved.example.com' },
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.serverChanged')]);
		expect((shown.notices[0] as SyncNoticeSpec).level).toBe('warning');
		expect(api.options).toEqual([]);
	});

	it('asks for the app password first when none is stored', async () => {
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup(appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10 }]), {
			state: stateWith([statePage(701)]),
			password: null,
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.noPassword')]);
		expect((shown.notices[0] as SyncNoticeSpec).level).toBe('warning');
		expect(api.options).toEqual([]);
	});

	it('hints at an unknown target when the collective of the page is gone', async () => {
		const fake = new FakeApi(new FakeDav());
		fake.addCollective(8, 'Other');
		api.current = { collectives: fake };
		const { controller } = setup(appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10 }]), {
			state: stateWith([statePage(701)]),
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
		expect(fake.calls).toEqual(['listCollectives']);
	});

	it('hints at an unknown target when the server no longer knows the page', async () => {
		const fake = new FakeApi(new FakeDav());
		fake.addCollective(7, 'Handbuch');
		api.current = { collectives: fake };
		const { controller } = setup(appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10 }]), {
			state: stateWith([statePage(701)]),
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
		expect(fake.calls).toEqual(['listCollectives', 'getPage 7 701']);
	});

	it('shows the connection error when the server is unreachable', async () => {
		const fake = server();
		fake.failures.set('listCollectives', new NetworkError('offline'));
		api.current = { collectives: fake };
		const { controller } = setup(appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10 }]), {
			state: stateWith([statePage(701)]),
		});
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.failed', { reason: t('connection.error.network') })]);
		expect((shown.notices[0] as SyncNoticeSpec).level).toBe('error');
	});
});
