// ONC-36: reproducing tests for a lost response to POST .../pages and the following sync run.
// The fake server creates the page on POST and then drops the response; the next run sees an unknown remote page.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { HttpRequest, HttpResponse, RequestFn } from '../../src/api/http';
import { readPageId, stripNcMeta, toRemote } from '../../src/mapping/frontmatter';
import { planSync } from '../../src/sync/planner';
import { StateStore } from '../../src/sync/stateStore';
import type { StateFile } from '../../src/sync/stateStore';
import type { SyncState } from '../../src/sync/state';
import { runSync } from '../../src/sync/syncRun';
import type { SyncRunDeps } from '../../src/sync/syncRun';
import { createTranslator } from '../../src/i18n';
import { Logger } from '../../src/util/logger';
import { MemoryVault } from '../fakes/memoryVault';
import { asCollectiveId, asPageId, collective, inputFor, localFile, opsOf, page, pageState, remote, remoteCollective, startPage, syncState } from '../fakes/plannerFixtures';

const BASE = 'https://cloud.example.com';
const OCS = BASE + '/ocs/v2.php/apps/collectives/api/v1.0';
const DAV_ROOT = BASE + '/remote.php/dav/files/alice-id/';
const NOW = new Date(2026, 9, 16, 14, 30);
const PASSWORD = 'test-password';
const LANDING = 92;
const HANDBUCH = '.Collectives/Handbuch';
const CONFIRMED = { 'Last-Modified': 'Thu, 15 Oct 2026 10:00:00 GMT', Date: 'Fri, 16 Oct 2026 12:30:00 GMT' };

interface FixtureFile { response: { ocs: { data: Record<string, unknown> } } }
function loadData(name: string): Record<string, unknown> {
	const file = JSON.parse(readFileSync(new URL(`../fixtures/m0/${name}`, import.meta.url), 'utf8')) as FixtureFile;
	return file.response.ocs.data;
}
const HANDBUCH_ONLY = (() => {
	const data = loadData('collectives-list.json');
	const all = data['collectives'] as { id: number }[];
	return { collectives: all.filter((c) => c.id === 1) };
})();
const TAGS_FIXTURE = loadData('tags-list.json');

function ocs(data: unknown): HttpResponse {
	return { status: 200, headers: {}, text: JSON.stringify({ ocs: { meta: {}, data } }) };
}
const NOT_FOUND: HttpResponse = { status: 404, headers: {}, text: '' };
const PRECONDITION_FAILED: HttpResponse = { status: 412, headers: {}, text: '' };

/** Minimal raw page as the Collectives API returns it. `size` is 0 for a page whose POST response was lost. */
function rawPage(id: number, title: string, fileName: string, parentId: number, size = 0): Record<string, unknown> {
	return {
		id, slug: `seite-${id}`, title, fileName, parentId, filePath: '', timestamp: 1792138978, size,
		emoji: null, tags: [], subpageOrder: [], lastUserId: null, linkedPageIds: [], trashTimestamp: null,
		collectivePath: HANDBUCH,
	};
}

interface DavFileEntry { content: string; etag: string }

/**
 * Fake Nextcloud for one collective. A POST to .../pages/<parent> creates an empty page on the server; with
 * `dropCreateResponse` the response is lost (the RequestFn rejects), so the client never learns the new page id.
 */
class FakeNextcloud {
	readonly pages: Record<string, unknown>[] = [rawPage(LANDING, 'Handbuch', 'Readme.md', 0, 20)];
	readonly davFiles = new Map<string, DavFileEntry>();
	/** true: the next createPage POST creates the page but its response is lost. */
	dropCreateResponse = false;
	/** true: the first PUT after the lost POST loses the race against another client (412) and its text stays. */
	preconditionRace = false;
	private nextId = 900;
	private putCount = 0;
	private putFailed = false;

	readonly request: RequestFn = async (req) => this.answer(req);

	constructor() {
		this.davFiles.set(`${HANDBUCH}/Readme.md`, { content: 'Startseite\n', etag: '"etag-92"' });
	}

	/** Adds an unknown remote page (as a foreign client or a lost POST would) with its WebDAV file. */
	addUnknownPage(over: { id?: number; title?: string; fileName?: string; parentId?: number; size?: number; content?: string } = {}): Record<string, unknown> {
		const id = over.id ?? this.nextId++;
		const title = over.title ?? 'Recovered';
		const fileName = over.fileName ?? `${title}.md`;
		const content = over.content ?? '';
		const page = rawPage(id, title, fileName, over.parentId ?? LANDING, over.size ?? 0);
		this.pages.push(page);
		this.davFiles.set(`${HANDBUCH}/${fileName}`, { content, etag: `"etag-${id}"` });
		return page;
	}

	/** Simulates a lost POST: the page exists on the server, but the response never reaches the plugin. */
	async lostPost(parentId: number, title: string): Promise<Record<string, unknown>> {
		this.dropCreateResponse = true;
		const req: HttpRequest = { url: `${OCS}/collectives/1/pages/${parentId}`, method: 'POST', headers: {}, body: JSON.stringify({ title }) };
		await expect(this.request(req)).rejects.toThrow();
		this.dropCreateResponse = false;
		const created = this.pages.find((p) => p['title'] === title && p['parentId'] === parentId);
		if (created === undefined) throw new Error('fake server did not create the page on the lost POST');
		return created;
	}

	pageCount(title: string): number {
		return this.pages.filter((p) => p['title'] === title).length;
	}

	private answer(req: HttpRequest): HttpResponse {
		if (req.url === BASE + '/ocs/v2.php/cloud/user') return ocs({ id: 'alice-id' });
		if (req.url === BASE + '/ocs/v2.php/cloud/capabilities') return NOT_FOUND;
		if (req.url === OCS + '/collectives') return ocs(HANDBUCH_ONLY);
		if (req.url === OCS + '/collectives/1/pages') return ocs({ pages: this.pages });
		if (req.url === OCS + '/collectives/1/tags') return ocs(TAGS_FIXTURE);
		const create = /\/collectives\/1\/pages\/(\d+)$/.exec(req.url);
		if (req.method === 'POST' && create?.[1] !== undefined) return this.create(req, Number(create[1]));
		if (req.url.startsWith(DAV_ROOT)) return this.dav(req);
		return NOT_FOUND;
	}

	private create(req: HttpRequest, parentId: number): HttpResponse {
		const body = JSON.parse(req.body ?? '{}') as { title?: string };
		const title = body.title ?? 'Neu';
		const id = this.nextId++;
		const fileName = `${title}.md`;
		this.pages.push(rawPage(id, title, fileName, parentId, 0));
		this.davFiles.set(`${HANDBUCH}/${fileName}`, { content: '', etag: `"etag-${id}"` });
		if (this.dropCreateResponse) throw new Error('network lost the POST response');
		return ocs({ page: this.pages[this.pages.length - 1] });
	}

	private dav(req: HttpRequest): HttpResponse {
		const key = req.url.slice(DAV_ROOT.length).split('/').map((segment) => decodeURIComponent(segment)).join('/');
		if (req.method === 'PUT') return this.put(req, key);
		if (req.method !== 'GET') return { status: 405, headers: {}, text: '' };
		const file = this.davFiles.get(key);
		if (file === undefined) return NOT_FOUND;
		return { status: 200, headers: { ETag: file.etag, ...CONFIRMED }, text: file.content };
	}

	private put(req: HttpRequest, key: string): HttpResponse {
		const file = this.davFiles.get(key);
		if (file === undefined) return NOT_FOUND;
		if (this.preconditionRace && !this.putFailed && key.endsWith('Recovered.md')) {
			// Another client wrote between our GET and our PUT: its text lands and our If-Match is rejected (412).
			this.putFailed = true;
			this.davFiles.set(key, { content: 'Text des anderen Clients\n', etag: '"etag-other"' });
			return PRECONDITION_FAILED;
		}
		if (req.headers['If-Match'] !== file.etag) return PRECONDITION_FAILED;
		this.putCount++;
		const etag = `"etag-put-${this.putCount}"`;
		this.davFiles.set(key, { content: req.body ?? '', etag });
		return { status: 204, headers: { ETag: etag }, text: '' };
	}
}

class FakeStateFile implements StateFile {
	text: string | null = null;
	async read(): Promise<string | null> { return this.text; }
	async write(text: string): Promise<void> { this.text = text; }
}

function makeDeps(server: FakeNextcloud, vault: MemoryVault, stateFile: FakeStateFile, over: Partial<SyncRunDeps> = {}): SyncRunDeps {
	return {
		settings: {
			serverUrl: BASE,
			username: 'alice',
			conflictStrategy: 'conflictFile',
			newFolderBehaviour: 'ignore',
			localDeleteBehaviour: 'ask',
			remoteDeleteBehaviour: 'obsidianTrash',
		},
		readPassword: async () => PASSWORD,
		request: server.request,
		vault,
		stateStore: new StateStore(stateFile),
		confirmInitialSync: vi.fn(async () => true),
		confirm: vi.fn(async () => new Map()),
		t: createTranslator('de'),
		log: new Logger(),
		now: () => NOW,
		dirty: () => new Set<string>(),
		sleep: async () => undefined,
		...over,
	};
}

const NOTE = 'Mein Text\n';
/** What the note becomes on the server: the canonical remote format has no trailing newline (docs/architecture.md). */
const NOTE_REMOTE = toRemote(NOTE);
const NOTE_PATH = 'Handbuch/Recovered.md';

function storedState(stateFile: FakeStateFile): SyncState {
	return JSON.parse(stateFile.text ?? 'null') as SyncState;
}

/**
 * Reproduces the state immediately after a successful POST whose response was lost: a first sync has linked the
 * collective, the user's note exists without nc_page_id, and the server holds the empty page the POST created.
 * Returns everything the following sync needs, plus the id of the page whose response was lost.
 */
async function afterLostPost(): Promise<{ server: FakeNextcloud; vault: MemoryVault; stateFile: FakeStateFile; deps: SyncRunDeps; lostId: number }> {
	const server = new FakeNextcloud();
	const vault = new MemoryVault();
	const stateFile = new FakeStateFile();
	const deps = makeDeps(server, vault, stateFile);
	await runSync(deps);
	vault.seed(NOTE_PATH, NOTE);
	const page = await server.lostPost(LANDING, 'Recovered');
	const lostId = Number(page['id']);
	expect(readPageId(await vault.read(NOTE_PATH))).toBeNull();
	expect(server.davFiles.get(`${HANDBUCH}/Recovered.md`)?.content).toBe('');
	return { server, vault, stateFile, deps, lostId };
}

/** The raw entry of the page whose POST response was lost. */
function lostPage(server: FakeNextcloud, lostId: number): Record<string, unknown> {
	const page = server.pages.find((p) => p['id'] === lostId);
	if (page === undefined) throw new Error(`fake server has no page ${lostId}`);
	return page;
}

describe('ONC-36: lost POST response and following sync', () => {
	it('links the unique empty server page to the existing note and uploads its text, without a second page or conflict copy', async () => {
		const { server, vault, stateFile, deps, lostId } = await afterLostPost();

		await runSync(deps);

		expect(readPageId(await vault.read(NOTE_PATH))).toBe(lostId);
		expect(stripNcMeta(await vault.read(NOTE_PATH))).toBe(NOTE);
		expect(server.davFiles.get(`${HANDBUCH}/Recovered.md`)?.content).toBe(NOTE_REMOTE);
		expect(server.pageCount('Recovered')).toBe(1);
		expect(vault.listFiles().filter((f) => f.path.includes('Konflikt'))).toEqual([]);
		expect(Object.keys(storedState(stateFile).pages)).toContain(String(lostId));
	});

	it('does not link when two unknown sibling pages share the title, and keeps the collision path with a (2) suffix', async () => {
		const { server, vault, deps } = await afterLostPost();
		server.addUnknownPage({ id: 901, title: 'Recovered', fileName: 'Recovered (2).md' });

		await runSync(deps);

		expect(readPageId(await vault.read(NOTE_PATH))).toBeNull();
		expect(vault.listFiles().filter((f) => f.path.includes('Konflikt'))).toHaveLength(1);
		expect(vault.exists('Handbuch/Recovered (2).md')).toBe(true);
		expect(server.pageCount('Recovered')).toBe(2);
		expect(server.davFiles.get(`${HANDBUCH}/Recovered.md`)?.content).toBe('');
		expect(server.davFiles.get(`${HANDBUCH}/Recovered (2).md`)?.content).toBe('');
	});

	it('does not link an unknown page whose parent differs from the landing page', () => {
		const folder = page(10, { title: 'Ordner', fileName: 'Readme.md', filePath: 'Ordner', parentId: asPageId(1) });
		const candidate = page(11, { title: 'Recovered', fileName: 'Recovered.md', parentId: asPageId(10) });
		const input = inputFor({
			remote: remote([remoteCollective(1, 'Coll', [startPage(), folder, candidate])]),
			files: [localFile('Coll/Recovered.md', null)],
		});
		input.paths.targets.set(asPageId(11), { pageId: asPageId(11), collectiveId: asCollectiveId(1), path: 'Coll/Recovered.md' });

		const plan = planSync(input);

		expect(opsOf(plan, 'adopt')).toEqual([]);
		expect(opsOf(plan, 'createConflict').map((op) => op.page.id)).toContain(11);
	});

	it('does not link an unknown page of another collective', () => {
		const foreign = page(21, { title: 'Recovered', fileName: 'Recovered.md', parentId: asPageId(20) });
		const input = inputFor({
			remote: remote([
				remoteCollective(1, 'Coll', [startPage()]),
				{ collective: collective(2, 'Anderes'), pages: [page(20, { title: 'Anderes', fileName: 'Readme.md', parentId: asPageId(0) }), foreign], tags: [] },
			]),
			files: [localFile('Coll/Recovered.md', null)],
		});
		input.paths.targets.set(asPageId(21), { pageId: asPageId(21), collectiveId: asCollectiveId(2), path: 'Coll/Recovered.md' });

		const plan = planSync(input);

		expect(opsOf(plan, 'adopt')).toEqual([]);
		expect(opsOf(plan, 'createConflict').map((op) => op.page.id)).toContain(21);
	});

	it('does not link an unknown page that already has content', () => {
		const candidate = page(11, { title: 'Recovered', fileName: 'Recovered.md', parentId: asPageId(1), size: 42 });
		const input = inputFor({
			remote: remote([remoteCollective(1, 'Coll', [startPage(), candidate])]),
			files: [localFile('Coll/Recovered.md', null)],
		});

		const plan = planSync(input);

		expect(opsOf(plan, 'recover')).toEqual([]);
		expect(opsOf(plan, 'createConflict').map((op) => op.page.id)).toContain(11);
	});

	it('does not link a landing page (parentId 0)', () => {
		const landing = page(2, { title: 'Coll', fileName: 'Readme.md', parentId: asPageId(0) });
		const input = inputFor({
			remote: remote([remoteCollective(1, 'Coll', [landing])]),
			state: syncState({ collectives: [{ collectiveId: asCollectiveId(1), name: 'Coll', localFolder: 'Coll' }], tags: { '1': [] } }),
			files: [localFile('Coll/Coll.md', null)],
		});

		const plan = planSync(input);

		expect(opsOf(plan, 'recover')).toEqual([]);
		expect(opsOf(plan, 'createConflict').map((op) => op.page.id)).toContain(2);
	});

	it('does not claim the file an existing state collision holds', () => {
		const heldPage = page(800, { title: 'Alt', fileName: 'Alt.md', parentId: asPageId(1) });
		const candidate = page(11, { title: 'Recovered', fileName: 'Recovered.md', parentId: asPageId(1) });
		const input = inputFor({
			remote: remote([remoteCollective(1, 'Coll', [startPage(), candidate, heldPage])]),
			state: syncState({
				collectives: [{ collectiveId: asCollectiveId(1), name: 'Coll', localFolder: 'Coll' }],
				pages: [
					pageState(startPage(), 1, 'Coll/Coll.md'),
					pageState(heldPage, 1, 'Coll/Recovered.md', {
						status: 'collision',
						baseHash: '',
						conflictPath: 'Coll/Recovered (Konflikt 2026-10-16 1430).md',
					}),
				],
				tags: { '1': [] },
			}),
			files: [localFile('Coll/Coll.md', 1), localFile('Coll/Recovered.md', null)],
		});

		const plan = planSync(input);

		expect(opsOf(plan, 'recover')).toEqual([]);
		expect(opsOf(plan, 'createConflict').map((op) => op.page.id)).toContain(11);
	});

	it('does not link a note that has moved away from the page target', () => {
		const candidate = page(11, { title: 'Recovered', fileName: 'Recovered.md', parentId: asPageId(1) });
		const input = inputFor({
			remote: remote([remoteCollective(1, 'Coll', [startPage(), candidate])]),
			files: [localFile('Coll/Anders.md', null)],
		});

		const plan = planSync(input);

		expect(opsOf(plan, 'recover')).toEqual([]);
		expect(opsOf(plan, 'create').map((op) => op.path)).toContain('Coll/Recovered.md');
	});

	it('does not link a user file at the suffixed target of a second same-title page: its name differs from the page title', () => {
		const known = page(10, { title: 'Recovered', fileName: 'Recovered.md', parentId: asPageId(1) });
		const candidate = page(11, { title: 'Recovered', fileName: 'Recovered (2).md', parentId: asPageId(1) });
		const input = inputFor({
			remote: remote([remoteCollective(1, 'Coll', [startPage(), known, candidate])]),
			state: syncState({
				collectives: [{ collectiveId: asCollectiveId(1), name: 'Coll', localFolder: 'Coll' }],
				pages: [pageState(startPage(), 1, 'Coll/Coll.md'), pageState(known, 1, 'Coll/Recovered.md')],
				tags: { '1': [] },
			}),
			files: [localFile('Coll/Coll.md', 1), localFile('Coll/Recovered.md', 10), localFile('Coll/Recovered (2).md', null)],
		});

		const plan = planSync(input);

		expect(opsOf(plan, 'recover')).toEqual([]);
		expect(opsOf(plan, 'createConflict').map((op) => op.page.id)).toEqual([asPageId(11)]);
		expect(opsOf(plan, 'createConflict').map((op) => op.path)).toEqual(['Coll/Recovered (2).md']);
	});

	it('leaves an unknown page with an unreachable parent to the old path: the note becomes a new page', () => {
		const orphanPage = page(11, { title: 'Recovered', fileName: 'Recovered.md', parentId: asPageId(99) });
		const input = inputFor({
			remote: remote([remoteCollective(1, 'Coll', [startPage(), orphanPage])]),
			files: [localFile('Coll/Recovered.md', null)],
		});

		const plan = planSync(input);

		expect(opsOf(plan, 'recover')).toEqual([]);
		expect(plan.skips.map((s) => s.reason)).toContain('orphan');
		expect(opsOf(plan, 'createRemote').map((op) => op.path)).toContain('Coll/Recovered.md');
	});

	it('does not link or overwrite a remote page that already has content', async () => {
		const { server, vault, deps, lostId } = await afterLostPost();
		lostPage(server, lostId)['size'] = 42;
		server.davFiles.set(`${HANDBUCH}/Recovered.md`, { content: 'Fremder Text\n', etag: '"etag-foreign"' });

		await runSync(deps);

		expect(readPageId(await vault.read(NOTE_PATH))).toBeNull();
		expect(server.davFiles.get(`${HANDBUCH}/Recovered.md`)?.content).toBe('Fremder Text\n');
		expect(vault.listFiles().filter((f) => f.path.includes('Konflikt'))).toHaveLength(1);
	});

	it('links the page without an upload when the fetch already holds the note text, though the listing says size 0', async () => {
		const { server, vault, stateFile, deps, lostId } = await afterLostPost();
		// The listing still reports size 0, so the lost-post rule matches; the GET before the upload finds the note's
		// text already there (a lost response after the upload). Only the link is missing; nothing is sent.
		expect(lostPage(server, lostId)['size']).toBe(0);
		server.davFiles.set(`${HANDBUCH}/Recovered.md`, { content: NOTE_REMOTE, etag: '"etag-equal"' });

		const outcome = await runSync(deps);

		expect(outcome).toMatchObject({ kind: 'done', result: { uploaded: 0, pushed: 0, conflicts: 0 } });
		expect(readPageId(await vault.read(NOTE_PATH))).toBe(lostId);
		expect(stripNcMeta(await vault.read(NOTE_PATH))).toBe(NOTE);
		expect(server.davFiles.get(`${HANDBUCH}/Recovered.md`)).toEqual({ content: NOTE_REMOTE, etag: '"etag-equal"' });
		expect(vault.listFiles().filter((f) => f.path.includes('Konflikt'))).toEqual([]);
		expect(server.pageCount('Recovered')).toBe(1);
		expect(storedState(stateFile).pages[String(lostId)]?.status).toBe('synced');
	});

	it('links the page and keeps a conflicting fetch as a conflict copy, though the listing says size 0', async () => {
		const { server, vault, stateFile, deps, lostId } = await afterLostPost();
		// The listing reports size 0, but the GET before the upload finds other content: nothing is overwritten, and
		// the note keeps its text while the fetched one becomes the conflict copy.
		expect(lostPage(server, lostId)['size']).toBe(0);
		server.davFiles.set(`${HANDBUCH}/Recovered.md`, { content: 'Fremder Text\n', etag: '"etag-foreign"' });

		const outcome = await runSync(deps);

		expect(outcome).toMatchObject({ kind: 'done', result: { uploaded: 0, pushed: 0, conflicts: 1 } });
		expect(readPageId(await vault.read(NOTE_PATH))).toBe(lostId);
		expect(stripNcMeta(await vault.read(NOTE_PATH))).toBe(NOTE);
		expect(server.davFiles.get(`${HANDBUCH}/Recovered.md`)).toEqual({ content: 'Fremder Text\n', etag: '"etag-foreign"' });
		expect(storedState(stateFile).pages[String(lostId)]?.status).toBe('conflict');
		expect(vault.listFiles().filter((f) => f.path.includes('Konflikt')).map((f) => f.path)).toEqual(['Handbuch/Recovered (Konflikt 2026-10-16 1430).md']);
		expect(await vault.read('Handbuch/Recovered (Konflikt 2026-10-16 1430).md')).toBe(toRemote('Fremder Text\n'));
	});

	it('keeps an existing state collision on its current path and does not link a second unknown page', async () => {
		const { server, vault, stateFile, deps, lostId } = await afterLostPost();
		// Content on the server keeps the old collision path (the lost-POST rule needs size 0), so the first sync builds
		// the state collision whose file the second sync must not claim again.
		lostPage(server, lostId)['size'] = 42;
		server.davFiles.set(`${HANDBUCH}/Recovered.md`, { content: 'Fremder Text\n', etag: '"etag-foreign"' });
		await runSync(deps);
		const collision = storedState(stateFile);
		expect(collision.pages[String(lostId)]?.status).toBe('collision');
		server.addUnknownPage({ id: 931, title: 'Recovered', fileName: 'Recovered (2).md' });

		await runSync(deps);

		expect(readPageId(await vault.read(NOTE_PATH))).toBeNull();
		expect(collision.pages[String(lostId)]?.conflictPath).toBeTruthy();
		expect(server.pageCount('Recovered')).toBe(2);
		expect(vault.listFiles().filter((f) => f.path.includes('Konflikt'))).toHaveLength(1);
	});

	it('does not overwrite a page whose upload raced with another client (412)', async () => {
		const { server, vault, stateFile, deps, lostId } = await afterLostPost();
		server.preconditionRace = true;

		await runSync(deps);

		// The state is saved before the upload, so the linkage stands even after the lost race: the text of the other
		// client is never overwritten, the note keeps its text and the difference settles in a conflict copy.
		expect(server.davFiles.get(`${HANDBUCH}/Recovered.md`)?.content).toBe('Text des anderen Clients\n');
		expect(readPageId(await vault.read(NOTE_PATH))).toBe(lostId);
		expect(stripNcMeta(await vault.read(NOTE_PATH))).toBe(NOTE);
		expect(storedState(stateFile).pages[String(lostId)]?.status).toBe('conflict');
		expect(vault.listFiles().filter((f) => f.path.includes('Konflikt'))).toHaveLength(1);
		expect(server.pageCount('Recovered')).toBe(1);
	});

	it('carries the note emoji onto the linked page and keeps the local text', async () => {
		const { server, vault, deps, lostId } = await afterLostPost();
		vault.userEdit(NOTE_PATH, `---\nnc_emoji: "🦞"\n---\n${NOTE}`);
		lostPage(server, lostId)['emoji'] = '🦞';

		await runSync(deps);

		expect(readPageId(await vault.read(NOTE_PATH))).toBe(lostId);
		expect(server.davFiles.get(`${HANDBUCH}/Recovered.md`)?.content).toBe(NOTE_REMOTE);
		expect(await vault.read(NOTE_PATH)).toContain('nc_emoji');
	});
});
