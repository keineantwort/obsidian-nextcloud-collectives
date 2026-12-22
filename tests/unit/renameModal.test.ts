// @vitest-environment jsdom
// The name dialog behind "Rename page" and "Create sub-page" (ONC-89): live validation, apply, cancel,
// dismissal. Driven through the real promptName and the DOM of the jsdom environment.
import { afterEach, describe, expect, it } from 'vitest';
import type { App } from 'obsidian';
import { openModals } from '../stubs/obsidian';
import { promptName } from '../../src/ui/renameModal';

const TEXTS = { title: 'Name', label: 'Title', apply: 'Apply', cancel: 'Cancel' };

/** Asks for a name; the built-in check refuses only 'a'. */
function ask(current = ''): Promise<string | undefined> {
	return promptName({} as App, TEXTS, current, (name) => (name === 'a' ? 'already taken' : null));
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

function type(value: string): void {
	const el = input();
	el.value = value;
	el.dispatchEvent(new Event('input'));
}

afterEach(() => {
	for (const modal of [...openModals]) modal.close();
});

describe('promptName', () => {
	it('resolves with the typed name when the dialog is applied, and closes', async () => {
		const asked = ask();

		type('Neu');
		button('Apply').click();
		await expect(asked).resolves.toBe('Neu');
		expect(openModals).toEqual([]);
	});

	it('resolves with the name when Enter is pressed', async () => {
		const asked = ask();

		type('Neu');
		input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
		await expect(asked).resolves.toBe('Neu');
	});

	it('resolves undefined when the dialog is cancelled', async () => {
		const asked = ask();

		type('Neu');
		button('Cancel').click();
		await expect(asked).resolves.toBeUndefined();
		expect(openModals).toEqual([]);
	});

	it('resolves undefined when the dialog is dismissed without a choice', async () => {
		const asked = ask();

		type('Neu');
		openModals[0]?.close();

		await expect(asked).resolves.toBeUndefined();
	});

	it('shows the problem of an unusable name and refuses to apply it, until the name is usable', async () => {
		const asked = ask();

		type('a');
		expect(message().textContent).toBe('already taken');
		expect(button('Apply').disabled).toBe(true);

		button('Apply').click();
		await Promise.resolve();
		expect(openModals).toHaveLength(1);

		type('b');
		expect(message().textContent).toBe('');
		expect(button('Apply').disabled).toBe(false);

		button('Apply').click();
		await expect(asked).resolves.toBe('b');
	});

	it('checks the pre-filled current name before the first input', () => {
		void ask('a');

		expect(message().textContent).toBe('already taken');
		expect(button('Apply').disabled).toBe(true);
	});
});
