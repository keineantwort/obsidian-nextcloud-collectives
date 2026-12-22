// How "Sync current page" and "Create sub-page" find the page of a note (ONC-89, architecture §7.4):
// by the nc_page_id of the file, with the path as fallback — a path alone identifies no page.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { asCollectiveId, asPageId } from '../../src/api/types';
import { createTranslator } from '../../src/i18n';
import { DEFAULT_SETTINGS } from '../../src/settings/types';
import type { NcSettings } from '../../src/settings/types';
import { emptyState, type PageState, type SyncState } from '../../src/sync/state';
import { Logger } from '../../src/util/logger';

/** nc_page_id of each path, as the metadata cache would report it. */
const pageIds = vi.hoisted(() => ({ byPath: new Map<string, number>() }));

vi.mock('../../src/sync/obsidianVault', () => ({
	createObsidianVault: () => ({
		cachedPageId: (path: string) => pageIds.byPath.get(path),
		listFiles: () => [],
	}),
}));

const { SyncController } = await import('../../src/syncController');

/** A synced page of collective 1 at `localPath`. */
function pageInState(pageId: number, localPath: string): SyncState {
	const page: PageState = {
		pageId: asPageId(pageId),
		collectiveId: asCollectiveId(1),
		localPath,
		localMtime: 0,
		remoteFilePath: '',
		remoteFileName: '',
		parentId: asPageId(0),
		remoteEtag: '',
		remoteMtime: 0,
		remoteSize: 0,
		baseHash: '',
		metaHash: '',
		status: 'synced',
		conflictPath: null,
		attachments: [],
		lastSyncedAt: 0,
	};
	const state = emptyState('https://cloud.example.com', 'alice');
	state.pages[String(pageId)] = page;
	return state;
}

async function controllerWith(state: SyncState | null) {
	const settings: NcSettings = { ...DEFAULT_SETTINGS, syncIntervalMinutes: 0, syncOnStartup: false };
	const store = { load: () => Promise.resolve(state), save: () => Promise.resolve(true) };
	const controller = new SyncController({
		app: {} as App,
		t: createTranslator('en'),
		log: new Logger(),
		settings: () => settings,
		readPassword: () => Promise.resolve('pw'),
		stateStore: () => store as never,
		onStatusChange: () => undefined,
	});
	await controller.loadInitialState();
	return controller;
}

beforeEach(() => {
	pageIds.byPath.clear();
});

describe('SyncController.pageOf', () => {
	it('answers the page of a note by its nc_page_id, whatever path the file is at now', async () => {
		const state = pageInState(11, 'Coll/A.md');
		pageIds.byPath.set('Coll/Neu.md', 11); // the note was renamed by the user; the id identifies it
		const controller = await controllerWith(state);

		expect(controller.pageOf('Coll/Neu.md')?.pageId).toBe(asPageId(11));
	});

	it('answers the page of a note without an id by its path alone', async () => {
		const state = pageInState(11, 'Coll/A.md');
		const controller = await controllerWith(state);

		expect(controller.pageOf('Coll/A.md')?.pageId).toBe(asPageId(11));
	});

	it('answers undefined for a note that no id and no state path explains', async () => {
		const state = pageInState(11, 'Coll/A.md');
		const controller = await controllerWith(state);

		expect(controller.pageOf('Coll/B.md')).toBeUndefined();
	});
});
