// Page links between the Collectives format and Obsidian wikilinks (architecture §9.1–9.3, ADR 0008, ADR 0020, ADR 0036). Pure:
// no Obsidian, no network imports. The index of pages comes from the caller.
import slug from 'slug';
import type { CollectiveId, PageId } from '../api/types';
import { ConfigError } from '../util/errors';
import { attachmentUrl, parseAttachmentUrl } from './attachments';
import type { AttachmentIndex } from './attachments';
import { pathKey } from './paths';

/** A page a link can point to. */
export interface LinkTarget {
	pageId: PageId;
	collectiveId: CollectiveId;
	/** Collective slug as used in URLs (`{slug}-{collectiveId}`). */
	collectiveSlug: string;
	/** Page slug as used in URLs (`{slug}-{pageId}`). */
	slug: string;
	/** True for the landing page of the collective. */
	landing: boolean;
	title: string;
	/** Path of the Markdown file inside the collective folder, e.g. 'Prozesse/Urlaub.md' or 'Prozesse/Readme.md'. */
	remotePath: string;
	/** Vault path of the note, or null if the page has no local file. */
	localPath: string | null;
	/** WebDAV folder of the collective, e.g. '.Collectives/Handbuch'; only the supply of headings reads it. */
	collectivePath?: string;
	/** Visible heading texts of the page in document order (Text extractHeadings); undefined = not known. */
	headings?: string[];
}

/** Everything that is known about pages for link conversion. */
export class LinkIndex {
	private readonly byPageId = new Map<number, LinkTarget>();
	private readonly byLocalKey = new Map<string, LinkTarget>();
	private readonly byRemoteKey = new Map<string, LinkTarget>();
	private readonly byBase = new Map<string, LinkTarget[]>();
	private readonly landings = new Map<number, LinkTarget>();
	private readonly origin: string | null;
	/** Path the server lives under ('' at the web root, '/nextcloud' for a sub-path install). */
	readonly basePath: string;
	/** Attachments (embeds of files); without it, embeds are left alone. */
	readonly attachments: AttachmentIndex | undefined;

	/** `serverUrl`: absolute links count as internal only for this server (scheme and host, no path). */
	constructor(targets: readonly LinkTarget[], serverUrl?: string, attachments?: AttachmentIndex) {
		this.attachments = attachments;
		this.origin = serverUrl === undefined ? null : originOf(serverUrl);
		this.basePath = serverUrl === undefined ? '' : basePathOf(serverUrl);
		for (const target of targets) {
			this.byPageId.set(target.pageId, target);
			this.byRemoteKey.set(`${target.collectiveId}/${target.remotePath}`, target);
			if (target.landing) this.landings.set(target.collectiveId, target);
			if (target.localPath === null) continue;
			const stem = stripMd(target.localPath);
			this.byLocalKey.set(pathKey(stem), target);
			const base = pathKey(stem.slice(stem.lastIndexOf('/') + 1));
			this.byBase.set(base, [...(this.byBase.get(base) ?? []), target]);
		}
	}

	/** True if an absolute URL points to the configured server (always true if none was given). */
	isOwnOrigin(url: string): boolean {
		return this.origin === null || originOf(url) === this.origin;
	}

	get(pageId: PageId): LinkTarget | undefined {
		return this.byPageId.get(pageId);
	}

	landingOf(collectiveId: CollectiveId): LinkTarget | undefined {
		return this.landings.get(collectiveId);
	}

	/** A page by its file inside a collective (case-sensitive, like the server). */
	byRemotePath(collectiveId: CollectiveId, path: string): LinkTarget | undefined {
		return this.byRemoteKey.get(`${collectiveId}/${path}`);
	}

	/**
	 * A page by the name of a link in a note at `fromPath`, like Obsidian resolves it: the path from the vault root, then
	 * relative to the note's folder, then a file name that only one synced page has. Ambiguous names are not resolved.
	 */
	byLocalName(name: string, fromPath: string): LinkTarget | undefined {
		const stem = stripMd(name.trim());
		if (stem === '') return undefined;
		const direct = this.byLocalKey.get(pathKey(stem));
		if (direct !== undefined) return direct;
		const relative = this.byLocalKey.get(pathKey(normalizePath(`${folderOf(fromPath)}/${stem}`)));
		if (relative !== undefined) return relative;
		if (stem.includes('/')) return undefined;
		const named = this.byBase.get(pathKey(stem));
		return named !== undefined && named.length === 1 ? named[0] : undefined;
	}

	/** Records the heading texts of a page (document order); a pass supplies them from the texts it reads. */
	setHeadings(pageId: PageId, headings: string[]): void {
		const target = this.byPageId.get(pageId);
		if (target !== undefined) target.headings = headings;
	}
}

/** The page whose text is converted. */
export interface LinkContext {
	index: LinkIndex;
	sourceId: PageId;
}

// ---------------------------------------------------------------------------
// Heading anchors (architecture §9.2/9.3, ADR 0020 and 0036)
// ---------------------------------------------------------------------------

/**
 * The server anchor of every heading: `h-` + the `slug` result of the text and `--N` for the Nth heading with the same
 * slug base (Text extractHeadings). `Slug` emits no '--', so a counter cannot collide with a first id.
 */
function serverAnchors(headings: readonly string[]): string[] {
	const counter = new Map<string, number>();
	const anchors: string[] = [];
	for (const text of headings) {
		const base = slug(text);
		const seen = counter.get(base) ?? 0;
		counter.set(base, seen + 1);
		anchors.push(seen === 0 ? `h-${base}` : `h-${base}--${seen}`);
	}
	return anchors;
}

/**
 * Folds spaces and hyphens together and ignores the case: what a separator- and case-insensitive heading lookup does
 * not tell apart. Obsidian's lookup is not established (architecture §9.2), so only the destinations both readings
 * share are mapped.
 */
function foldHeading(text: string): string {
	return text.toLowerCase().replace(/[\s-]+/g, '-');
}

/** False where a wikilink cannot express the heading text (`|` separates the alias, brackets and newlines break it). */
function wikilinkSafe(text: string): boolean {
	return !/[[\]|\n]/.test(text);
}

function firstExact(headings: readonly string[], text: string): number {
	return headings.indexOf(text);
}

function firstFold(headings: readonly string[], text: string): number {
	const fold = foldHeading(text);
	return headings.findIndex((heading) => foldHeading(heading) === fold);
}

/**
 * The heading text a server anchor addresses, or null where the anchor stays as it is: no heading generates it, a
 * wikilink spelling could address a different heading first (later duplicates, and pairs like 'A B' and 'A-B'), or the
 * text cannot be written as a wikilink (`|` and the like).
 */
function headingForAnchor(anchor: string, headings: readonly string[] | undefined): string | null {
	if (headings === undefined) return null;
	const at = serverAnchors(headings).indexOf(anchor);
	if (at === -1) return null;
	const text = headings[at] ?? '';
	if (!wikilinkSafe(text)) return null;
	return firstExact(headings, text) === at && firstFold(headings, text) === at ? text : null;
}

/**
 * The server anchor of the heading a link text names, or null where the fragment stays (URL-encoded) as it is: the
 * headings are not known, no heading matches, the exact and the separator- and case-insensitive lookup give different
 * pages, or the heading text cannot be written as a wikilink.
 */
function anchorForHeading(text: string, headings: readonly string[] | undefined): string | null {
	if (headings === undefined || !wikilinkSafe(text)) return null;
	const exact = firstExact(headings, text);
	if (exact !== firstFold(headings, text)) return null;
	return exact === -1 ? null : serverAnchors(headings)[exact] ?? null;
}

// ---------------------------------------------------------------------------
// Text regions
// ---------------------------------------------------------------------------

const FRONTMATTER = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const BACKTICKS = /`+/;

/** Applies `fn` to the parts of a text that are neither frontmatter, fenced code nor inline code. */
function mapProse(text: string, fn: (prose: string) => string): string {
	const front = FRONTMATTER.exec(text)?.[0] ?? '';
	const lines = text.slice(front.length).match(/[^\n]*\n|[^\n]+$/g) ?? [];
	let out = front;
	let prose = '';
	let fence: string | null = null;
	const flush = (): void => {
		out += mapInline(prose, fn);
		prose = '';
	};
	for (const line of lines) {
		const marker = FENCE.exec(line)?.[1];
		if (fence === null) {
			if (marker === undefined) {
				prose += line;
				continue;
			}
			flush();
			fence = marker;
			out += line;
		} else {
			out += line;
			const closing = FENCE.exec(line)?.[1];
			if (closing !== undefined && closing[0] === fence[0] && closing.length >= fence.length && line.trim() === closing) fence = null;
		}
	}
	flush();
	return out;
}

/** Applies `fn` outside inline code spans: a run of backticks up to the next run of the same length. */
function mapInline(prose: string, fn: (part: string) => string): string {
	let out = '';
	let last = 0;
	let from = 0;
	for (;;) {
		const open = BACKTICKS.exec(prose.slice(from));
		if (open === null) break;
		const start = from + open.index;
		const run = open[0];
		const close = closingRun(prose, start + run.length, run.length);
		if (close === -1) {
			from = start + run.length;
			continue;
		}
		out += fn(prose.slice(last, start)) + prose.slice(start, close + run.length);
		last = close + run.length;
		from = last;
	}
	return out + fn(prose.slice(last));
}

/** Index of the next run of exactly `length` backticks at or after `from`, or -1. */
function closingRun(text: string, from: number, length: number): number {
	let i = text.indexOf('`', from);
	while (i !== -1) {
		let end = i;
		while (text[end] === '`') end++;
		if (end - i === length) return i;
		i = text.indexOf('`', end);
	}
	return -1;
}

// ---------------------------------------------------------------------------
// Remote → local
// ---------------------------------------------------------------------------

/** `[text](url)` that is not an image. The url has no spaces and no parentheses (the plugin encodes both). */
const MD_LINK = /(!?)\[([^[\]\n]*)\]\(([^()\s]+)\)/g;

/** Page links of the remote format → `[[Vault/Pfad/Seite|Linktext]]`. Links that cannot be resolved stay as they are. */
export function linksToLocal(remote: string, links: LinkContext | undefined): string {
	if (links === undefined) return remote;
	const source = links.index.get(links.sourceId);
	return mapProse(remote, (prose) =>
		prose.replace(MD_LINK, (whole: string, bang: string, text: string, url: string) => {
			if (bang !== '') return embedToLocal(text, url, links) ?? whole;
			const target = resolveRemoteUrl(url, links.index, source);
			if (target?.localPath == null || /[[\]|]/.test(text)) return whole;
			const name = stripMd(target.localPath);
			const fragment = anchorOf(url) === '' ? '' : decodeAnchor(anchorOf(url));
			if (fragment === '') return text === target.title || text === '' ? `[[${name}]]` : `[[${name}|${text}]]`;
			const heading = `#${headingForAnchor(fragment, target.headings) ?? fragment}`;
			if (/[[\]|\n]/.test(heading)) return whole;
			return text === target.title || text === '' ? `[[${name}${heading}]]` : `[[${name}${heading}|${text}]]`;
		}),
	);
}

/** The page a remote link points to (relative with fileId, relative path, absolute or root-relative Collectives URL). */
function resolveRemoteUrl(url: string, index: LinkIndex, source: LinkTarget | undefined): LinkTarget | undefined {
	const [beforeAnchor = ''] = url.split('#');
	const [path = '', query = ''] = beforeAnchor.split('?');
	const urlPath = /^https?:\/\/[^/]+(\/.*)?$/i.exec(path);
	if (urlPath !== null && !index.isOwnOrigin(path)) return undefined;
	const rooted = urlPath !== null ? (urlPath[1] ?? '') : path.startsWith('/') ? path : null;
	if (rooted !== null) {
		if (index.basePath !== '' && !rooted.startsWith(`${index.basePath}/`)) return undefined;
		return resolveCollectivesUrl(rooted.slice(index.basePath.length), index, source);
	}
	if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path === '') return undefined;
	const fileId = /(?:^|&)fileId=(\d+)(?:&|$)/.exec(query)?.[1];
	// Relative links stay inside the collective: a crafted fileId must not reach the user's other collectives.
	if (fileId !== undefined) return sameCollective(index.get(Number(fileId) as PageId), source);
	if (source === undefined || !path.endsWith('.md')) return undefined;
	const target = normalizePath(`${folderOf(source.remotePath)}/${safeDecode(path)}`);
	return index.byRemotePath(source.collectiveId, target);
}

/** `/index.php/apps/collectives/{collective}/{parent}-{id}/{page}-{id}`: the page is the id after the last dash. */
function resolveCollectivesUrl(path: string, index: LinkIndex, source: LinkTarget | undefined): LinkTarget | undefined {
	const match = /^\/(?:index\.php\/)?apps\/collectives\/(.+)$/.exec(path);
	if (match?.[1] === undefined) return undefined;
	const segments = match[1].split('/').filter((segment) => segment !== '');
	const last = segments[segments.length - 1];
	if (last === undefined) return undefined;
	const id = /-(\d+)$/.exec(last)?.[1];
	if (id === undefined) return undefined;
	const target = segments.length === 1 ? index.landingOf(Number(id) as CollectiveId) : index.get(Number(id) as PageId);
	if (target === undefined || (segments.length > 1 && target.landing)) return undefined;
	// Into another collective only if the URL names it right (`{slug}-{id}`), so ids alone cannot probe other collectives.
	if (source?.collectiveId === target.collectiveId) return target;
	return safeDecode(segments[0] ?? '') === `${target.collectiveSlug}-${target.collectiveId}` ? target : undefined;
}

// ---------------------------------------------------------------------------
// Local → remote
// ---------------------------------------------------------------------------

const WIKILINK = /(!?)\[\[([^[\]|#\n]+)(?:#([^[\]|\n]*))?(?:\|([^[\]\n]*))?\]\]/g;

/**
 * Wikilinks and Markdown links to synced notes → the remote format (ADR 0008): relative path with `?fileId=` in the same
 * collective, root-relative Collectives URL into another one. Links to anything else stay as they are.
 */
export function linksToRemote(local: string, links: LinkContext | undefined): string {
	if (links === undefined) return local;
	const source = links.index.get(links.sourceId);
	if (source === undefined) return local;
	return mapProse(local, (prose) => {
		const wiki = prose.replace(WIKILINK, (whole: string, bang: string, name: string, heading: string | undefined, alias: string | undefined) => {
			if (bang !== '') return (heading === undefined ? embedToRemote(name, alias, source.localPath ?? '', links) : null) ?? whole;
			const target = links.index.byLocalName(name, source.localPath ?? '');
			if (target === undefined) return whole;
			return remoteLink(source, target, alias?.trim() || target.title, heading, links.index.basePath) ?? whole;
		});
		return wiki.replace(MD_LINK, (whole: string, bang: string, text: string, url: string) => {
			if (bang !== '') return markdownEmbedToRemote(text, url, source.localPath ?? '', links) ?? whole;
			const parsed = parseLocalMarkdownUrl(url);
			if (parsed === null) return whole;
			const target = links.index.byLocalName(parsed.path, source.localPath ?? '');
			if (target === undefined) return whole;
			return remoteLink(source, target, text === '' ? target.title : text, parsed.heading, links.index.basePath) ?? whole;
		});
	});
}

/** A Markdown link to a note: path (decoded, with '.md') and heading. Null for URLs, anchors and links with a fileId. */
function parseLocalMarkdownUrl(url: string): { path: string; heading: string | undefined } | null {
	if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(url)) return null;
	const hash = url.indexOf('#');
	const path = hash === -1 ? url : url.slice(0, hash);
	if (path.includes('?') || !path.endsWith('.md')) return null;
	return { path: safeDecode(path), heading: hash === -1 ? undefined : decodeAnchor(url.slice(hash + 1)) };
}

/**
 * The pages that anchor links in `text` point to — Collectives links of the remote format, or wikilinks and Markdown links
 * of a note. Their heading texts must be known before the text is converted or hashed (architecture §9).
 */
export function anchorTargets(text: string, form: 'local' | 'remote', links: LinkContext): PageId[] {
	const source = links.index.get(links.sourceId);
	const found = new Set<PageId>();
	mapProse(text, (prose) => {
		if (form === 'remote') {
			for (const match of prose.matchAll(MD_LINK)) {
				const url = match[3] ?? '';
				if (match[1] !== '' || anchorOf(url) === '') continue;
				const target = resolveRemoteUrl(url, links.index, source);
				if (target !== undefined) found.add(target.pageId);
			}
			return prose;
		}
		for (const match of prose.matchAll(WIKILINK)) {
			if (match[1] !== '' || match[2] === undefined || match[3] === undefined || match[3] === '') continue;
			const target = links.index.byLocalName(match[2], source?.localPath ?? '');
			if (target !== undefined) found.add(target.pageId);
		}
		for (const match of prose.matchAll(MD_LINK)) {
			const parsed = match[3] === undefined || match[1] !== '' ? null : parseLocalMarkdownUrl(match[3]);
			if (parsed?.heading === undefined || parsed.heading === '') continue;
			const target = links.index.byLocalName(parsed.path, source?.localPath ?? '');
			if (target !== undefined) found.add(target.pageId);
		}
		return prose;
	});
	return [...found];
}

function remoteLink(source: LinkTarget, target: LinkTarget, text: string, heading: string | undefined, basePath: string): string | null {
	if (/[[\]\n]/.test(text)) return null;
	const anchor = heading === undefined || heading === '' ? '' : `#${anchorForHeading(heading, target.headings) ?? encodeAnchor(heading)}`;
	if (source.collectiveId === target.collectiveId) {
		const relative = relativePath(folderOf(source.remotePath), target.remotePath);
		return `[${text}](${encodePath(relative)}?fileId=${target.pageId}${anchor})`;
	}
	const base = `${basePath}/apps/collectives/${encodeURIComponent(target.collectiveSlug)}-${target.collectiveId}`;
	return `[${text}](${target.landing ? base : `${base}/${encodeURIComponent(target.slug)}-${target.pageId}`}${anchor})`;
}

/**
 * Absolute URL of a page in the Collectives web app ("Open current page in Collectives", architecture §11):
 * `{server}{basePath}/index.php/apps/collectives/{slug}-{id}`. For the landing page of a collective (`page` left out) the
 * collective segment is the whole URL. Slugs arrive unvalidated and are encoded safely per path segment (`encodeSegment`).
 * The index.php form is documented in `docs/api-notes.md` §14 as not yet verified. A server URL without an origin is a
 * configuration error, not a guessed URL.
 */
export function collectivesWebUrl(
	serverUrl: string,
	collective: { slug: string; id: CollectiveId },
	page?: { slug: string; id: PageId },
): string {
	const origin = originOf(serverUrl);
	if (origin === null) throw new ConfigError('serverUrl', 'invalid');
	const base = `${origin}${basePathOf(serverUrl)}/index.php/apps/collectives/${encodeSegment(`${collective.slug}-${collective.id}`)}`;
	return page === undefined ? base : `${base}/${encodeSegment(`${page.slug}-${page.id}`)}`;
}

// ---------------------------------------------------------------------------
// Attachments (embeds of files, ADR 0021)
// ---------------------------------------------------------------------------

/** `![alt](.attachments.{id}/name)` of the page → `![[path]]` (`![[path|alt]]` if the alt text is not the file name). */
function embedToLocal(alt: string, url: string, links: LinkContext): string | null {
	const attachment = parseAttachmentUrl(url);
	if (links.index.attachments === undefined || attachment === null || attachment.pageId !== links.sourceId) return null;
	const path = links.index.attachments.localPath(links.sourceId, attachment.name);
	if (path === undefined || /[[\]|#^\n]/.test(path) || /[[\]|\n]/.test(alt)) return null;
	return alt === '' || alt === attachment.name ? `![[${path}]]` : `![[${path}|${alt}]]`;
}

/** `![[file]]` / `![[file|alt]]` of an attachment file → `![alt](.attachments.{id}/name)`. */
function embedToRemote(target: string, alias: string | undefined, fromPath: string, links: LinkContext): string | null {
	const found = links.index.attachments?.resolve(target, fromPath, links.sourceId);
	if (found === undefined) return null;
	const alt = alias?.trim() || found.name;
	return /[[\]\n]/.test(alt) ? null : `![${alt}](${attachmentUrl(links.sourceId, found.name)})`;
}

/** `![alt](path/to/file.png)` of an attachment file → `![alt](.attachments.{id}/name)`. */
function markdownEmbedToRemote(alt: string, url: string, fromPath: string, links: LinkContext): string | null {
	if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(url)) return null;
	const found = links.index.attachments?.resolve(safeDecode(url), fromPath, links.sourceId);
	if (found === undefined) return null;
	return `![${alt === '' ? found.name : alt}](${attachmentUrl(links.sourceId, found.name)})`;
}

/** Names of the files the remote text of a page embeds with `![…](.attachments.{pageId}/name)`. */
export function attachmentRefs(remote: string, pageId: PageId): string[] {
	const names = new Set<string>();
	mapProse(remote, (prose) => {
		for (const match of prose.matchAll(MD_LINK)) {
			const attachment = match[1] === '!' && match[3] !== undefined ? parseAttachmentUrl(match[3]) : null;
			if (attachment?.pageId === pageId) names.add(attachment.name);
		}
		return prose;
	});
	return [...names];
}

/**
 * The embeds of a note that stand for attachments of its page: name → the vault file it points to, or null where the file is
 * not in the vault. Looked at with the same rules as linksToRemote.
 */
export function embeddedFiles(local: string, links: LinkContext): Map<string, string | null> {
	const found = new Map<string, string | null>();
	const source = links.index.get(links.sourceId);
	const attachments = links.index.attachments;
	if (source === undefined || attachments === undefined) return found;
	const fromPath = source.localPath ?? '';
	mapProse(local, (prose) => {
		for (const match of prose.matchAll(WIKILINK)) {
			if (match[1] !== '!' || match[2] === undefined || match[3] !== undefined) continue;
			const embed = attachments.resolve(match[2], fromPath, links.sourceId);
			if (embed !== undefined) found.set(embed.name, embed.path);
		}
		for (const match of prose.matchAll(MD_LINK)) {
			if (match[1] !== '!' || match[3] === undefined || /^([a-z][a-z0-9+.-]*:|\/|#)/i.test(match[3])) continue;
			const embed = attachments.resolve(safeDecode(match[3]), fromPath, links.sourceId);
			if (embed !== undefined) found.set(embed.name, embed.path);
		}
		return prose;
	});
	return found;
}

// ---------------------------------------------------------------------------
// Paths and encoding
// ---------------------------------------------------------------------------

function stripMd(path: string): string {
	return path.toLowerCase().endsWith('.md') ? path.slice(0, -'.md'.length) : path;
}

function folderOf(path: string): string {
	const slash = path.lastIndexOf('/');
	return slash === -1 ? '' : path.slice(0, slash);
}

/** Resolves '.' and '..' segments; leading '..' beyond the root are dropped. */
function normalizePath(path: string): string {
	const out: string[] = [];
	for (const segment of path.split('/')) {
		if (segment === '' || segment === '.') continue;
		if (segment === '..') out.pop();
		else out.push(segment);
	}
	return out.join('/');
}

/** Path from folder `from` to the file `to` (both inside one collective). */
function relativePath(from: string, to: string): string {
	const a = from === '' ? [] : from.split('/');
	const b = to.split('/');
	let common = 0;
	while (common < a.length && common < b.length - 1 && a[common] === b[common]) common++;
	return [...a.slice(common).map(() => '..'), ...b.slice(common)].join('/');
}

function encodePath(path: string): string {
	return path.split('/').map(encodeSegment).join('/');
}

/** encodeURIComponent plus the characters it keeps but a Markdown link destination cannot hold. */
function encodeSegment(segment: string): string {
	return encodeURIComponent(segment).replace(/[()'!*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeAnchor(heading: string): string {
	return encodeSegment(heading);
}

function decodeAnchor(anchor: string): string {
	return safeDecode(anchor);
}

function anchorOf(url: string): string {
	const hash = url.indexOf('#');
	return hash === -1 ? '' : url.slice(hash + 1);
}

function safeDecode(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

function sameCollective(target: LinkTarget | undefined, source: LinkTarget | undefined): LinkTarget | undefined {
	return target !== undefined && source !== undefined && target.collectiveId === source.collectiveId ? target : undefined;
}

/** Lower-case scheme and host (with port) of an absolute URL, or null. */
function originOf(url: string): string | null {
	const match = /^(https?):\/\/([^/?#]+)/i.exec(url);
	return match?.[1] === undefined || match[2] === undefined ? null : `${match[1]}://${match[2]}`.toLowerCase();
}

/** Path part of the server URL without a trailing slash ('' if none). */
function basePathOf(url: string): string {
	const match = /^https?:\/\/[^/?#]+(\/[^?#]*)?/i.exec(url);
	return (match?.[1] ?? '').replace(/\/+$/, '');
}
