import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App, PluginManifest, TAbstractFile } from 'obsidian';
import { TFile, TFolder } from 'obsidian';
import { asCollectiveId, asPageId } from '../../src/api/types';
import { createTranslator } from '../../src/i18n';
import { pathKey } from '../../src/mapping/paths';
import type { PageState, SyncState } from '../../src/sync/state';
import { emptyResult } from '../../src/sync/types';
import type { SyncNoticeSpec } from '../../src/ui/syncNotices';

// Records the notices of the plugin: the stock obsidian stub swallows them silently (the plugin shows hints this way).
const notices = vi.hoisted(() => ({ messages: [] as unknown[] }));
// Notices of the controller (sync and "Open current page in Collectives" hints) and the API seam it uses.
const shown = vi.hoisted((): { notices: unknown[] } => ({ notices: [] }));
const api = vi.hoisted((): { current: unknown; calls: unknown[] } => ({ current: null, calls: [] }));
const runSyncMock = vi.hoisted(() => vi.fn());
// What the last sync read from the file texts: pathKey → pageId with the mtime it read it at (syncRun onLocalIds).
const scanned: Array<{ path: string; pageId: number; mtime: number }> = [];

vi.mock('obsidian', async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		Notice: class {
			constructor(message: unknown) { notices.messages.push(message); }
			hide(): void { /* no notice UI in unit tests */ }
		},
	};
});
vi.mock('../../src/sync/syncRun', () => ({ runSync: runSyncMock }));
vi.mock('../../src/ui/showSyncNotice', () => ({ showSyncNotice: (spec: unknown) => { shown.notices.push(spec); } }));
vi.mock('../../src/api/clients', () => ({
	createApiClients: (options: unknown) => {
		api.calls.push(options);
		return api.current;
	},
}));

import NextcloudCollectivesPlugin from '../../src/main';

const t = createTranslator('en');

/** Records what the page menu builds; the click kinds are the ones production code wires up. */
class FakeMenuItem {
	title = '';
	icon = '';
	private action: (() => void) | null = null;

	setTitle(title: string): this {
		this.title = title;
		return this;
	}

	setIcon(icon: string): this {
		this.icon = icon;
		return this;
	}

	onClick(action: () => void): this {
		this.action = action;
		return this;
	}

	click(): void {
		if (this.action !== null) this.action();
	}
}

class FakeMenu {
	readonly items: FakeMenuItem[] = [];

	addItem(cb: (item: FakeMenuItem) => void): this {
		const item = new FakeMenuItem();
		cb(item);
		this.items.push(item);
		return this;
	}

	titles(): string[] {
		return this.items.map((item) => item.title);
	}

	item(title: string): FakeMenuItem {
		const found = this.items.find((item) => item.title === title);
		if (found === undefined) throw new Error(`missing menu item: ${title}`);
		return found;
	}
}

interface PageMenuHost {
	addPageMenu(menu: FakeMenu, target: TAbstractFile): void;
	openInBrowser(url: string): void;
	sync: {
		runPageFromUi(path: string): Promise<void>;
		hasKnownPage(path: string): boolean;
		openPageInCollectives(path: string, open: (url: string) => void): Promise<void>;
		pageOf(path: string): unknown;
	} | null;
}

interface RegisteredCommand {
	id: string;
	name: string;
	callback: () => void;
}

type FileMenuHandler = (menu: FakeMenu, target: TAbstractFile) => void;
type EditorMenuHandler = (menu: FakeMenu, editor: unknown, info: { file?: TFile | null }) => void;

function note(path: string): TFile {
	const file = new TFile();
	file.path = path;
	file.name = path.slice(path.lastIndexOf('/') + 1);
	return file;
}

function folder(path: string): TFolder {
	const dir = new TFolder();
	dir.path = path;
	dir.name = path.slice(path.lastIndexOf('/') + 1);
	return dir;
}

/** What openInBrowser built into its notice: the span text and the anchor (createFragment is an Obsidian global). */
const noticeContent = {
	spans: [] as string[],
	anchors: [] as { text: string; href: string }[],
	fragment: null as unknown,
};

/**
 * The plugin loaded for real (onload): commands and both context-menu handlers are captured. The app carries its
 * captured handlers as `menuHandlers`. `state` is what the state store answers; the plugin's `data` becomes its settings.
 */
async function loadPlugin(app: App, state: SyncState | null, data: Record<string, unknown> | null) {
	const commands: Record<string, RegisteredCommand> = {};
	vi.stubGlobal('activeDocument', {
		visibilityState: 'hidden',
		addEventListener: () => undefined,
		removeEventListener: () => undefined,
		body: { addClass: () => undefined, removeClass: () => undefined, toggleClass: () => undefined },
	});
	const windowOpen = vi.fn();
	vi.stubGlobal('window', { open: windowOpen });
	noticeContent.spans = [];
	noticeContent.anchors = [];
	noticeContent.fragment = null;
	vi.stubGlobal('createFragment', (cb: (fragment: unknown) => void): unknown => {
		const fragment = {
			createSpan: ({ text }: { text: string }): void => { noticeContent.spans.push(text); },
			createEl: (_tag: string, attrs: { text: string; href: string }): void => { noticeContent.anchors.push({ text: attrs.text, href: attrs.href }); },
		};
		cb(fragment);
		noticeContent.fragment = fragment;
		return fragment;
	});
	const plugin = new NextcloudCollectivesPlugin(app, {} as PluginManifest);
	plugin.registerDomEvent = () => undefined;
	plugin.register = () => undefined;
	plugin.addStatusBarItem = () => ({
		classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined },
		setAttribute: () => undefined,
		removeAttribute: () => undefined,
		addEventListener: () => undefined,
		textContent: '',
	}) as unknown as HTMLElement;
	plugin.loadData = () => Promise.resolve(data);
	plugin.addCommand = (command: RegisteredCommand) => { commands[command.id] = command; return command; };
	(plugin as unknown as { stateStore(): { load(): Promise<SyncState | null>; save(): Promise<void> } }).stateStore = () => ({
		load: () => Promise.resolve(state),
		save: () => Promise.resolve(),
	});
	await plugin.onload();
	const handlers = (app as unknown as { menuHandlers: { file: FileMenuHandler | null; editor: EditorMenuHandler | null } }).menuHandlers;
	if (handlers.file === null || handlers.editor === null) throw new Error('menu handlers not registered');
	const host = plugin as unknown as PageMenuHost;
	// The command callbacks close over the controller onload created, so tests patch that instance; the menus read this.sync.
	const realSync = (plugin as unknown as { sync: { openPageInCollectives: (path: string, open: (url: string) => void) => Promise<void> } }).sync;
	return { host, commands, fileMenu: handlers.file, editorMenu: handlers.editor, windowOpen, realSync };
}

/**
 * Plugin with a vault where `files` exist and a fake sync that only records: for the menu tests of the sync and
 * sub-page commands (ONC-34/89) and for the command wiring. `pageOf` reports a page for every existing file, the
 * model the sub-page group (ONC-89) brings with it.
 */
async function setup(files: Record<string, TFile>, active: TFile | null) {
	const calls: string[] = [];
	const handlers: { file: FileMenuHandler | null; editor: EditorMenuHandler | null } = { file: null, editor: null };
	const app = {
		vault: {
			configDir: '.obsidian',
			getFileByPath: (path: string) => files[path] ?? null,
			getAllLoadedFiles: () => [],
		},
		workspace: {
			getActiveFile: () => active,
			on: (name: string, handler: FileMenuHandler | EditorMenuHandler) => {
				if (name === 'file-menu') handlers.file = handler as FileMenuHandler;
				if (name === 'editor-menu') handlers.editor = handler as EditorMenuHandler;
				return { name };
			},
			onLayoutReady: () => undefined,
		},
		secretStorage: { getSecret: () => null, setSecret: () => undefined },
		menuHandlers: handlers,
	};
	const loaded = await loadPlugin(app as unknown as App, null, null);
	loaded.host.sync = {
		runPageFromUi: async (path: string) => {
			calls.push(path);
		},
		hasKnownPage: () => false,
		openPageInCollectives: () => Promise.resolve(),
		pageOf: (path: string) => (files[path] === undefined ? undefined : { pageId: 1 }),
	};
	return { host: loaded.host, calls, commands: loaded.commands, fileMenu: handlers.file, editorMenu: handlers.editor, windowOpen: loaded.windowOpen, realSync: loaded.realSync };
}

// ---------------------------------------------------------------------------
// ONC-88: "Open current page in Collectives" with the real controller — sync state, metadata cache and the ids the
// last sync read from the file texts decide the entry; opening always follows the current text.
// ---------------------------------------------------------------------------

/** A note as the workspace sees it: text and mtime, and the state of its metadata-cache entry. */
interface VaultNote {
	path: string;
	text: string;
	mtime: number;
	/** 'warm' = indexed with the frontmatter of the text, 'cold' = no cache entry yet, 'indexed' = indexed without a usable nc_page_id. */
	cache: 'warm' | 'cold' | 'indexed';
	/** What a 'warm' cache answers when it is older than the text (Obsidian has not re-indexed the change yet). */
	staleId?: number;
}

/** App for the real createObsidianVault: files with mtime and text, the three cache answers, the workspace of the plugin. */
function syncedApp(notes: readonly VaultNote[], active: TFile | null): App {
	const files = new Map(notes.map((entry) => [entry.path, entry]));
	const items = new Map(notes.map((entry) => [entry.path, {
		path: entry.path,
		name: entry.path.slice(entry.path.lastIndexOf('/') + 1),
		stat: { mtime: entry.mtime, size: 1 },
	}]));
	const handlers: { file: FileMenuHandler | null; editor: EditorMenuHandler | null } = { file: null, editor: null };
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
			getAllLoadedFiles: () => [],
		},
		metadataCache: {
			getFileCache: (file: { path: string }) => {
				const entry = files.get(file.path);
				if (entry === undefined || entry.cache === 'cold') return null;
				if (entry.cache === 'indexed') return { frontmatter: { title: 'ohne ID' } };
				return { frontmatter: entry.staleId !== undefined ? { nc_page_id: entry.staleId } : frontmatterOf(entry.text) };
			},
		},
		workspace: {
			getActiveFile: () => active,
			on: (name: string, handler: FileMenuHandler | EditorMenuHandler) => {
				if (name === 'file-menu') handlers.file = handler as FileMenuHandler;
				if (name === 'editor-menu') handlers.editor = handler as EditorMenuHandler;
				return { name };
			},
			onLayoutReady: () => undefined,
		},
		secretStorage: { getSecret: () => 'app-password', setSecret: () => undefined },
		menuHandlers: handlers,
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

/**
 * The plugin with its real controller and a vault of `notes`: the given sync run has just finished, so the state is
 * loaded and the run's readings are in. `active` is the note the workspace reports, the menus get the clicked one.
 */
async function setupSynced(
	notes: readonly VaultNote[],
	state: SyncState | null,
	active: TFile | null,
	readings: Array<{ path: string; pageId: number; mtime: number }>,
) {
	const data = { serverUrl: 'https://cloud.example.com', username: 'alice', appPasswordSecretId: 'nextcloud-collectives-01' };
	const loaded = await loadPlugin(syncedApp(notes, active), state, data);
	scanned.splice(0, scanned.length, ...readings);
	await (loaded.host as unknown as { sync: { runFromUi(): Promise<void> } }).sync.runFromUi();
	shown.notices = [];
	return { fileMenu: loaded.fileMenu, editorMenu: loaded.editorMenu, windowOpen: loaded.windowOpen };
}

const texts = (): string[] => shown.notices.map((n) => (n as SyncNoticeSpec).lines.join(' | '));

beforeEach(() => {
	notices.messages = [];
	shown.notices = [];
	api.current = null;
	api.calls = [];
	scanned.length = 0;
	runSyncMock.mockReset();
	runSyncMock.mockImplementation(async (deps: { onLocalIds?: (ids: Map<string, { pageId: number; mtime: number }>) => void }) => {
		deps.onLocalIds?.(new Map(scanned.map((entry) => [pathKey(entry.path), { pageId: entry.pageId, mtime: entry.mtime }])));
		return { kind: 'done', result: emptyResult(), skips: [], openConflicts: 0, pages: 1 };
	});
	vi.unstubAllGlobals();
});

describe('page context menu', () => {
	it('offers "Sync current page" for a synced note', async () => {
		const { host } = await setup({ 'Coll/A.md': note('Coll/A.md') }, null);
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));

		expect(menu.titles()).toEqual(['Sync current page', 'Set page emoji…', 'Rename page…', 'Create sub-page…']);
	});

	it('offers no entry for a note outside the sync scope', async () => {
		const { host } = await setup({ 'A.md': note('A.md') }, null);
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('A.md'));

		expect(menu.titles()).toEqual([]);
	});

	it('syncs the clicked note even when another note is active', async () => {
		const { host, calls } = await setup({ 'Coll/A.md': note('Coll/A.md'), 'Coll/Other.md': note('Coll/Other.md') }, note('Coll/Other.md'));
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));
		menu.item('Sync current page').click();

		expect(calls).toEqual(['Coll/A.md']);
	});

	it('syncs the note of a clicked folder that stands for a page', async () => {
		const { host, calls } = await setup({ 'Coll/Proc/Proc.md': note('Coll/Proc/Proc.md') }, null);
		const menu = new FakeMenu();

		host.addPageMenu(menu, folder('Coll/Proc'));
		menu.item('Sync current page').click();

		expect(calls).toEqual(['Coll/Proc/Proc.md']);
	});
});

describe('page context menu: "Open current page in Collectives" (ONC-88)', () => {
	const withEntry = ['Sync current page', 'Open current page in Collectives', 'Set page emoji…', 'Rename page…', 'Create sub-page…'];
	const withoutEntry = ['Sync current page', 'Set page emoji…', 'Rename page…', 'Create sub-page…'];
	/** The menus of both kinds for the clicked note; the active note is another one. */
	const bothMenus = async (setup: { fileMenu: FileMenuHandler; editorMenu: EditorMenuHandler }, clicked: TFile) => {
		const file = new FakeMenu();
		setup.fileMenu(file, clicked);
		const editor = new FakeMenu();
		setup.editorMenu(editor, {}, { file: clicked });
		return { file, editor };
	};

	it('offers the entry in both menus right after the sync, before the cache has indexed the note', async () => {
		const menus = await setupSynced(
			[{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10, cache: 'cold' }],
			stateWith([statePage(701)]),
			note('Handbuch/Other.md'),
			[{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }],
		);
		const { file, editor } = await bothMenus(menus, note('Handbuch/A.md'));

		expect(file.titles()).toEqual(withEntry);
		expect(editor.titles()).toEqual(withEntry);
	});

	it('offers the entry in both menus once the reopened note is indexed', async () => {
		const menus = await setupSynced(
			[{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10, cache: 'warm' }],
			stateWith([statePage(701)]),
			note('Handbuch/Other.md'),
			[],
		);
		const { file, editor } = await bothMenus(menus, note('Handbuch/A.md'));

		expect(file.titles()).toEqual(withEntry);
		expect(editor.titles()).toEqual(withEntry);
	});

	it('opens the page of the clicked note, not of the active one', async () => {
		api.current = {
			collectives: {
				listCollectives: async () => [{ id: 7, name: 'Handbuch', slug: 'handbuch' }],
				getPage: async (_collective: unknown, pageId: number) => ({ id: pageId, parentId: 700, slug: pageId === 701 ? 'a' : 'b' }),
			},
		};
		const menus = await setupSynced(
			[
				{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 10, cache: 'cold' },
				{ path: 'Handbuch/B.md', text: '---\nnc_page_id: 702\n---\n\n# B\n', mtime: 11, cache: 'warm' },
			],
			stateWith([statePage(701), statePage(702, { localPath: 'Handbuch/B.md' })]),
			note('Handbuch/B.md'),
			[{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }],
		);
		const file = new FakeMenu();
		menus.fileMenu(file, note('Handbuch/A.md'));

		file.item('Open current page in Collectives').click();
		await vi.waitFor(() => expect(menus.windowOpen).toHaveBeenCalledWith('https://cloud.example.com/index.php/apps/collectives/handbuch-7/a-701'));
	});

	it('omits the entry for a note of the collective folder whose text has no id', async () => {
		const menus = await setupSynced(
			[{ path: 'Handbuch/A.md', text: '# Nur Text ohne ID\n', mtime: 10, cache: 'cold' }],
			stateWith([statePage(701)]),
			note('Handbuch/Other.md'),
			[],
		);
		const { file, editor } = await bothMenus(menus, note('Handbuch/A.md'));

		expect(file.titles()).toEqual(withoutEntry);
		expect(editor.titles()).toEqual(withoutEntry);
	});

	it('omits the entry after the id was removed and the file changed since the sync read it', async () => {
		const menus = await setupSynced(
			[{ path: 'Handbuch/A.md', text: '# Nur Text, die ID ist weg\n', mtime: 20, cache: 'cold' }],
			stateWith([statePage(701)]),
			note('Handbuch/Other.md'),
			[{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }],
		);
		const { file, editor } = await bothMenus(menus, note('Handbuch/A.md'));

		expect(file.titles()).toEqual(withoutEntry);
		expect(editor.titles()).toEqual(withoutEntry);
	});

	it('omits the entry for an id the state does not know', async () => {
		const menus = await setupSynced(
			[{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 999\n---\n\n# A\n', mtime: 10, cache: 'warm' }],
			stateWith([statePage(701)]),
			note('Handbuch/Other.md'),
			[],
		);
		const { file, editor } = await bothMenus(menus, note('Handbuch/A.md'));

		expect(file.titles()).toEqual(withoutEntry);
		expect(editor.titles()).toEqual(withoutEntry);
	});

	it('omits the entry when another file replaced the note at the path', async () => {
		const menus = await setupSynced(
			[{ path: 'Handbuch/A.md', text: '# Lokale Notiz ohne ID\n', mtime: 30, cache: 'indexed' }],
			stateWith([statePage(701)]),
			note('Handbuch/Other.md'),
			[{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }],
		);
		const { file, editor } = await bothMenus(menus, note('Handbuch/A.md'));

		expect(file.titles()).toEqual(withoutEntry);
		expect(editor.titles()).toEqual(withoutEntry);
	});

	it('omits the entry while the cache still has the pre-sync index without the id', async () => {
		// The sync just wrote the id into the note; Obsidian still has the old index of the local note without it.
		const menus = await setupSynced(
			[{ path: 'Handbuch/A.md', text: '---\nnc_page_id: 701\n---\n\n# A\n', mtime: 20, cache: 'indexed' }],
			stateWith([statePage(701)]),
			note('Handbuch/Other.md'),
			[{ path: 'Handbuch/A.md', pageId: 701, mtime: 20 }],
		);
		const { file, editor } = await bothMenus(menus, note('Handbuch/A.md'));

		expect(file.titles()).toEqual(withoutEntry);
		expect(editor.titles()).toEqual(withoutEntry);
	});

	it('offers the entry from the stale cache, but opening follows the current text of the note', async () => {
		// The cache still carries the id of the earlier version; the file no longer has one. The menu may offer the
		// entry, but opening reads the note and opens nothing: no wrong target, no API call, no browser.
		const menus = await setupSynced(
			[{ path: 'Handbuch/A.md', text: '# Nur Text, die ID ist weg\n', mtime: 20, cache: 'warm', staleId: 701 }],
			stateWith([statePage(701)]),
			note('Handbuch/Other.md'),
			[{ path: 'Handbuch/A.md', pageId: 701, mtime: 10 }],
		);
		const file = new FakeMenu();
		menus.fileMenu(file, note('Handbuch/A.md'));

		expect(file.titles()).toEqual(withEntry);
		file.item('Open current page in Collectives').click();
		await vi.waitFor(() => expect(texts()).toEqual([t('open.unknownTarget')]));

		expect(menus.windowOpen).not.toHaveBeenCalled();
		expect(api.calls).toEqual([]);
	});
});

describe('command "Open current page in Collectives" (ONC-88)', () => {
	it('opens the page of the active note', async () => {
		const { commands, realSync, windowOpen } = await setup(
			{ 'Coll/A.md': note('Coll/A.md'), 'Coll/B.md': note('Coll/B.md') },
			note('Coll/B.md'),
		);
		const asked: { path: string; open: (url: string) => void }[] = [];
		realSync.openPageInCollectives = async (path, open) => { asked.push({ path, open }); };
		const url = 'https://cloud.example.com/index.php/apps/collectives/handbuch-7/b-2';

		commands['open-in-collectives']?.callback();
		expect(asked.map((ask) => ask.path)).toEqual(['Coll/B.md']);

		asked[0]?.open(url);
		expect(windowOpen).toHaveBeenCalledWith(url);
	});

	it('shows a hint instead of a browser when no note is active', async () => {
		const { commands, realSync, windowOpen } = await setup({ 'Coll/A.md': note('Coll/A.md') }, null);
		const asked: string[] = [];
		realSync.openPageInCollectives = async (path) => { asked.push(path); };

		commands['open-in-collectives']?.callback();

		expect(notices.messages).toEqual(['Open a note first.']);
		expect(asked).toEqual([]);
		expect(windowOpen).not.toHaveBeenCalled();
	});
});

describe('browser opening of the page (ONC-88)', () => {
	it('opens the URL and offers it as a clickable link in a notice', async () => {
		const { host, windowOpen } = await setup({}, null);
		const url = 'https://cloud.example.com/index.php/apps/collectives/handbuch-7/urlaub-701';

		host.openInBrowser(url);

		expect(windowOpen).toHaveBeenCalledWith(url);
		expect(notices.messages).toEqual([noticeContent.fragment]);
		expect(noticeContent.spans).toEqual(['If the page did not open in the browser: ']);
		expect(noticeContent.anchors).toEqual([{ text: 'Open the page again', href: url }]);
	});

	it('still offers the clickable link when the browser blocks the pop-up', async () => {
		const { host, windowOpen } = await setup({}, null);
		windowOpen.mockReturnValue(null);
		const url = 'https://cloud.example.com/index.php/apps/collectives/handbuch-7/urlaub-701';

		host.openInBrowser(url);

		expect(windowOpen).toHaveBeenCalledWith(url);
		expect(noticeContent.anchors).toEqual([{ text: 'Open the page again', href: url }]);
	});
});
