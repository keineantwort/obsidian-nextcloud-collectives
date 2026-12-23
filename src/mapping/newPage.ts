// The note of a new sub-page below a page (architecture §11): where it goes and whether its title is usable. Pure: no
// Obsidian, no network.
import { pathKey, sanitizeName } from './paths';
import { isFolderPageNote, isLandingNote, noteStem } from './renamePage';

/** Why a title cannot be used: no usable name; the name of the page's own folder note; a file or folder of that name is there. */
export type NewPageReason = 'empty' | 'reserved' | 'exists';

export type NewPagePlan =
	| { ok: true; name: string; path: string }
	| { ok: false; reason: NewPageReason };

/**
 * Where the note of a new sub-page below `notePath` goes, named after `title`: into the folder of the page (folder note
 * and start page) or into a new neighbour folder of the same name (a leaf note). `exists` answers for any path in the
 * vault (files and folders). The name of the page's own folder note is reserved: below 'Coll/A.md' the name 'a' would
 * collide with 'Coll/A/A.md' once the note moves into its folder.
 */
export function planLocalSubpagePath(notePath: string, title: string, exists: (path: string) => boolean): NewPagePlan {
	const typed = title.trim();
	const name = sanitizeName(typed.endsWith('.md') ? typed.slice(0, -'.md'.length) : typed);
	if (typed === '' || name.trim() === '') return { ok: false, reason: 'empty' };
	if (pathKey(name) === pathKey(noteStem(notePath))) return { ok: false, reason: 'reserved' };
	const segments = notePath.split('/');
	const folder = isFolderPageNote(notePath) || isLandingNote(notePath)
		? segments.slice(0, -1).join('/')
		: `${segments.slice(0, -1).join('/')}/${noteStem(notePath)}`;
	const path = `${folder}/${name}.md`;
	if (exists(path) || exists(`${folder}/${name}`)) return { ok: false, reason: 'exists' };
	return { ok: true, name, path };
}