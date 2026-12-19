// PLA-58 (ONC-34, ADR 0039): supplementary integration cases for scoped runs against the local Docker Nextcloud.
// These cover the link/attachment/ETag behaviour of a run for few pages, which the unit fakes cannot reproduce.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Collective, PageInfo } from '../../src/api/types';
import { asPageId } from '../../src/api/types';
import { remotePagePath } from '../../src/mapping/paths';
import { pathKey } from '../../src/mapping/paths';
import { runSync, type SyncRunDeps, type SyncRunOutcome } from '../../src/sync/syncRun';
import { CollectiveFixture, Harness, required, waitPastSecondBoundary } from './harness';

const fixtures: CollectiveFixture[] = [];

afterAll(async () => {
	for (const fx of fixtures) await fx.cleanup();
});

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]).buffer;

/** A scoped run for exactly one page: takes only that page's dirty key, leaves the rest of the queue alone. */
async function scopedSync(h: Harness, page: PageInfo, localPath: string): Promise<SyncRunOutcome> {
	const deps: SyncRunDeps = {
		...h.deps(),
		dirty: (keys) => keys === undefined ? h.queue.drain() : h.queue.take(keys),
		scope: { queued: false, targets: [{ pageId: asPageId(page.id), key: pathKey(localPath) }] },
	};
	return runSync(deps);
}

async function remoteText(h: Harness, collective: Collective, page: PageInfo): Promise<string> {
	const current = await h.clients.collectives.getPage(collective.id, page.id);
	return (await h.clients.webdav.get(remotePagePath(current))).content;
}

describe('ONC-34 scoped runs', () => {
	let h: Harness;
	let collective: Collective;
	let other: Collective;
	let name: string;
	let otherName: string;
	let a: PageInfo;
	let b: PageInfo;

	beforeAll(async () => {
		h = await Harness.create();
		const fx = new CollectiveFixture(h.clients);
		fixtures.push(fx);
		const made = await fx.collective('ONC 34 scoped');
		collective = made.collective;
		name = made.name;
		const madeOther = await fx.collective('ONC 34 other');
		other = madeOther.collective;
		otherName = madeOther.name;
		await fx.page(other, madeOther.landing, 'Target', 'onc34-target');
		a = await fx.page(collective, made.landing, 'A', 'onc34-a-unique. Link: [[B]]');
		b = await fx.page(collective, made.landing, 'B', 'onc34-b-unique');
		expect((await h.sync()).result.failed).toBe(0);
	}, 60_000);

	it('keeps a cross-collective link and an embed of the target page, and leaves the other pages standing', async () => {
		const aPath = `${name}/A.md`;
		const bPath = `${name}/B.md`;
		const targetPath = `${otherName}/Target.md`;
		const bBefore = await h.vault.read(bPath);
		const targetBefore = await h.vault.read(targetPath);
		h.edit(aPath, `${await h.vault.read(aPath)}\nSiehe [[${otherName}/Target]].\n`);

		const outcome = await scopedSync(h, a, aPath);

		expect(outcome.kind).toBe('done');
		expect(outcome.kind === 'done' && outcome.result.pushed).toBe(1);
		const remoteA = await remoteText(h, collective, a);
		expect(remoteA).toMatch(new RegExp(`/apps/collectives/[^/]+-${other.id}/`));
		expect(remoteA).not.toContain('[[Target]]');
		expect(remoteA).toContain(`fileId=${b.id}`);
		expect(await h.vault.read(bPath)).toBe(bBefore);
		expect(await h.vault.read(targetPath)).toBe(targetBefore);
		expect(await remoteText(h, collective, b)).toContain('onc34-b-unique');
	}, 60_000);

	it('uploads the attachment of the target page only and leaves another page\'s attachment alone', async () => {
		const aPath = `${name}/A.md`;
		const bPath = `${name}/B.md`;
		const aImage = `${name}/_attachments/A/bild.png`;
		const bImage = `${name}/_attachments/B/bild.png`;
		h.vault.seedBinary(aImage, PNG);
		h.vault.seedBinary(bImage, PNG);
		h.edit(aPath, `${await h.vault.read(aPath)}\n![[${name}/_attachments/A/bild.png]]\n`);
		h.edit(bPath, `${await h.vault.read(bPath)}\n![[${name}/_attachments/B/bild.png]]\n`);

		const outcome = await scopedSync(h, a, aPath);

		expect(outcome.kind).toBe('done');
		const listedA = (await h.clients.collectives.listAttachments(collective.id, a.id)).map((att) => att.name);
		const listedB = (await h.clients.collectives.listAttachments(collective.id, b.id)).map((att) => att.name);
		expect(listedA).toContain('bild.png');
		expect(listedB).toEqual([]);
		expect(await remoteText(h, collective, a)).toContain(`.attachments.${a.id}/bild.png`);
	}, 60_000);

	it('writes a conflict copy for a 412 on the target page and does not push another changed page', async () => {
		const aPath = `${name}/A.md`;
		const bPath = `${name}/B.md`;
		const localA = `${await h.vault.read(aPath)}\nonc34-a-local\n`;
		h.edit(aPath, localA);
		h.edit(bPath, `${await h.vault.read(bPath)}\nonc34-b-local\n`);
		const bLocal = await h.vault.read(bPath);
		const remoteBBefore = await remoteText(h, collective, b);
		const aRemotePath = remotePagePath(await h.clients.collectives.getPage(collective.id, a.id));
		await waitPastSecondBoundary();
		await h.clients.webdav.put(aRemotePath, 'onc34-a-remote', { ifMatch: (await h.clients.webdav.get(aRemotePath)).etag });
		await waitPastSecondBoundary();

		const outcome = await scopedSync(h, a, aPath);

		expect(outcome.kind).toBe('done');
		expect(outcome.kind === 'done' && outcome.result.conflicts).toBe(1);
		expect(outcome.kind === 'done' && outcome.result.pushed).toBe(0);
		expect(await h.vault.read(aPath)).toBe(localA);
		const copies = h.paths(`${name}/`).filter((path) => path.includes('(Conflict '));
		expect(copies).toHaveLength(1);
		expect(await h.vault.read(required(copies[0], 'conflict copy'))).toContain('onc34-a-remote');
		expect(await h.vault.read(bPath)).toBe(bLocal);
		expect(await remoteText(h, collective, b)).toBe(remoteBBefore);
	}, 60_000);
});
