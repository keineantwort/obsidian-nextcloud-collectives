// Where the note of a new sub-page goes (ONC-89, architecture §11): the target of each page type, the
// refusal of unusable and reserved titles, and the collision check against files and folders.
import { describe, expect, it } from 'vitest';
import { planLocalSubpagePath } from '../../src/mapping/newPage';

const none = (): boolean => false;

describe('planLocalSubpagePath: target of the new note', () => {
	it('sends a sub-page of a leaf note into a neighbour folder named after the page', () => {
		expect(planLocalSubpagePath('Coll/A.md', 'Kind', none)).toEqual({ ok: true, name: 'Kind', path: 'Coll/A/Kind.md' });
	});

	it('sends a sub-page of a folder note into the folder the page already owns', () => {
		expect(planLocalSubpagePath('Coll/Proc/Proc.md', 'Kind', none)).toEqual({ ok: true, name: 'Kind', path: 'Coll/Proc/Kind.md' });
	});

	it('sends a sub-page of the start page to the top level of the collective', () => {
		expect(planLocalSubpagePath('Coll/Coll.md', 'Kind', none)).toEqual({ ok: true, name: 'Kind', path: 'Coll/Kind.md' });
	});

	it('makes the title usable as a file name, and drops a typed .md', () => {
		expect(planLocalSubpagePath('Coll/A.md', ' a/b: c.md ', none)).toEqual({ ok: true, name: 'a_b_ c', path: 'Coll/A/a_b_ c.md' });
	});

	it('keeps a hostile title inside the target folder: no path segment can escape', () => {
		const plan = planLocalSubpagePath('Coll/A.md', '../../../Böses', none);

		expect(plan).toMatchObject({ ok: true, name: '_._.._.._Böses', path: 'Coll/A/_._.._.._Böses.md' });
	});
});

describe('planLocalSubpagePath: unusable titles', () => {
	it('refuses a title of whitespace only', () => {
		expect(planLocalSubpagePath('Coll/A.md', '  ', none)).toEqual({ ok: false, reason: 'empty' });
	});

	it('refuses the name of the page’s own folder note, before the folder exists', () => {
		expect(planLocalSubpagePath('Coll/A.md', 'a', none)).toEqual({ ok: false, reason: 'reserved' });
		expect(planLocalSubpagePath('Coll/A.md', 'A.md', none)).toEqual({ ok: false, reason: 'reserved' });
		expect(planLocalSubpagePath('Coll/Proc/Proc.md', 'proc', none)).toEqual({ ok: false, reason: 'reserved' });
		expect(planLocalSubpagePath('Coll/Coll.md', 'COLL', none)).toEqual({ ok: false, reason: 'reserved' });
	});

	it('refuses a title that only the cleaned name turns into the folder note’s name', () => {
		expect(planLocalSubpagePath('Coll/A.md', 'a .md', none)).toEqual({ ok: false, reason: 'reserved' });
	});

	it('refuses a title whose note or folder is already there', () => {
		expect(planLocalSubpagePath('Coll/A.md', 'Kind', (path) => path === 'Coll/A/Kind.md')).toEqual({ ok: false, reason: 'exists' });
		expect(planLocalSubpagePath('Coll/A.md', 'Kind', (path) => path === 'Coll/A/Kind')).toEqual({ ok: false, reason: 'exists' });
	});
});
