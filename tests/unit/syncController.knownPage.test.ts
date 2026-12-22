// PLA-102 (ONC-88): Martin reported missing context-menu entries in the PR preview (PR #91) for synced notes right
// after a sync. The gate of the entry is SyncController.hasKnownPage, which looked only at the metadata cache
// (cachedPageId); a note the sync just wrote finds its nc_page_id in the cache only after Obsidian's indexer ran. The
// local scan reads the id from the file text in that case (localScanner.ts) – the controller has to use that knowledge
// as well, without ever substituting a missing or unknown id by the path.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { asCollectiveId, asPageId } from '../../src/api/types';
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

// Imported after the mocks are registered. createObsidianVault stays real: the metadata cache behaviour is the point.
const { SyncController } = await import('../../src/syncController');

const t = createTranslator('en');

/** A note in the vault. `text` is what the file holds (its frontmatter decides the id the scan reads). */
interface Note {
	path: string;
	text: string;
}

/**
 * App for the real createObsidianVault. `metadataCache` decides what `getFileCache` answers: 'warm' = indexed with the
 * frontmatter of the file text, 'cold' = not indexed yet (null), like right after the sync has written the note.
 */
function appOf(notes: readonly Note[], metadataCache: 'warm' | 'cold'): App {
	const files = new Map(notes.map((note) => [note.path, note]));
	const items = new Map(notes.map((note) => [note.path, { path: note.path, name: note.path.slice(note.path.lastIndexOf('/') + 1), stat: { mtime: 1, size: 1 } }]));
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
				const note = files.get(file.path);
				if (note === undefined) throw new Error(`missing note: ${file.path}`);
				return note.text;
			},
			listFiles: () => [],
			listFolders: () => [],
		},
		metadataCache: {
			getFileCache: (file: { path: string }) => {
				const note = files.get(file.path);
				if (note === undefined || metadataCache === 'cold') return null;
				return { frontmatter: frontmatterOf(note.text) };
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

/** What a sync run leaves behind: the ids the local scan read from the file texts (scanLocal), plus a finished run. */
const scanned: Array<{ path: string; pageId: number }> = [];

function aSyncRunLeaves(ids: Array<{ path: string; pageId: number }>): void {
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
	runSyncMock.mockImplementation(async (deps: { onLocalIds?: (ids: Map<string, number>) => void }) => {
		deps.onLocalIds?.(new Map(scanned.map((entry) => [entry.path.toLowerCase(), entry.pageId])));
		return { kind: 'done', result: emptyResult(), skips: [], openConflicts: 0, pages: 1 };
	});
	shown.notices = [];
	api.current = null;
	scanned.length = 0;
});

describe('SyncController: known page behind a metadata cache that has not caught up (ONC-88, PR #91)', () => {
	it('finds the page of a just-synced note while the cache has no frontmatter yet', async () => {
		const app = appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n' }], 'cold');
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/A.md', pageId: 701 }]);
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(true);
	});

	it('opens that page by its id, the cache still empty', async () => {
		const app = appOf([{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n' }], 'cold');
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/A.md', pageId: 701 }]);
		await controller.runFromUi();
		shown.notices = [];
		const opened: string[] = [];
		serveCollectives();

		await controller.openPageInCollectives('Handbuch/A.md', (url) => { opened.push(url); });

		expect(opened).toEqual(['https://cloud.example.com/index.php/apps/collectives/handbuch-7/a-701']);
		expect(texts()).toEqual([]);
	});

	it('still finds the page over the metadata cache alone', async () => {
		const app = appOf([{ path: 'Handbuch/A neu.md', text: '---\nnc_page_id: 701\n---\n\n# A\n' }], 'warm');
		const controller = setup(app, stateWith([statePage(701)]));
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A neu.md')).toBe(true);
	});

	it('treats an id the state does not know as an unknown target, whatever the scan found', async () => {
		const app = appOf([{ path: 'Handbuch/Neu.md', text: '---\nnc_page_id: 999\n---\n\n# Neu\n' }], 'warm');
		const controller = setup(app, stateWith([statePage(701)]));
		aSyncRunLeaves([{ path: 'Handbuch/Neu.md', pageId: 999 }]);
		await controller.runFromUi();
		shown.notices = [];
		const opened: string[] = [];

		await controller.openPageInCollectives('Handbuch/Neu.md', (url) => { opened.push(url); });

		expect(controller.hasKnownPage('Handbuch/Neu.md')).toBe(false);
		expect(opened).toEqual([]);
		expect(texts()).toContain(t('open.unknownTarget'));
	});

	it('does not replace a missing id by the path of a known page', async () => {
		const app = appOf([{ path: 'Handbuch/A.md', text: '# Nur Text ohne ID\n' }], 'warm');
		const controller = setup(app, stateWith([statePage(701)]));
		await controller.runFromUi();

		expect(controller.hasKnownPage('Handbuch/A.md')).toBe(false);
	});
});