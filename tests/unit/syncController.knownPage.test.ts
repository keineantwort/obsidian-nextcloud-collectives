// PLA-102 (ONC-88), Martin in PR #91: the context-menu entry "Open current page in Collectives" was missing for synced
// notes right after a sync (the metadata cache has not indexed the new frontmatter yet), and an older id could still be
// used after the id was removed or the file at the path was replaced by a local note. The target is only an id that
// belongs to the current document (PLA-100: no path substitution) – proven by the cache, by the scan's reading of the
// file text with its mtime, or (for opening) by the actual frontmatter read through the vault.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { asCollectiveId, asPageId } from '../../src/api/types';
import { pathKey } from '../../src/mapping/paths';
import { createTranslator } from '../../src/i18n';
import { DEFAULT_SETTINGS } from '../../src/settings/types';
import type { NcSettings } from '../../src/settings/types';
import { emptyResult } from '../../src/sync/types';
import type { PageState, SyncState } from '../../src/sync/state';
import type { SyncNoticeSpec } from '../../src/ui/syncNotices';
import { Logger } from '../../src/util/logger';

const runSyncMock = vi.hoisted(() => vi.fn());
const shown = vi.hoisted((): { notices: unknown[] } => ({ notices: [] }));
const api = vi.hoisted((): { current: unknown } => ({ current: null }));

vi.mock('../../src/sync/syncRun', () => ({ runSync: runSyncMock }));
vi.mock('../../src/ui/showSyncNotice', () => ({ showSyncNotice: (spec: unknown) => { shown.notices.push(spec); } }));
vi.mock('../../src/ui/confirmModal', () => ({ confirmProposals: vi.fn() }));
vi.mock('../../src/ui/initialSyncModal', () => ({ confirmInitialSync: vi.fn() }));
vi.mock('../../src/ui/conflictModal', () => ({ openConflictModal: vi.fn() }));
vi.mock('../../src/api/clients', () => ({ createApiClients: () => api.current }));

// Imported after the mocks are registered. createObsidianVault stays real: cache semantics are the point.
const { SyncController } = await import('../../src/syncController');

const t = createTranslator('en');

/** A note in the vault. `cache` is what the metadata cache answers for it. */
interface Note {
	path: string;
	text: string;
	mtime: number;
	/** 'warm' = indexed with the frontmatter of the text, 'cold' = no cache entry yet, 'indexed' = indexed without a usable nc_page_id. */
	cache: 'warm' | 'cold' | 'indexed';
}

function note(path: string, text: string, over: Partial<Omit<Note, 'path' | 'text'>> = {}): Note {
	return { path, text, mtime: 10, cache: 'warm', ...over };
}

/** App for the real createObsidianVault: files with mtime and the three cache answers of obsidianVault.cachedPageId. */
function appOf(notes: readonly Note[]): App {
	const files = new Map(notes.map((entry) => [entry.path, entry]));
	const items = new Map(notes.map((entry) => [entry.path, {
		path: entry.path,
		name: entry.path.slice(entry.path.lastIndexOf('/') + 1),
		stat: { mtime: entry.mtime, size: 1 },
	}]));
	const frontmatterOf = (text: string): Record<string, unknown> | undefined => {
		const match = /^---\n([\s\S]*?)\n---/.exec(text);
		if (match?.[1] === undefined) return undefined;
		const id = /^\s*nc_page_id:\s*(\d+)\s*$/m.exec(match[1]);
		return id?.[1] === undefined ? undefined : { nc_page_id: Number(id[1]) };
	};
	return {
		vault: {
			configDir: '.obsidian',
			getFileByPath: (path: string) => items.get(path) ?? null,
			read: async (file: { path: string }) => {
				const entry = files.get(file.path);
				if (entry === undefined) throw new Error(`missing note: ${file.path}`);
				return entry.text;
			},
			listFiles: () => [],
			listFolders: () => [],
		},
		metadataCache: {
			getFileCache: (file: { path: string }) => {
				const entry = files.get(file.path);
				if (entry === undefined || entry.cache === 'cold') return null;
				return entry.cache === 'indexed' ? { frontmatter: { title: 'ohne ID' } } : { frontmatter: frontmatterOf(entry.text) };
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

function setup(app: App, state: SyncState | null = null) {
	const current: NcSettings = { ...DEFAULT_SETTINGS, serverUrl: 'https://cloud.example.com', username: 'alice' };
	const store = { load: vi.fn().mockResolvedValue(state), save: vi.fn() };
	return new SyncController({
		app,
		t,
		log: new Logger(),
		settings: () => current,
		readPassword: async () => 'app-password',
		stateStore: () => store as never,
		onStatusChange: () => undefined,
	});
}

/** What a sync run leaves behind: the ids its scan read from the file texts, with the mtime it read them at. */
const scanned: Array<{ path: string; pageId: number; mtime: number }> = [];

function aSyncRunLeaves(ids: Array<{ path: string; pageId: number; mtime: number }>): void {
	scanned.splice(0, scanned.length, ...ids);
}

function serveCollectives(): void {
	api.current = {
		collectives: {
			listCollectives: async () => [{ id: 7, name: 'Handbuch', slug: 'handbuch' }],
			getPage: async () => ({ id: 701, parentId: 700, slug: 'a', title: 'A' }),
		},
	};
}

const texts = (): string[] => shown.notices.map((n) => (n as SyncNoticeSpec).lines.join(' | '));

beforeEach(() => {
	runSyncMock.mockReset();
	runSyncMock.mockImplementation(async (deps: { onLocalIds?: (ids: Map<string, { pageId: number; mtime: number }>) => void }) => {
		deps.onLocalIds?.(new Map(scanned.map((entry) => [pathKey(entry.path), { pageId: entry.pageId, mtime: entry.mtime }])));
		return { kind: 'done', result: emptyResult(), skips: [], openConflicts: 0, pages: 1 };
	});
	shown.notices = [];
	api.current = null;
	scanned.length = 0;
});

describe('SyncController: the id of the current document (ONC-88, PR #91)', () => {
	it('shows the menu target of a just-synced note while the cache has not indexed it yet', async () => {
		const app = appOf([note('Handbuch/A.md', '---\nnc_page_id: 701\n---\n\n# A\n', { cache: 'cold', mtime: 10 })]);
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }]);
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(true);
	});

	it('still shows the menu target over the metadata cache alone', async () => {
		const app = appOf([note('Handbuch/A neu.md', '---\nnc_page_id: 701\n---\n\n# A\n')]);
		const controller = setup(app, stateWith([statePage(701)]));
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A neu.md')).toBe(true);
	});

	it('opens the page by the actual frontmatter, the cache still empty', async () => {
		const app = appOf([note('Handbuch/A.md', '---\nnc_page_id: 701\n---\n\n# A\n', { cache: 'cold' })]);
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }]);
		await controller.runFromUi();
		shown.notices = [];
		const opened: string[] = [];
		serveCollectives();

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual(['https://cloud.example.com/index.php/apps/collectives/handbuch-7/a-701']);
		expect(texts()).toEqual([]);
	});

	it('opens nothing after the id was removed from the note, whatever the run and the cache still know', async () => {
		// The named case of PR #91: a successful sync, then the id goes away. The run's reading is older (mtime), and
		// even a cache entry with the old id counts for nothing – the actual frontmatter decides.
		const app = appOf([note('Handbuch/A.md', '# Nur Text, die ID ist weg\n', { cache: 'warm', mtime: 20 })]);
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }]);
		await controller.runFromUi();
		shown.notices = [];
		const opened: string[] = [];
		serveCollectives();

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
	});

	it('shows no menu target after the id was removed, even before the cache caught up', async () => {
		const app = appOf([note('Handbuch/A.md', '# Nur Text, die ID ist weg\n', { cache: 'cold', mtime: 20 })]);
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }]);
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(false);
	});

	it('shows no menu target for a file that replaced the note at the path', async () => {
		const app = appOf([note('Handbuch/A.md', '# Lokale Notiz ohne ID\n', { cache: 'indexed', mtime: 30 })]);
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }]);
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(false);
	});

	it('shows no menu target for an indexed note without a usable id, even where the run reading still matches', async () => {
		// The cache has the note without a usable id (replacement or removal, re-indexed): its verdict stops any
		// fallback to what an older run read – that is only evidence while the file is unindexed.
		const app = appOf([note('Handbuch/A.md', '# Lokale Notiz ohne ID\n', { cache: 'indexed', mtime: 10 })]);
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }]);
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(false);
	});

	it('shows no menu target for a missing file at the path', async () => {
		const app = appOf([]);
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }]);
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(false);
	});

	it('treats an id the state does not know as an unknown target', async () => {
		const app = appOf([note('Handbuch/Neu.md', '---\nnc_page_id: 999\n---\n\n# Neu\n')]);
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/Neu.md', pageId: 999, mtime: 10 }]);
		await controller.runFromUi();
		shown.notices = [];
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/Neu.md', (url) => { opened.push(url); });

		expect(controller.hasKnownPage('Handbuch/Neu.md')).toBe(false);
		expect(opened).toEqual([]);
		expect(texts()).toEqual([t('open.unknownTarget')]);
	});

	it('does not replace a missing id by the path of a known page', async () => {
		const app = appOf([note('Handbuch/A.md', '# Nur Text ohne ID\n')]);
		const controller = setup(app, stateWith([statePage(701)]));
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(false);
	});
});