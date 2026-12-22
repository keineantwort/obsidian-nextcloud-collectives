// PLA-103 (ONC-88): the browser URL of "Open current page in Collectives" with the real data of the local Docker
// test server — the slugs and ids the Collectives API sends for the page A and the landing page of a collective,
// the same values the command reads (listCollectives and getPage, architecture §11). The HTTP form of the URL
// (index.php, docs/api-notes.md §14) is confirmed by the acceptance on the PR preview; this test locks how the URL
// is composed from what the server sends.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Collective, PageInfo } from '../../src/api/types';
import { collectivesWebUrl } from '../../src/mapping/links';
import { CollectiveFixture, Harness, required } from './harness';

const fixtures: CollectiveFixture[] = [];

afterAll(async () => {
	for (const fx of fixtures) await fx.cleanup();
});

describe('ONC-88: browser URL with real server data', () => {
	let h: Harness;
	let collective: Collective;
	let landing: PageInfo;
	let a: PageInfo;

	beforeAll(async () => {
		h = await Harness.create();
		const fx = new CollectiveFixture(h.clients);
		fixtures.push(fx);
		const made = await fx.collective('ONC 88 open');
		collective = made.collective;
		landing = made.landing;
		a = await fx.page(collective, landing, 'A', 'onc88-a-unique');
	}, 60_000);

	/** The collective as the command finds it: by its id in listCollectives. */
	async function listedCollective(): Promise<Collective> {
		const listed = (await h.clients.collectives.listCollectives()).find((entry) => entry.id === collective.id);
		return required(listed, 'collective in the list');
	}

	it('builds the URL of page A from the slugs the server currently sends', async () => {
		const listed = await listedCollective();
		const page = await h.clients.collectives.getPage(collective.id, a.id);

		const url = collectivesWebUrl(h.env.baseUrl, { slug: listed.slug, id: listed.id }, { slug: page.slug, id: page.id });

		// The slugs of the server are expected to be URL-safe; if one ever is not, the raw form below differs and this surfaces it.
		expect(url).toBe(`${h.env.baseUrl}/index.php/apps/collectives/${listed.slug}-${listed.id}/${page.slug}-${page.id}`);
	});

	it('builds the URL of the landing page on the collective segment alone', async () => {
		const listed = await listedCollective();

		const url = collectivesWebUrl(h.env.baseUrl, { slug: listed.slug, id: listed.id });

		expect(url).toBe(`${h.env.baseUrl}/index.php/apps/collectives/${listed.slug}-${listed.id}`);
	});
});
