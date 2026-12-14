// ONC-36: the sync after a lost response to POST .../pages, against the local Docker Nextcloud. The page is created
// through the Collectives API and the plugin is never told its id: the state after a create whose response was lost.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Collective, PageInfo } from '../../src/api/types';
import { readPageId, toRemote } from '../../src/mapping/frontmatter';
import { remotePagePath } from '../../src/mapping/paths';
import { CollectiveFixture, Harness, required, waitPastSecondBoundary } from './harness';

const NOTE = 'Text der Notiz\n';
const NOTE_REMOTE = toRemote(NOTE);

/** Every fixture of this file; all their collectives are trashed at the end. */
const allFixtures: CollectiveFixture[] = [];

function track(fx: CollectiveFixture): CollectiveFixture {
	allFixtures.push(fx);
	return fx;
}

afterAll(async () => {
	for (const fx of allFixtures) await fx.cleanup();
});

async function pagesOf(h: Harness, collective: Collective): Promise<PageInfo[]> {
	return h.clients.collectives.listPages(collective.id);
}

function byTitle(pages: PageInfo[], title: string): PageInfo {
	return required(pages.find((page) => page.title === title), `page "${title}"`);
}

async function remoteText(h: Harness, page: PageInfo): Promise<string> {
	return (await h.clients.webdav.get(remotePagePath(page))).content;
}

/** The page as it stands right after a create whose response was lost: empty on the server, unknown to the plugin. */
async function lostPostPage(h: Harness, collective: Collective, landing: PageInfo, title: string): Promise<PageInfo> {
	const created = await h.clients.collectives.createPage(collective.id, landing.id, title);
	const page = required(await h.clients.collectives.getPage(collective.id, created.id), 'created page');
	expect(await remoteText(h, page)).toBe('');
	return page;
}

describe('lost POST response (ONC-36)', () => {
	let h: Harness;
	let fx: CollectiveFixture;
	let collective: Collective;
	let landing: PageInfo;
	let name: string;

	beforeAll(async () => {
		h = await Harness.create();
		fx = track(new CollectiveFixture(h.clients));
		const made = await fx.collective('ONC 36');
		({ collective, landing, name } = made);
		const outcome = await h.sync();
		expect(outcome.result.failed).toBe(0);
	}, 60_000);

	afterAll(async () => {
		await fx.cleanup();
	});

	it('links the unique empty page to the existing note and uploads its text, without a second page or conflict copy', async () => {
		h.create(`${name}/Recovered.md`, NOTE);
		const lost = await lostPostPage(h, collective, landing, 'Recovered');

		const outcome = await h.sync();

		expect(outcome.result).toMatchObject({ uploaded: 1, failed: 0, conflicts: 0 });
		const pages = await pagesOf(h, collective);
		expect(pages.filter((page) => page.title === 'Recovered')).toHaveLength(1);
		expect(readPageId(await h.vault.read(`${name}/Recovered.md`))).toBe(lost.id);
		expect(toRemote(await h.vault.read(`${name}/Recovered.md`))).toBe(NOTE_REMOTE);
		expect(await remoteText(h, byTitle(pages, 'Recovered'))).toBe(NOTE_REMOTE);
		expect(h.paths().filter((path) => path.includes('Konflikt') || path.includes('Conflict'))).toEqual([]);
	}, 60_000);

	it('does nothing in the next runs (no second page, no upload)', async () => {
		await waitPastSecondBoundary();
		await h.sync();
		const pagesBefore = (await pagesOf(h, collective)).length;
		const since = h.requests.length;

		const outcome = await h.sync();

		expect(outcome.result).toMatchObject({ uploaded: 0, pushed: 0, failed: 0 });
		expect((await pagesOf(h, collective)).length).toBe(pagesBefore);
		expect(h.count('PUT', '/remote.php/dav/', since)).toBe(0);
	}, 60_000);

	it('does not overwrite an unknown page that already has content: its text becomes a conflict copy', async () => {
		h.create(`${name}/Filled.md`, NOTE);
		const page = await lostPostPage(h, collective, landing, 'Filled');
		const file = required(await h.clients.webdav.get(remotePagePath(page)), 'page file');
		await h.clients.webdav.put(remotePagePath(page), 'Text eines anderen Clients', { ifMatch: file.etag });

		const outcome = await h.sync();

		expect(outcome.result).toMatchObject({ failed: 0, conflicts: 1 });
		expect(readPageId(await h.vault.read(`${name}/Filled.md`))).toBeNull();
		expect(await remoteText(h, page)).toBe('Text eines anderen Clients');
		const copies = h.paths().filter((path) => path.includes('Konflikt') || path.includes('Conflict'));
		expect(copies).toHaveLength(1);
		expect(await h.vault.read(required(copies[0], 'conflict copy'))).toBe('Text eines anderen Clients');
	}, 60_000);
});