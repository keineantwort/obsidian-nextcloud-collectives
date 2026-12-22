import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App, PluginManifest, TAbstractFile } from 'obsidian';
import { TFile, TFolder } from 'obsidian';
import { asCollectiveId, asPageId, type PageId } from '../../src/api/types';
import { createTranslator } from '../../src/i18n';
import { emptyState, type PageState, type SyncState } from '../../src/sync/state';
import { emptyResult } from '../../src/sync/types';
import type { SyncNoticeSpec } from '../../src/ui/syncNotices';
import { shownNotices } from '../stubs/obsidian';

const shown = vi.hoisted(() => ({ notices: [] as unknown[] }));
const runs = vi.hoisted(() => ({ scopes: [] as unknown[] }));

vi.mock('../../src/sync/syncRun', () => ({
	runSync: (deps: { scope?: unknown }) => {
		runs.scopes.push(deps.scope);
		return Promise.resolve({ kind: 'done', result: emptyResult(), skips: [], openConflicts: 0, pages: 1 });
	},
}));
vi.mock('../../src/sync/obsidianVault', () => ({ createObsidianVault: () => ({ cachedPageId: () => undefined }) }));
vi.mock('../../src/ui/showSyncNotice', () => ({ showSyncNotice: (spec: unknown) => { shown.notices.push(spec); } }));
vi.mock('../../src/ui/confirmModal', () => ({ confirmProposals: () => Promise.resolve(new Map()) }));
vi.mock('../../src/ui/initialSyncModal', () => ({ confirmInitialSync: () => Promise.resolve(false) }));
vi.mock('../../src/ui/conflictModal', () => ({ openConflictModal: () => undefined }));

const { default: NextcloudCollectivesPlugin } = await import('../../src/main');

const t = createTranslator('en');

interface ScopeTarget {
	pageId: PageId;
	key: string;
}

interface Scope {
	queued: boolean;
	targets: ScopeTarget[];
}

class FakeMenuItem {
	title = '';
	private action: (() => void) | null = null;

	setTitle(title: string): this {
		this.title = title;
		return this;
	}

	setIcon(_icon: string): this {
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

/** One linked, synced page in the controller's state. */
function stateWithPage(pageId: number, localPath: string): SyncState {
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

type FileMenuHandler = (menu: FakeMenu, target: TAbstractFile) => void;
type EditorMenuHandler = (menu: FakeMenu, editor: unknown, info: { file?: TFile | null }) => void;

interface Command {
	id: string;
	callback: () => void;
}

interface Harness {
	fileMenu: FileMenuHandler;
	editorMenu: EditorMenuHandler;
	commands: Command[];
}

/** Loads the plugin for real and keeps the handlers it registers for the two context menus and its commands. */
async function setup(files: Record<string, TFile>, active: TFile | null, state: SyncState | null = null): Promise<Harness> {
	const handlers: { file: FileMenuHandler | null; editor: EditorMenuHandler | null } = { file: null, editor: null };
	const commands: Command[] = [];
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
	};
	vi.stubGlobal('activeDocument', {
		visibilityState: 'hidden',
		addEventListener: () => undefined,
		removeEventListener: () => undefined,
		body: { addClass: () => undefined, removeClass: () => undefined, toggleClass: () => undefined },
	});
	vi.stubGlobal('window', globalThis);
	const plugin = new NextcloudCollectivesPlugin(app as unknown as App, {} as PluginManifest);
	(plugin as unknown as { addCommand(command: Command): void }).addCommand = (command) => { commands.push(command); };
	plugin.registerDomEvent = () => undefined;
	plugin.register = () => undefined;
	plugin.addStatusBarItem = () => ({
		classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined },
		setAttribute: () => undefined,
		removeAttribute: () => undefined,
		addEventListener: () => undefined,
		textContent: '',
	}) as unknown as HTMLElement;
	plugin.loadData = () => Promise.resolve(null);
	(plugin as unknown as { stateStore(): { load(): Promise<SyncState | null>; save(): Promise<void> } }).stateStore = () => ({
		load: () => Promise.resolve(state),
		save: () => Promise.resolve(),
	});
	await plugin.onload();
	if (state !== null) await (plugin as unknown as { sync: { loadInitialState(): Promise<void> } }).sync.loadInitialState();
	if (handlers.file === null || handlers.editor === null) throw new Error('menu handlers not registered');
	return { fileMenu: handlers.file, editorMenu: handlers.editor, commands };
}

const texts = (): string[] => shown.notices.map((n) => (n as SyncNoticeSpec).lines.join(' | '));
const lastScope = (): Scope | undefined => runs.scopes[runs.scopes.length - 1] as Scope | undefined;

beforeEach(() => {
	shown.notices = [];
	runs.scopes = [];
	shownNotices.length = 0;
	vi.unstubAllGlobals();
});

describe('page context menus through the registered workspace events (ONC-34)', () => {
	it('shows "Sync current page" in the file menu and requests a run scoped to the clicked note', async () => {
		const { fileMenu } = await setup({ 'Coll/A.md': note('Coll/A.md') }, null, stateWithPage(11, 'Coll/A.md'));
		const menu = new FakeMenu();

		fileMenu(menu, note('Coll/A.md'));
		expect(menu.titles()).toContain(t('command.syncCurrentPage'));

		menu.item(t('command.syncCurrentPage')).click();
		await vi.waitFor(() => expect(runs.scopes.length).toBe(1));
		expect(lastScope()).toMatchObject({ queued: false, targets: [{ pageId: 11, key: 'coll/a.md' }] });
	});

	it('shows "Sync current page" in the editor menu and requests a run scoped to the edited note', async () => {
		const { editorMenu } = await setup({ 'Coll/A.md': note('Coll/A.md') }, null, stateWithPage(11, 'Coll/A.md'));
		const menu = new FakeMenu();

		editorMenu(menu, {}, { file: note('Coll/A.md') });
		expect(menu.titles()).toContain(t('command.syncCurrentPage'));

		menu.item(t('command.syncCurrentPage')).click();
		await vi.waitFor(() => expect(runs.scopes.length).toBe(1));
		expect(lastScope()).toMatchObject({ queued: false, targets: [{ pageId: 11, key: 'coll/a.md' }] });
	});

	it('scopes the run to the clicked folder note, not to the different active note', async () => {
		const { fileMenu } = await setup(
			{ 'Coll/Proc/Proc.md': note('Coll/Proc/Proc.md'), 'Coll/Other.md': note('Coll/Other.md') },
			note('Coll/Other.md'),
			stateWithPage(22, 'Coll/Proc/Proc.md'),
		);
		const menu = new FakeMenu();

		fileMenu(menu, folder('Coll/Proc'));
		menu.item(t('command.syncCurrentPage')).click();

		await vi.waitFor(() => expect(runs.scopes.length).toBe(1));
		expect(lastScope()).toMatchObject({ queued: false, targets: [{ pageId: 22, key: 'coll/proc/proc.md' }] });
		expect(texts()).not.toContain(t('sync.pageNotSynced'));
	});

	it('does not add page entries for a note outside the sync scope', async () => {
		const { fileMenu } = await setup({ 'A.md': note('A.md') }, null);
		const menu = new FakeMenu();

		fileMenu(menu, note('A.md'));

		expect(menu.titles()).toEqual([]);
	});

	it('offers "Create sub-page" in the editor menu for the edited note of a known page, but not for a note without one', async () => {
		const { editorMenu } = await setup({ 'Coll/A.md': note('Coll/A.md'), 'Coll/B.md': note('Coll/B.md') }, null, stateWithPage(11, 'Coll/A.md'));
		const known = new FakeMenu();
		const unknown = new FakeMenu();

		editorMenu(known, {}, { file: note('Coll/A.md') });
		editorMenu(unknown, {}, { file: note('Coll/B.md') });

		expect(known.titles()).toContain(t('menu.newSubpage'));
		expect(unknown.titles()).not.toContain(t('menu.newSubpage'));
	});

	it('explains from the "Create sub-page" command why a note without a synced page gets no sub-page', async () => {
		const { commands } = await setup({}, note('Private note.md'));
		const command = commands.find((candidate) => candidate.id === 'new-subpage');
		if (command === undefined) throw new Error('new-subpage command not registered');

		command.callback();

		expect(shownNotices).toEqual([t('newPage.noPage')]);
	});

	it('answers the "Create sub-page" command with a hint when no note is open', async () => {
		const { commands } = await setup({}, null);
		const command = commands.find((candidate) => candidate.id === 'new-subpage');
		if (command === undefined) throw new Error('new-subpage command not registered');

		command.callback();

		expect(shownNotices).toEqual([t('newPage.noNote')]);
	});
});
