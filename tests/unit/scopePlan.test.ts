// ONC-34: the pure scope filter and the target resolution of scoped runs (ADR 0040).
import { describe, expect, it } from 'vitest';
import { asCollectiveId, asPageId } from '../../src/api/types';
import type { PageId, PageInfo } from '../../src/api/types';
import type { NcMeta } from '../../src/mapping/frontmatter';
import { filterScopedPlan, resolveDirtyPages } from '../../src/sync/scopePlan';
import type { SyncOp, SyncPlan } from '../../src/sync/plannerTypes';
import { baseFiles, baseState, localFile, localSnapshot, page, pageState, syncState } from '../fakes/plannerFixtures';
import type { Skip, Proposal } from '../../src/sync/types';

const COLLECTIVE = asCollectiveId(1);
const TARGET = asPageId(10);
const OTHER = asPageId(1);

function metaOf(info: PageInfo): NcMeta {
	return { pageId: info.id, collectiveId: COLLECTIVE, title: info.title, emoji: null, tags: [] };
}

function contentOp(kind: 'push' | 'update' | 'updateMeta' | 'attachments', info: PageInfo): SyncOp {
	return { kind, page: info, path: `Coll/${info.fileName}`, meta: metaOf(info), metaHash: `m${info.id}`, ...(kind === 'push' || kind === 'update' ? { metaChanged: false } : {}) } as SyncOp;
}

function plan(ops: SyncOp[], skips: Skip[] = [], proposals: Proposal[] = []): SyncPlan {
	return { ops, skips, proposals, followUp: true };
}

const targetPage = page(10, { title: 'Seite', fileName: 'Seite.md' });
const otherPage = page(1);
const targets = new Set<PageId>([TARGET]);

describe('scopePlan.filterScopedPlan: content operations of the target pages', () => {
	it('keeps push, update, updateMeta and attachments of a target page', () => {
		const input = plan(['push', 'update', 'updateMeta', 'attachments'].map((kind) => contentOp(kind as 'push', targetPage)));

		const scoped = filterScopedPlan(input, targets);

		expect(scoped.kind).toBe('ok');
		if (scoped.kind !== 'ok') return;
		expect(scoped.plan.ops.map((op) => op.kind)).toEqual(['push', 'update', 'updateMeta', 'attachments']);
		expect(scoped.plan.followUp).toBe(false);
		expect(scoped.plan.proposals).toEqual([]);
	});

	it('drops operations and proposals outside the scope silently, they stay for the next full run', () => {
		const input = plan(
			[contentOp('push', otherPage), contentOp('update', targetPage)],
			[{ reason: 'unknownId', pageId: OTHER, path: 'Coll/x.md' }],
			[collectiveProposal()],
		);

		const scoped = filterScopedPlan(input, targets);

		expect(scoped.kind).toBe('ok');
		if (scoped.kind !== 'ok') return;
		expect(scoped.plan.ops.map((op) => op.kind)).toEqual(['update']);
		expect(scoped.plan.proposals).toEqual([]);
	});

	it('keeps only the skips that name a target page', () => {
		const input = plan([], [
			{ reason: 'remoteMoveWins', pageId: TARGET },
			{ reason: 'duplicateId', pageId: OTHER },
		]);

		const scoped = filterScopedPlan(input, targets);

		expect(scoped.kind).toBe('ok');
		if (scoped.kind !== 'ok') return;
		expect(scoped.plan.skips).toEqual([{ reason: 'remoteMoveWins', pageId: TARGET }]);
	});

	it('runs an empty plan when no page is targeted', () => {
		const scoped = filterScopedPlan(plan([contentOp('push', targetPage)]), new Set());

		expect(scoped.kind).toBe('ok');
		if (scoped.kind !== 'ok') return;
		expect(scoped.plan.ops).toEqual([]);
	});
});

describe('scopePlan.filterScopedPlan: escalation before any execution', () => {
	it.each<[string, SyncOp]>([
		['create', { kind: 'create', page: targetPage, path: 'Coll/Neu.md', meta: metaOf(targetPage), metaHash: 'm10' }],
		['adopt', { kind: 'adopt', page: targetPage, path: 'Coll/Seite.md', meta: metaOf(targetPage), metaHash: 'm10' }],
		['createConflict', { kind: 'createConflict', page: targetPage, path: 'Coll/Seite.md', meta: metaOf(targetPage), metaHash: 'm10' }],
		['renameLocal', { kind: 'renameLocal', page: targetPage, from: 'Coll/Alt.md', path: 'Coll/Seite.md', meta: metaOf(targetPage), metaHash: 'm10' }],
		['moveRemote', { kind: 'moveRemote', pageId: TARGET, fromCollectiveId: COLLECTIVE, collectiveId: COLLECTIVE, path: 'Coll/Seite.md', title: null, parent: null, tidyTo: null, order: 0 }],
		['trashRemote', { kind: 'trashRemote', pageId: TARGET, collectiveId: COLLECTIVE, descendants: [] }],
		['removeLocal', { kind: 'removeLocal', pageId: TARGET, collectiveId: COLLECTIVE, path: 'Coll/Seite.md', mode: 'obsidianTrash' }],
		['restoreRemote', { kind: 'restoreRemote', pageId: TARGET, collectiveId: COLLECTIVE, path: 'Coll/Seite.md' }],
		['dropState', { kind: 'dropState', pageIds: [OTHER, TARGET], collectiveIds: [COLLECTIVE] }],
	])('escalates on the structure operation %s of a target page', (_name, op) => {
		const scoped = filterScopedPlan(plan([contentOp('push', targetPage), op]), targets);

		expect(scoped).toEqual({ kind: 'escalate', reason: 'structureOp', pageId: TARGET, operation: op.kind });
	});

	it('escalates when a trashed parent takes a target page along', () => {
		const op: SyncOp = { kind: 'trashRemote', pageId: OTHER, collectiveId: COLLECTIVE, descendants: [{ pageId: TARGET, hasFile: true }] };

		expect(filterScopedPlan(plan([op]), targets)).toEqual({ kind: 'escalate', reason: 'structureOp', pageId: TARGET, operation: 'trashRemote' });
	});

	it('escalates on the delete-page proposal for a target page', () => {
		const proposal: Proposal = {
			id: 'p1', kind: 'deletePage', pageId: TARGET, collectiveId: COLLECTIVE,
			title: 'Seite', path: 'Coll/Seite.md', descendants: 0, mass: null,
		};

		expect(filterScopedPlan(plan([], [], [proposal]), targets)).toEqual({ kind: 'escalate', reason: 'proposal', pageId: TARGET, operation: 'deletePage' });
	});

	it('drops a delete-page proposal for another page without a trace', () => {
		const proposal: Proposal = {
			id: 'p1', kind: 'deletePage', pageId: OTHER, collectiveId: COLLECTIVE,
			title: 'Coll', path: 'Coll/Coll.md', descendants: 0, mass: null,
		};

		const scoped = filterScopedPlan(plan([contentOp('push', targetPage)], [], [proposal]), targets);

		expect(scoped.kind).toBe('ok');
		if (scoped.kind !== 'ok') return;
		expect(scoped.plan.ops.map((op) => op.kind)).toEqual(['push']);
	});

	it('escalates on a structure operation of a target even when content operations are planned for it', () => {
		const rename: SyncOp = { kind: 'renameLocal', page: targetPage, from: 'Coll/Alt.md', path: 'Coll/Seite.md', meta: metaOf(targetPage), metaHash: 'm10' };

		expect(filterScopedPlan(plan([rename, contentOp('push', targetPage)]), targets).kind).toBe('escalate');
	});
});

function collectiveProposal(): Proposal {
	return { id: 'p2', kind: 'newCollective', folder: 'Neu', files: 2 };
}

describe('scopePlan.resolveDirtyPages: pages of the changed notes', () => {
	const state = baseState();
	const local = localSnapshot(baseFiles());

	it('resolves the keys of changed notes to their known pages', () => {
		expect(resolveDirtyPages(new Set(['coll/coll.md', 'coll/seite.md']), local, state)).toEqual(new Set([asPageId(1), asPageId(10)]));
	});

	it('ignores keys of files that are no notes (attachments, notes in the vault root)', () => {
		expect(resolveDirtyPages(new Set(['coll/_attachments/a/bild.png', 'notiz.md', 'coll/coll.md']), local, state)).toEqual(new Set([asPageId(1)]));
	});

	it('needs the full run when a changed note has no nc_page_id yet', () => {
		const withNew = localSnapshot([...baseFiles(), localFile('Coll/Neu.md', null)]);

		expect(resolveDirtyPages(new Set(['coll/neu.md']), withNew, state)).toBeNull();
	});

	it('needs the full run when a changed note carries an unknown page id', () => {
		const withUnknown = localSnapshot([...baseFiles(), localFile('Coll/Alt.md', 99)]);
		const stateWithout = syncState({ pages: [pageState(page(1), 1, 'Coll/Coll.md')] });

		expect(resolveDirtyPages(new Set(['coll/alt.md']), withUnknown, stateWithout)).toBeNull();
	});

	it('finds no pages when nothing was changed', () => {
		expect(resolveDirtyPages(new Set(), local, state)).toEqual(new Set());
	});
});