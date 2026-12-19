// Scope of content-only runs for few pages (architecture §7.2, ADR 0040): pure target resolution and a pure filter on
// the full plan. planSync stays unchanged; a scoped run plans fully and then keeps only what its target pages need.
import type { PageId } from '../api/types';
import { pathKey } from '../mapping/paths';
import type { LocalSnapshot } from './localScanner';
import type { PageOp, SyncOp, SyncPlan } from './plannerTypes';
import type { SyncState } from './state';
import type { Skip } from './types';

/** The only operations a scoped run executes; everything else on a target page needs the full run. */
const CONTENT_KINDS: ReadonlySet<SyncOp['kind']> = new Set<SyncOp['kind']>(['push', 'update', 'updateMeta', 'attachments']);

/** A page a run is limited to, with the dirty pathKey of its changed file (the command's active note). */
export interface PageTarget {
	pageId: PageId;
	key: string;
}

/** Scope of a run for few pages only (ADR 0040): the pages named here and/or every page the change window dirtied. */
export interface SyncScope {
	/** Take every dirty pathKey as one batch and resolve each to a known page; one unresolvable note makes the run a full run. */
	queued: boolean;
	/** Pages the user named explicitly: only their keys are taken, and each page is targeted whatever its keys resolve to. */
	targets: readonly PageTarget[];
}

export type ScopedPlan =
	| { kind: 'ok'; plan: SyncPlan }
	/** Nothing of this plan may run; the caller queues a full run instead (escalation, ADR 0040). */
	| { kind: 'escalate'; reason: 'structureOp' | 'proposal'; pageId: PageId | null; operation: SyncOp['kind'] | 'deletePage' };

/**
 * Pages of the changed note files in `keys`. Null if a synced note belongs to no known page: its change may not be
 * dropped, so the run must become a full run. Keys of files that are no notes (attachments, notes in the vault root,
 * conflict copies) never take part in planning and are ignored.
 */
export function resolveDirtyPages(keys: ReadonlySet<string>, local: LocalSnapshot, state: SyncState): Set<PageId> | null {
	const byKey = new Map<string, PageId | null>();
	for (const file of local.files) byKey.set(pathKey(file.path), file.pageId);
	const pages = new Set<PageId>();
	for (const key of keys) {
		const pageId = byKey.get(key);
		if (pageId === undefined) continue;
		if (pageId === null || state.pages[String(pageId)] === undefined) return null;
		pages.add(pageId);
	}
	return pages;
}

/**
 * Keeps the content operations of the target pages and drops everything else without a trace (a later full run still
 * sees it through the state and the dirty queue). Escalates—without keeping any operation—when a target page needs a
 * structure operation or is the subject of a proposal. Skips stay only where they name a target page.
 */
export function filterScopedPlan(plan: SyncPlan, targetPageIds: ReadonlySet<PageId>): ScopedPlan {
	for (const op of plan.ops) {
		const touched = touchesTargets(op, targetPageIds);
		if (!touched) continue;
		if ('page' in op && CONTENT_KINDS.has(op.kind)) continue;
		return { kind: 'escalate', reason: 'structureOp', pageId: touched, operation: op.kind };
	}
	for (const proposal of plan.proposals) {
		if (proposal.kind === 'deletePage' && targetPageIds.has(proposal.pageId)) {
			return { kind: 'escalate', reason: 'proposal', pageId: proposal.pageId, operation: 'deletePage' };
		}
	}
	const ops = plan.ops.filter((op): op is PageOp => 'page' in op && targetPageIds.has(op.page.id) && CONTENT_KINDS.has(op.kind));
	const skips = plan.skips.filter((skip): skip is Extract<Skip, { pageId: PageId }> => 'pageId' in skip && targetPageIds.has(skip.pageId));
	return { kind: 'ok', plan: { ops, skips, proposals: [], followUp: false } };
}

/** The target page an operation touches, or false. Structure operations of a target escalate; others are dropped. */
function touchesTargets(op: SyncOp, targets: ReadonlySet<PageId>): PageId | false {
	if ('page' in op) return targets.has(op.page.id) ? op.page.id : false;
	if (op.kind === 'dropState') return op.pageIds.find((pageId) => targets.has(pageId)) ?? false;
	if (op.kind === 'trashRemote') {
		return targets.has(op.pageId) ? op.pageId : (op.descendants.find((descendant) => targets.has(descendant.pageId))?.pageId ?? false);
	}
	if (op.kind === 'removeLocal' || op.kind === 'restoreRemote' || op.kind === 'moveRemote') {
		return targets.has(op.pageId) ? op.pageId : false;
	}
	return false;
}