import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App, PluginManifest, TAbstractFile } from 'obsidian';
import { TFile, TFolder } from 'obsidian';
import NextcloudCollectivesPlugin from '../../src/main';

// Records the notices of the plugin: the stock obsidian stub swallows them silently (the plugin shows hints this way).
const notices = vi.hoisted(() => ({ messages: [] as unknown[] }));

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
 * Plugin with a vault where `files` exist, loaded for real so the commands and both context-menu handlers are
 * registered. The fake sync serves both menu checks: `known` is what it answers to hasKnownPage (the "Open current
 * page in Collectives" entry, ONC-88); pageOf reports a page for every existing file (the "Create sub-page…" entry,
 * ONC-89). It records the commands' requests.
 */
async function setup(files: Record<string, TFile>, active: TFile | null, known = false) {
	const calls: string[] = [];
	const opened: string[] = [];
	const commands: Record<string, RegisteredCommand> = {};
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
	};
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
	const plugin = new NextcloudCollectivesPlugin(app as unknown as App, {} as PluginManifest);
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
	plugin.addCommand = (command: RegisteredCommand) => { commands[command.id] = command; return command; };
	await plugin.onload();
	// The command callbacks close over the controller onload created, so tests patch that instance; the menus read this.sync.
	const realSync = (plugin as unknown as { sync: { openPageInCollectives: (path: string, open: (url: string) => void) => Promise<void> } }).sync;
	const host = plugin as unknown as PageMenuHost;
	host.sync = {
		runPageFromUi: async (path: string) => {
			calls.push(path);
		},
		hasKnownPage: () => known,
		openPageInCollectives: async (path: string) => {
			opened.push(path);
		},
		pageOf: (path: string) => (files[path] === undefined ? undefined : { pageId: 1 }),
	};
	if (handlers.file === null || handlers.editor === null) throw new Error('menu handlers not registered');
	return { host, calls, opened, commands, fileMenu: handlers.file, editorMenu: handlers.editor, windowOpen, realSync };
}

beforeEach(() => {
	notices.messages = [];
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

// ---------------------------------------------------------------------------
// ONC-88: "Open current page in Collectives" in the menus, the command and the browser opening.
// ---------------------------------------------------------------------------

describe('page context menu: "Open current page in Collectives" (ONC-88)', () => {
	it('offers the entry after the sync entry when the note has a known page', async () => {
		const { host } = await setup({ 'Coll/A.md': note('Coll/A.md') }, null, true);
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));

		expect(menu.titles()).toEqual(['Sync current page', 'Open current page in Collectives', 'Set page emoji…', 'Rename page…', 'Create sub-page…']);
	});

	it('omits the entry for an unsynchronized note in the collective folder', async () => {
		const { host } = await setup({ 'Coll/A.md': note('Coll/A.md') }, null, false);
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));

		// The pageOf mock answers for any existing file (the sub-page group's model), so that entry shows; only the
		// "Open current page in Collectives" entry is what a known page decides about.
		expect(menu.titles()).toEqual(['Sync current page', 'Set page emoji…', 'Rename page…', 'Create sub-page…']);
	});

	it('opens the clicked note even when another note is active', async () => {
		const { host, opened } = await setup({ 'Coll/A.md': note('Coll/A.md'), 'Coll/Other.md': note('Coll/Other.md') }, note('Coll/Other.md'), true);
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));
		menu.item('Open current page in Collectives').click();

		expect(opened).toEqual(['Coll/A.md']);
	});

	it('offers the entry in the file menu and in the editor menu', async () => {
		const { fileMenu, editorMenu } = await setup({ 'Coll/A.md': note('Coll/A.md') }, null, true);

		const file = new FakeMenu();
		fileMenu(file, note('Coll/A.md'));
		const editor = new FakeMenu();
		editorMenu(editor, {}, { file: note('Coll/A.md') });

		expect(file.titles()).toContain('Open current page in Collectives');
		expect(editor.titles()).toContain('Open current page in Collectives');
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
