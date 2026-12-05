// Supplies the heading texts the link index maps anchors with (architecture §9.2/9.3, ADR 0036): those of the page whose
// text is read and of the pages its anchor links point to. Content comes through the injected vault and WebDAV.
import type { WebdavClient } from '../api/webdavClient';
import { anchorTargets } from '../mapping/links';
import type { LinkContext, LinkTarget } from '../mapping/links';
import { errorLogFields, isRunFatal } from '../util/errors';
import type { Logger } from '../util/logger';
import type { VaultWriter } from './executorDeps';

/** The I/O a heading read needs; without a WebDAV client only local notes are read. */
export interface HeadingSupply {
	vault: Pick<VaultWriter, 'read' | 'exists'>;
	webdav?: Pick<WebdavClient, 'get'>;
	log: Logger;
}

/**
 * Visible heading texts of a Markdown text in document order, without the '#' marks, following Text's extractHeadings:
 * ATX headings outside fenced code and outside details/blockquote regions (their headings are hidden there) and without
 * empty texts. The heading text is the line as written.
 */
export function extractHeadings(text: string): string[] {
	const front = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text)?.[0] ?? '';
	const headings: string[] = [];
	let fence: string | null = null;
	let hidden: RegExp | null = null;
	for (const line of text.slice(front.length).split('\n')) {
		const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
		if (fence !== null) {
			if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null;
			continue;
		}
		if (marker !== undefined) {
			fence = marker;
			continue;
		}
		if (hidden !== null) {
			if (hidden.test(line)) hidden = null;
			continue;
		}
		const opens = /<(details|blockquote)(?:\s[^>]*)?>/i.exec(line);
		if (opens?.[1] !== undefined) {
			const name = opens[1].toLowerCase();
			hidden = new RegExp(`</${name}>`, 'i');
			continue;
		}
		const captured = /^ {0,3}#{1,6}(?:[ \t]+(.*)|[ \t]*)$/.exec(line)?.[1];
		if (captured === undefined) continue;
		const heading = captured.replace(/[ \t]+#+[ \t]*$/, '').trim();
		if (heading !== '') headings.push(heading);
	}
	return headings;
}

/**
 * Fills the link index with the heading texts `text` needs for its conversions and hashes: its own page's ones (links
 * can address its own headings) and those of the pages its anchor links point to. A page whose text cannot be read
 * stays unknown; its anchors are then left unchanged.
 */
export async function supplyHeadings(text: string, form: 'local' | 'remote', links: LinkContext | undefined, deps: HeadingSupply): Promise<void> {
	if (links === undefined) return;
	links.index.setHeadings(links.sourceId, extractHeadings(text));
	for (const pageId of anchorTargets(text, form, links)) {
		const target = links.index.get(pageId);
		// Links to a page without a local file are never converted and never hashed over: its headings are not needed.
		if (target === undefined || target.headings !== undefined || target.localPath === null) continue;
		const headings = await readHeadings(target, deps);
		if (headings !== null) links.index.setHeadings(pageId, headings);
	}
}

/** The heading texts of a page from its note if there is one, else its server text. Null if the text cannot be read. */
async function readHeadings(target: LinkTarget, deps: HeadingSupply): Promise<string[] | null> {
	if (target.localPath !== null && deps.vault.exists(target.localPath)) {
		return extractHeadings(await deps.vault.read(target.localPath));
	}
	if (target.collectivePath === undefined || deps.webdav === undefined) return null;
	try {
		const file = await deps.webdav.get(`${target.collectivePath}/${target.remotePath}`);
		return extractHeadings(file.content);
	} catch (err) {
		if (isRunFatal(err)) throw err;
		deps.log.warn('Headings of a link target could not be read', { pageId: target.pageId, ...errorLogFields(err) });
		return null;
	}
}