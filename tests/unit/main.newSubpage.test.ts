// @vitest-environment jsdom
// The command "Create sub-page" (ONC-89, architecture §11) from the context menu entry to the new note:
// the target of each page type, the menu and its gating, the fresh checks after the dialog, and the races
// with other writers. The dialog is the real promptName over the jsdom DOM.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { App, PluginManifest, TAbstractFile } from 'obsidian';
import { TFile, TFolder } from 'obsidian';
import { createTranslator } from '../../src/i18n';
import NextcloudCollectivesPlugin from '../../src/main';
import { openModals, shownNotices } from '../stubs/obsidian';

const t = createTranslator('en');

/** Records what the page menu builds; the click kinds are the ones production code wires up. */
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

/** In-memory vault: notes with content and folders as loaded files, and a record of what the command wrote. */
class MemoryVault {
	configDir = '.obsidian';
	readonly notes = new Map<string, string>();
	readonly folders = new Set<string>();
	readonly createdFolders: string[] = [];
	readonly createdNotes: Array<{ path: string; content: string }> = [];
	readonly opened: string[] = [];
	/** Lets the next create call fail the way a refusing vault would. */
	failNextCreate = false;

	getFileByPath(path: string): TFile | null {
		return this.notes.has(path) ? note(path) : null;
	}

	getAllLoadedFiles(): TAbstractFile[] {
		const folders = new Set(this.folders);
		for (const path of this.notes.keys()) {
			const segments = path.split('/');
			for (let i = 1; i < segments.length; i++) folders.add(segments.slice(0, i).join('/'));
		}
		const loaded: TAbstractFile[] = [...folders].map((path) => folder(path));
		loaded.push(...[...this.notes.keys()].map((path) => note(path)));
		return loaded;
	}

	async createFolder(path: string): Promise<void> {
		this.createdFolders.push(path);
		this.folders.add(path);
	}

	async create(path: string, content: string): Promise<TFile> {
		if (this.failNextCreate) {
			this.failNextCreate = false;
			throw new Error('vault refused the write');
		}
		this.createdNotes.push({ path, content });
		this.notes.set(path, content);
		return note(path);
	}
}

interface SubpageHost {
	addPageMenu(menu: FakeMenu, target: TAbstractFile): void;
	newSubpage(target: TAbstractFile): Promise<void>;
	sync: {
		runPageFromUi(path: string): Promise<void>;
		pageOf(path: string): unknown;
		hasKnownPage(path: string): boolean;
		openPageInCollectives(path: string, open: (url: string) => void): Promise<void>;
	} | null;
}

/** Plugin over the memory vault; `synced` holds the note paths the sync state knows as pages. */
function setup(vault: MemoryVault, synced: ReadonlySet<string>, active: TFile | null = null): SubpageHost {
	const app = {
		vault,
		workspace: {
			getActiveFile: () => active,
			getLeaf: () => ({ openFile: async (file: TFile) => { vault.opened.push(file.path); } }),
		},
	};
	const plugin = new NextcloudCollectivesPlugin(app as unknown as App, {} as PluginManifest);
	const host = plugin as unknown as SubpageHost;
	host.sync = {
		runPageFromUi: async () => {},
		pageOf: (path: string) => (synced.has(path) ? { pageId: 11 } : undefined),
		hasKnownPage: () => false,
		openPageInCollectives: () => Promise.resolve(),
	};
	return host;
}

function input(): HTMLInputElement {
	const el = document.querySelector<HTMLInputElement>('input.nc-rename-input');
	if (el === null) throw new Error('dialog input not found');
	return el;
}

function message(): HTMLElement {
	const el = document.querySelector<HTMLElement>('.nc-rename-message');
	if (el === null) throw new Error('dialog message not found');
	return el;
}

function button(text: string): HTMLButtonElement {
	const el = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
	if (el === undefined) throw new Error(`dialog button not found: ${text}`);
	return el;
}

/** Types into the open dialog. */
function type(title: string): void {
	const el = input();
	el.value = title;
	el.dispatchEvent(new Event('input'));
}

afterEach(() => {
	for (const modal of [...openModals]) modal.close();
	shownNotices.length = 0;
});

describe('newSubpage: the note of the new sub-page', () => {
	it('is created empty in a new neighbour folder of a leaf, and opened', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		const host = setup(vault, new Set(['Coll/A.md']));
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));
		menu.item(t('menu.newSubpage')).click();
		type('Kind');
		button(t('newPage.apply')).click();

		await vi.waitFor(() => {
			expect(vault.createdNotes).toEqual([{ path: 'Coll/A/Kind.md', content: '' }]);
		});
		expect(vault.createdFolders).toEqual(['Coll/A']);
		expect(vault.opened).toEqual(['Coll/A/Kind.md']);
		expect(vault.notes.get('Coll/A.md')).toBe('Inhalt A');
	});

	it('goes into the existing neighbour folder of a leaf without creating it again', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		vault.folders.add('Coll/A');
		const host = setup(vault, new Set(['Coll/A.md']));

		const pending = host.newSubpage(note('Coll/A.md'));
		type('Kind');
		button(t('newPage.apply')).click();
		await pending;

		expect(vault.createdFolders).toEqual([]);
		expect(vault.createdNotes).toEqual([{ path: 'Coll/A/Kind.md', content: '' }]);
	});

	it('goes next to the note of a folder page, into the folder the page already owns', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/Proc/Proc.md', 'Inhalt Proc');
		const host = setup(vault, new Set(['Coll/Proc/Proc.md']));

		const pending = host.newSubpage(folder('Coll/Proc'));
		type('Kind');
		button(t('newPage.apply')).click();
		await pending;

		expect(vault.createdFolders).toEqual([]);
		expect(vault.createdNotes).toEqual([{ path: 'Coll/Proc/Kind.md', content: '' }]);
		expect(vault.opened).toEqual(['Coll/Proc/Kind.md']);
	});

	it('goes to the top level below the start page of the collective', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/Coll.md', 'Inhalt Coll');
		const host = setup(vault, new Set(['Coll/Coll.md']));

		const pending = host.newSubpage(note('Coll/Coll.md'));
		type('Kind');
		button(t('newPage.apply')).click();
		await pending;

		expect(vault.createdFolders).toEqual([]);
		expect(vault.createdNotes).toEqual([{ path: 'Coll/Kind.md', content: '' }]);
	});

	it('is created below the page of the clicked menu target, not below the active note', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		vault.notes.set('Coll/Other.md', 'Inhalt Other');
		const host = setup(vault, new Set(['Coll/A.md', 'Coll/Other.md']), note('Coll/Other.md'));
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));
		menu.item(t('menu.newSubpage')).click();
		type('Kind');
		button(t('newPage.apply')).click();

		await vi.waitFor(() => {
			expect(vault.createdNotes).toEqual([{ path: 'Coll/A/Kind.md', content: '' }]);
		});
	});

	it('carries a cleaned title: forbidden characters are replaced, a typed .md is dropped', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		const host = setup(vault, new Set(['Coll/A.md']));

		const pending = host.newSubpage(note('Coll/A.md'));
		type('a/b: c.md');
		button(t('newPage.apply')).click();
		await pending;

		expect(vault.createdNotes).toEqual([{ path: 'Coll/A/a_b_ c.md', content: '' }]);
	});
});

describe('addPageMenu: which target offers the new sub-page', () => {
	it('offers it for the note of a synced page, together with the other page entries', () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		const host = setup(vault, new Set(['Coll/A.md']));
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));

		expect(menu.titles()).toEqual([t('command.syncCurrentPage'), t('menu.setEmoji'), t('menu.renamePage'), t('menu.newSubpage')]);
	});

	it('offers no entry at all for a folder without a note', () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		const host = setup(vault, new Set(['Coll/A.md']));
		const menu = new FakeMenu();

		host.addPageMenu(menu, folder('Coll/Neu'));

		expect(menu.titles()).toEqual([]);
	});

	it('offers the page entries but no new sub-page for a note the sync state does not know', () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/Unbekannt.md', 'Inhalt');
		const host = setup(vault, new Set());
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/Unbekannt.md'));

		expect(menu.titles()).toEqual([t('command.syncCurrentPage'), t('menu.setEmoji'), t('menu.renamePage')]);
	});
});

describe('newSubpage: the dialog refuses unusable titles', () => {
	it('refuses the name of the page’s own folder note, with the reason in the dialog', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		const host = setup(vault, new Set(['Coll/A.md']));

		const pending = host.newSubpage(note('Coll/A.md'));
		type('a');
		expect(message().textContent).toBe(t('newPage.error.reserved'));
		expect(button(t('newPage.apply')).disabled).toBe(true);

		button(t('newPage.cancel')).click();
		await pending;

		expect(vault.createdNotes).toEqual([]);
		expect(vault.createdFolders).toEqual([]);
	});

	it('refuses an empty title, and one whose note is already there', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		vault.notes.set('Coll/A/Kind.md', 'Inhalt Kind');
		const host = setup(vault, new Set(['Coll/A.md']));

		const pending = host.newSubpage(note('Coll/A.md'));
		type('   ');
		expect(message().textContent).toBe(t('newPage.error.empty'));
		expect(button(t('newPage.apply')).disabled).toBe(true);

		type('Kind');
		expect(message().textContent).toBe(t('newPage.error.exists'));
		expect(button(t('newPage.apply')).disabled).toBe(true);

		button(t('newPage.cancel')).click();
		await pending;

		expect(vault.createdNotes).toEqual([]);
	});
});

describe('newSubpage: the checks after the dialog', () => {
	it('overwrites nothing: a note that appeared at the target while the dialog was open stays as it is', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		const host = setup(vault, new Set(['Coll/A.md']));

		const pending = host.newSubpage(note('Coll/A.md'));
		type('Kind');
		vault.notes.set('Coll/A/Kind.md', 'eigener Inhalt');
		button(t('newPage.apply')).click();
		await pending;

		expect(vault.createdNotes).toEqual([]);
		expect(vault.notes.get('Coll/A/Kind.md')).toBe('eigener Inhalt');
		expect(shownNotices).toContain(t('newPage.error.exists'));
	});

	it('writes nothing when the page is no longer in the sync state when the dialog closes', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		const synced = new Set(['Coll/A.md']);
		const host = setup(vault, synced);

		const pending = host.newSubpage(note('Coll/A.md'));
		type('Kind');
		synced.delete('Coll/A.md');
		button(t('newPage.apply')).click();
		await pending;

		expect(vault.createdNotes).toEqual([]);
		expect(vault.createdFolders).toEqual([]);
		expect(shownNotices).toContain(t('newPage.failed'));
	});
});

describe('newSubpage: without a parent page or a working vault', () => {
	it('explains that a note without a synced page has no parent for a sub-page, and opens no dialog', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		const host = setup(vault, new Set(['Coll/A.md']));

		await expect(host.newSubpage(note('A.md'))).resolves.toBeUndefined();
		await expect(host.newSubpage(note('Coll/Privat.md'))).resolves.toBeUndefined();

		expect(openModals).toEqual([]);
		expect(shownNotices).toEqual([t('newPage.noPage'), t('newPage.noPage')]);
		expect(vault.createdNotes).toEqual([]);
	});

	it('reports a failed creation when the vault refuses the write', async () => {
		const vault = new MemoryVault();
		vault.notes.set('Coll/A.md', 'Inhalt A');
		vault.failNextCreate = true;
		const host = setup(vault, new Set(['Coll/A.md']));

		const pending = host.newSubpage(note('Coll/A.md'));
		type('Kind');
		button(t('newPage.apply')).click();
		await expect(pending).resolves.toBeUndefined();

		expect(vault.createdNotes).toEqual([]);
		expect(vault.opened).toEqual([]);
		expect(shownNotices).toContain(t('newPage.failed'));
	});
});
