// Runtime stand-in for the 'obsidian' package, which ships only type declarations.
// Used by vitest only (see vitest.config.ts alias). Covers what src/ touches at import time.
// Modal, ButtonComponent and the element helpers need a DOM: only test files with the jsdom
// environment (tests/unit/renameModal.test.ts, tests/unit/main.newSubpage.test.ts) may use them.

/** Notices shown so far, in order; unit tests assert them instead of a UI. */
export const shownNotices: unknown[] = [];

/** Modals that are open; lets a test dismiss a dialog the way Obsidian does (Esc → close). */
export const openModals: Modal[] = [];

/** The DOM of the jsdom test environment; Modal, ButtonComponent and the element helpers need it. */
function dom(): Document {
	const doc = (globalThis as { document?: Document }).document;
	if (doc === undefined) throw new Error('obsidian stub: this needs the jsdom test environment');
	return doc;
}

/** Options of createDiv/createEl as the plugin uses them (a subset of Obsidian's DomElementInfo). */
interface ElementOptions {
	cls?: string;
	text?: string;
	type?: string;
	attr?: Record<string, string>;
}

// Obsidian adds its own helpers to every element; jsdom does not have them. Applied only where a DOM exists.
const elementPrototype = (globalThis as unknown as { Element?: { prototype: Record<string, unknown> } }).Element?.prototype;
if (elementPrototype !== undefined && elementPrototype['createDiv'] === undefined) {
	const applyOptions = (el: HTMLElement, options: ElementOptions): HTMLElement => {
		if (options.type !== undefined) (el as HTMLInputElement).type = options.type;
		if (options.cls !== undefined) el.className = options.cls;
		if (options.text !== undefined) el.textContent = options.text;
		for (const [name, value] of Object.entries(options.attr ?? {})) el.setAttribute(name, String(value));
		return el;
	};
	elementPrototype['createDiv'] = function createDiv(this: HTMLElement, options: ElementOptions): HTMLElement {
		const el = applyOptions(this.ownerDocument.createElement('div'), options);
		this.appendChild(el);
		return el;
	};
	elementPrototype['createEl'] = function createEl(this: HTMLElement, tag: string, options: ElementOptions): HTMLElement {
		const el = applyOptions(this.ownerDocument.createElement(tag), options);
		this.appendChild(el);
		return el;
	};
	elementPrototype['empty'] = function empty(this: HTMLElement): void {
		while (this.firstChild !== null) this.removeChild(this.firstChild);
	};
	elementPrototype['setText'] = function setText(this: HTMLElement, text: string): void {
		this.textContent = text;
	};
	elementPrototype['toggleClass'] = function toggleClass(this: HTMLElement, cls: string, on: boolean): void {
		this.classList.toggle(cls, on);
	};
	elementPrototype['addClass'] = function addClass(this: HTMLElement, cls: string): void {
		this.classList.add(cls);
	};
}

export class Modal {
	app: unknown;
	containerEl: HTMLElement;
	modalEl: HTMLElement;
	titleEl: HTMLElement;
	contentEl: HTMLElement;

	constructor(app: unknown) {
		this.app = app;
		const doc = dom();
		this.containerEl = doc.createElement('div');
		this.modalEl = doc.createElement('div');
		this.titleEl = doc.createElement('div');
		this.contentEl = doc.createElement('div');
		this.modalEl.append(this.titleEl, this.contentEl);
		this.containerEl.append(this.modalEl);
	}

	open(): void {
		openModals.push(this);
		dom().body.appendChild(this.containerEl);
		this.onOpen();
	}

	close(): void {
		const at = openModals.indexOf(this);
		if (at >= 0) openModals.splice(at, 1);
		this.containerEl.remove();
		this.onClose();
	}

	setTitle(title: string): void {
		this.titleEl.textContent = title;
	}

	protected onOpen(): void {}
	protected onClose(): void {}
}

export class Plugin {
	app: unknown;
	manifest: unknown;

	constructor(app: unknown, manifest: unknown) {
		this.app = app;
		this.manifest = manifest;
	}

	loadData(): Promise<unknown> {
		return Promise.resolve(null);
	}

	saveData(_data: unknown): Promise<void> {
		return Promise.resolve();
	}

	addSettingTab(_tab: unknown): void {
		// no-op: no settings UI in unit tests
	}

	addCommand(_command: unknown): void {
		// no-op: no command palette in unit tests
	}

	addRibbonIcon(_icon: string, _title: string, _callback: unknown): HTMLElement {
		// no-op: unit tests never use the returned element
		return {} as HTMLElement;
	}

	addStatusBarItem(): HTMLElement {
		// no-op: unit tests never use the returned element
		return {} as HTMLElement;
	}

	registerEvent(_eventRef: unknown): void {
		// no-op: no vault events in unit tests
	}
}

/** Platform flags; unit tests run as desktop. */
export const Platform = { isMobile: false, isDesktop: true };

export class Notice {
	constructor(message: unknown, _duration?: number) {
		shownNotices.push(message);
	}

	hide(): void {
		// no-op
	}
}

export class ButtonComponent {
	private readonly button: HTMLButtonElement;

	constructor(container?: HTMLElement) {
		this.button = dom().createElement('button');
		container?.appendChild(this.button);
	}

	setButtonText(text: string): this {
		this.button.textContent = text;
		return this;
	}

	setCta(): this {
		this.button.classList.add('mod-cta');
		return this;
	}

	setDisabled(disabled: boolean): this {
		this.button.disabled = disabled;
		return this;
	}

	onClick(callback: () => void): this {
		this.button.addEventListener('click', () => { callback(); });
		return this;
	}
}

export class MarkdownView {}

export class TFile {}

export class TFolder {}

export class PluginSettingTab {}

export class Setting {}

export class SettingGroup {}

export function getLanguage(): string {
	return 'en';
}

export function requestUrl(): never {
	throw new Error('not available in unit tests');
}
