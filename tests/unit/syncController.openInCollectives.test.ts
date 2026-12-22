// PLA-103 (ONC-88): the "Open current page in Collectives" path of the SyncController — knownPage/hasKnownPage pick the
// target by the nc_page_id alone, openPageInCollectives resolves the current slugs over the API and opens the browser
// URL without a sync run and without any state change (architecture §11).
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
/** What the mocked vault answers per path: the note's nc_page_id, or nothing for a note without a usable one. */
const ids = vi.hoisted((): { byPath: Record<string, number | undefined> } => ({ byPath: {} }));
const api = vi.hoisted((): { current: unknown; options: unknown[] } => ({ current: null, options: [] }));

vi.mock('../../src/sync/syncRun', () => ({ runSync: runSyncMock }));
vi.mock('../../src/sync/obsidianVault', () => ({ createObsidianVault: () => ({ cachedPageId: (path: string) => ids.byPath[path] }) }));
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

// Imported after the mocks are registered.
const { SyncController } = await import('../../src/syncController');

const t = createTranslator('en');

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

function setup(over: { settings?: Partial<NcSettings>; state?: SyncState | null; password?: string | null } = {}) {
	const current: NcSettings = { ...DEFAULT_SETTINGS, serverUrl: 'https://cloud.example.com', username: 'alice', ...over.settings };
	const store = { load: vi.fn().mockResolvedValue(over.state ?? null), save: vi.fn() };
	const readPassword = vi.fn().mockResolvedValue(over.password !== undefined ? over.password : 'app-password');
	const controller = new SyncController({
		app: {} as unknown as App,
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
	ids.byPath = {};
	api.current = null;
	api.options = [];
});

describe('SyncController: which note has a known page (ONC-88)', () => {
	it('is true for a note linked by its nc_page_id, wherever the file is', async () => {
		ids.byPath['Handbuch/A neu.md'] = 701;
		const { controller } = setup({ state: stateWith([statePage(701)]) });
		await controller.loadInitialState();

		expect(controller.hasKnownPage('Handbuch/A neu.md')).toBe(true);
	});

	it('is false for a note without a usable page id, even at the path of a known page', async () => {
		// cachedPageId returns undefined for a missing id and for an invalid one (the frontmatter tests cover the mapping).
		const { controller } = setup({ state: stateWith([statePage(701)]) });
		await controller.loadInitialState();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(false);
	});

	it('is false for a note with an unknown id, even at the path of a known page', async () => {
		ids.byPath['Handbuch/A.md'] = 999;
		const { controller } = setup({ state: stateWith([statePage(701)]) });
		await controller.loadInitialState();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(false);
	});
});

describe('SyncController: openPageInCollectives (ONC-88)', () => {
	it('opens the page under the slugs the server currently sends, without a sync run', async () => {
		ids.byPath['Handbuch/A.md'] = 701;
		const fake = server();
		api.current = { collectives: fake };
		const { controller, store } = setup({ state: stateWith([statePage(701)]), settings: { serverUrl: 'https://cloud.example.com/' } });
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

	it('opens the landing page on the collective segment alone, without loading the page', async () => {
		ids.byPath['Handbuch/Handbuch.md'] = 700;
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup({ state: stateWith([statePage(700, { parentId: asPageId(0), localPath: 'Handbuch/Handbuch.md' })]) });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/Handbuch.md', (url) => { opened.push(url); });

		expect(opened).toEqual(['https://cloud.example.com/index.php/apps/collectives/handbuch-7']);
		expect(fake.calls).toEqual(['listCollectives']);
	});

	it('hints at an unknown target for a note without a usable page id and opens nothing', async () => {
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup({ state: stateWith([statePage(701)]) });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
		expect(fake.calls).toEqual([]);
		expect(runSyncMock).not.toHaveBeenCalled();
	});

	it('opens no page at the note\'s path when the id is unknown: no path fallback', async () => {
		ids.byPath['Handbuch/A.md'] = 999;
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup({ state: stateWith([statePage(701)]) });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
		expect(fake.calls).toEqual([]);
	});

	it('opens a page with an open conflict and leaves the conflict and the state alone', async () => {
		ids.byPath['Handbuch/A.md'] = 701;
		const fake = server();
		api.current = { collectives: fake };
		const { controller, store } = setup({ state: stateWith([statePage(701, { status: 'conflict', conflictPath: 'Handbuch/A (conflicted copy).md' })]) });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual(['https://cloud.example.com/index.php/apps/collectives/handbuch-7/urlaub-701']);
		expect(runSyncMock).not.toHaveBeenCalled();
		expect(store.save).not.toHaveBeenCalled();
		expect(controller.status().openConflicts).toBe(1);
	});

	it('asks for a sync first when the server address changed, before any API call', async () => {
		ids.byPath['Handbuch/A.md'] = 701;
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup({ state: stateWith([statePage(701)]), settings: { serverUrl: 'https://moved.example.com' } });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.serverChanged')]);
		expect((shown.notices[0] as SyncNoticeSpec).level).toBe('warning');
		expect(fake.calls).toEqual([]);
	});

	it('asks for the app password first when none is stored', async () => {
		ids.byPath['Handbuch/A.md'] = 701;
		const fake = server();
		api.current = { collectives: fake };
		const { controller } = setup({ state: stateWith([statePage(701)]), password: null });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.noPassword')]);
		expect((shown.notices[0] as SyncNoticeSpec).level).toBe('warning');
		expect(fake.calls).toEqual([]);
	});

	it('hints at an unknown target when the collective of the page is gone', async () => {
		ids.byPath['Handbuch/A.md'] = 701;
		const fake = new FakeApi(new FakeDav());
		fake.addCollective(8, 'Other');
		api.current = { collectives: fake };
		const { controller } = setup({ state: stateWith([statePage(701)]) });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
		expect(fake.calls).toEqual(['listCollectives']);
	});

	it('hints at an unknown target when the server no longer knows the page', async () => {
		ids.byPath['Handbuch/A.md'] = 701;
		const fake = new FakeApi(new FakeDav());
		fake.addCollective(7, 'Handbuch');
		api.current = { collectives: fake };
		const { controller } = setup({ state: stateWith([statePage(701)]) });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
		expect(fake.calls).toEqual(['listCollectives', 'getPage 7 701']);
	});

	it('shows the connection error when the server is unreachable', async () => {
		ids.byPath['Handbuch/A.md'] = 701;
		const fake = server();
		fake.failures.set('listCollectives', new NetworkError('offline'));
		api.current = { collectives: fake };
		const { controller } = setup({ state: stateWith([statePage(701)]) });
		await controller.loadInitialState();
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.failed', { reason: t('connection.error.network') })]);
		expect((shown.notices[0] as SyncNoticeSpec).level).toBe('error');
	});
});
