import { describe, expect, it } from 'vitest';
import type { App, PluginManifest, TAbstractFile } from 'obsidian';
import { TFile, TFolder } from 'obsidian';
import NextcloudCollectivesPlugin from '../../src/main';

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
	sync: {
		runPageFromUi(path: string): Promise<void>;
		hasKnownPage(path: string): boolean;
		openPageInCollectives(path: string, open: (url: string) => void): Promise<void>;
		pageOf(path: string): unknown;
	} | null;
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

/** Plugin with a vault where `files` exist; `active` is the note the workspace reports as open. */
function setup(files: Record<string, TFile>, active: TFile | null): { host: PageMenuHost; calls: string[] } {
	const calls: string[] = [];
	const app = {
		vault: {
			configDir: '.obsidian',
			getFileByPath: (path: string) => files[path] ?? null,
		},
		workspace: {
			getActiveFile: () => active,
		},
	};
	const plugin = new NextcloudCollectivesPlugin(app as unknown as App, {} as PluginManifest);
	const host = plugin as unknown as PageMenuHost;
	host.sync = {
		runPageFromUi: async (path: string) => {
			calls.push(path);
		},
		hasKnownPage: () => false,
		openPageInCollectives: () => Promise.resolve(),
		pageOf: (path: string) => (files[path] === undefined ? undefined : { pageId: 1 }),
	};
	return { host, calls };
}

describe('page context menu', () => {
	it('offers "Sync current page" for a synced note', () => {
		const { host } = setup({ 'Coll/A.md': note('Coll/A.md') }, null);
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));

		expect(menu.titles()).toEqual(['Sync current page', 'Set page emoji…', 'Rename page…', 'Create sub-page…']);
	});

	it('offers no entry for a note outside the sync scope', () => {
		const { host } = setup({ 'A.md': note('A.md') }, null);
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('A.md'));

		expect(menu.titles()).toEqual([]);
	});

	it('syncs the clicked note even when another note is active', () => {
		const { host, calls } = setup({ 'Coll/A.md': note('Coll/A.md'), 'Coll/Other.md': note('Coll/Other.md') }, note('Coll/Other.md'));
		const menu = new FakeMenu();

		host.addPageMenu(menu, note('Coll/A.md'));
		menu.item('Sync current page').click();

		expect(calls).toEqual(['Coll/A.md']);
	});

	it('syncs the note of a clicked folder that stands for a page', () => {
		const { host, calls } = setup({ 'Coll/Proc/Proc.md': note('Coll/Proc/Proc.md') }, null);
		const menu = new FakeMenu();

		host.addPageMenu(menu, folder('Coll/Proc'));
		menu.item('Sync current page').click();

		expect(calls).toEqual(['Coll/Proc/Proc.md']);
	});
});