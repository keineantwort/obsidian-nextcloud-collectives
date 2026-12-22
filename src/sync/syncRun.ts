// Sync runner (spec M4 §10): config checks, scans, planning and execution in one run. Obsidian-free; all I/O is injected.
import { createApiClients } from '../api/clients';
import type { AttemptInfo } from '../api/http';
import type { OcsClient } from '../api/ocsClient';
import { fetchServerVersion, type ServerVersion } from '../api/versionCheck';
import { normalizeServerUrl } from '../api/connection';
import type { CollectivesApi } from '../api/collectivesApi';
import type { RequestFn } from '../api/http';
import type { CollectiveId, PageId, PageInfo, Tag, TagId } from '../api/types';
import { canonicalRemote } from '../mapping/frontmatter';
import { DEFAULT_ATTACHMENT_PATTERN, DEFAULT_MAX_ATTACHMENT_MB } from '../mapping/attachments';
import type { AttachmentOptions } from '../mapping/attachments';
import type { LinkIndex } from '../mapping/links';
import type { NcMeta } from '../mapping/frontmatter';
import { pathKey, planLocalPaths, remotePagePath } from '../mapping/paths';
import type { CollectiveTree, PathPlan } from '../mapping/paths';
import type { Translator } from '../i18n';
import type { WebdavClient } from '../api/webdavClient';
import { ConfigError, errorLogFields, isRunFatal } from '../util/errors';
import { metaHash, sha256Hex } from '../util/hash';
import type { Logger } from '../util/logger';
import { countConflicts } from './conflicts';
import type { ConflictStrategy } from './decide';
import { executeSync } from './executor';
import type { VaultWriter } from './executor';
import { scanLocal } from './localScanner';
import type { LocalSnapshot, VaultReader } from './localScanner';
import { buildLinkIndex } from './linkIndex';
import { supplyHeadings } from './headings';
import { indexFiles, locatePage } from './locate';
import { planSync } from './planner';
import type { PlannerBehaviour, PlannerInput, SyncPlan } from './planner';
import { scanRemote } from './remoteScanner';
import type { RemoteCollective, RemoteSnapshot } from './remoteScanner';
import { filterScopedPlan, resolveDirtyPages } from './scopePlan';
import type { SyncScope } from './scopePlan';
import { UNCONFIRMED_REMOTE_MTIME, emptyState, isCollision } from './state';
import type { SyncState } from './state';
import type { StateStore } from './stateStore';
import { createThrottledPersist } from './throttledPersist';
import { emptyResult } from './types';
import type { Decision, Proposal, Skip, SyncResult, SyncRunOutcome } from './types';

export type { SyncRunOutcome } from './types';
export type { SyncScope } from './scopePlan';

export interface SyncRunDeps {
	settings: {
		serverUrl: string;
		username: string;
		conflictStrategy: ConflictStrategy;
		newFolderBehaviour: PlannerBehaviour['newFolder'];
		localDeleteBehaviour: PlannerBehaviour['localDelete'];
		remoteDeleteBehaviour: PlannerBehaviour['remoteDelete'];
		/** Attachment settings (architecture §9.4); the defaults apply where absent. */
		attachmentFolderPattern?: string;
		maxAttachmentSizeMb?: number;
		deleteRemoteAttachments?: boolean;
		/** Log the details of every request (architecture §12). */
		debugLogging?: boolean;
	};
	readPassword: () => Promise<string | null>;
	request: RequestFn;
	vault: VaultReader & VaultWriter;
	stateStore: StateStore;
	/** Called only when the state has no pages yet and local.nonEmpty; resolves true = merge, false = cancel. */
	confirmInitialSync: () => Promise<boolean>;
	/**
	 * pathKeys of the files changed since the last run; called once per pass, after the scans. Without `keys` all of them are
	 * taken (DirtyQueue.drain()); with `keys` only those keys are taken and the rest stays for a later run (DirtyQueue.take()).
	 */
	dirty: (keys?: Iterable<string>) => ReadonlySet<string>;
	/** A run for few pages only (ADR 0041): content operations for its targets, one pass, no questions. Omitted = full vault. */
	scope?: SyncScope;
	/**
	 * Asks the user the planner's questions (architecture §7.4). Resolves with an answer per proposal id; a missing answer counts as
	 * 'defer' (ask again in the next run).
	 */
	confirm: (proposals: Proposal[]) => Promise<ReadonlyMap<string, Decision>>;
	/** Called with the page index of each pass, so the conflict dialog can hash and show texts like the sync does. */
	onLinks?: (links: LinkIndex) => void;
	/**
	 * Called once at the end of a run with the nc_page_id every synced file carries (pathKey → id): the local scan reads
	 * it from the file text when the metadata cache has none, and pages the run linked count with their placed file. A
	 * file the scan saw without an id has no entry – its path never stands in for a missing id.
	 */
	onLocalIds?: (ids: ReadonlyMap<string, PageId>) => void;
	/** Called once per run with the Nextcloud version of the server (architecture §12); not called if it could not be read. */
	onServerVersion?: (version: ServerVersion) => void;
	t: Translator;
	log: Logger;
	now?: () => Date;
	/** Waits before a second GET of an unconfirmed page. Default: window.setTimeout. */
	sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** Runs one sync. Nothing is written before the config checks and the initial-sync confirmation have passed. */
export async function runSync(deps: SyncRunDeps): Promise<SyncRunOutcome> {
	const serverUrl = normalizeServerUrl(deps.settings.serverUrl);
	const username = deps.settings.username.trim();
	if (username === '') throw new ConfigError('username', 'missing');
	const appPassword = await deps.readPassword();
	if (appPassword === null || appPassword === '') throw new ConfigError('appPassword', 'missing');

	// The Nextcloud user ID is needed for WebDAV paths; the first client only fetches it.
	const options = {
		baseUrl: serverUrl, username, appPassword, request: deps.request, retry: true,
		// Request details only with the debug setting; path, status and duration, never headers or bodies.
		onAttempt: deps.settings.debugLogging === true
			? (info: AttemptInfo) => { deps.log.debug(`${info.method} ${info.path}`, { status: info.status, ms: info.ms }); }
			: undefined,
	};
	const userId = await createApiClients(options).collectives.getCurrentUserId();
	const clients = createApiClients(options, userId);
	await reportServerVersion(clients.ocs, deps);

	const stored = await deps.stateStore.load();
	const state: SyncState = stored ?? emptyState(serverUrl, userId);
	const hasPages = Object.keys(state.pages).length > 0;
	if (hasPages && state.serverUrl !== serverUrl) return { kind: 'serverMismatch', stateServer: state.serverUrl };
	// Same server, other account: the page IDs in the state would belong to someone else's collectives.
	if (hasPages && state.user !== userId) return { kind: 'accountMismatch', stateUser: state.user, stateServer: state.serverUrl };
	if (!hasPages) {
		state.serverUrl = serverUrl;
		state.user = userId;
	}

	const attachmentOptions: AttachmentOptions = {
		pattern: deps.settings.attachmentFolderPattern ?? DEFAULT_ATTACHMENT_PATTERN,
		maxBytes: (deps.settings.maxAttachmentSizeMb ?? DEFAULT_MAX_ATTACHMENT_MB) * 1024 * 1024,
	};
	const total = emptyResult();
	const skips: Skip[] = [];
	const decisions = new Map<string, Decision>();
	let first = true;
	/** The scope of this run (ADR 0041); once reset, the rest of the run is a full run. */
	let scoped = deps.scope;
	/** Target pages of the scoped run, for the result's page count; null = full run. */
	let targetCount: number | null = null;
	/** pathKey → nc_page_id as the scans saw it (null = the file carries none); the source of onLocalIds. */
	const seenIds = new Map<string, PageId | null>();
	const saver = createThrottledPersist((current) => deps.stateStore.save(current), () => (deps.now?.() ?? new Date()).getTime());
	try {
		for (let pass = 0; pass < MAX_PASSES; pass++) {
			const remote = await scanRemote(clients.collectives);
			const local = await scanLocal(deps.vault);
			for (const file of local.files) seenIds.set(pathKey(file.path), file.pageId);
			if (first && !hasPages && local.nonEmpty) {
				if (!(await deps.confirmInitialSync())) return { kind: 'cancelled' };
			}
			if (first && local.rootFiles.length > 0) deps.log.info('Notes directly in the vault root are not synced', { count: local.rootFiles.length });
			first = false;

			const knownFolders = new Map<CollectiveId, string>(Object.values(state.collectives).map((c) => [c.collectiveId, c.localFolder]));
			const paths = planLocalPaths(remote.collectives.map(toTree), knownFolders);
			const links = buildLinkIndex(remote, local, paths, serverUrl, { options: attachmentOptions, state });
			deps.onLinks?.(links);
			const remoteMeta = await buildRemoteMeta(remote.collectives, paths, deps.log);
			let targeted: Set<PageId> | null = null;
			let dirty: ReadonlySet<string>;
			if (scoped === undefined) {
				dirty = deps.dirty();
			} else {
				// A change window takes the whole batch, the command only the keys of its pages (ADR 0041).
				dirty = scoped.queued ? deps.dirty() : deps.dirty(scoped.targets.map((target) => target.key));
				const pages = new Set<PageId>(scoped.targets.map((target) => target.pageId));
				if (scoped.queued) {
					const resolved = resolveDirtyPages(dirty, local, state);
					if (resolved === null) {
						// A changed note names no known page: its change may not be dropped, so this run becomes a full run (ADR 0041).
						scoped = undefined;
						targeted = null;
						deps.log.info('Scoped request needs the full vault: a changed note belongs to no known page');
					} else {
						for (const pageId of resolved) pages.add(pageId);
						targeted = pages;
					}
				} else {
					targeted = pages;
				}
			}
			const input: PlannerInput = {
				state,
				remote,
				local,
				remoteMeta,
				paths,
				dirty,
				// No remote-change comparison and no trash search in a scoped run (ADR 0041); its target pages are content-only.
				remoteChanged: targeted === null ? await findRemoteChanged(state, remote, local, deps.vault, clients.webdav, deps.log, links) : new Set<PageId>(),
				remoteTrash: targeted === null ? await findRemoteTrash(state, remote, local, clients.collectives) : new Map<PageId, CollectiveId>(),
				decisions,
				behaviour: {
					remoteDelete: deps.settings.remoteDeleteBehaviour,
					localDelete: deps.settings.localDeleteBehaviour,
					newFolder: deps.settings.newFolderBehaviour,
				},
			};
			const plan = targeted === null ? await planWithAnswers(input, decisions, deps) : planSync(input);
			let executing: SyncPlan = plan;
			if (targeted !== null) {
				const scopedPlan = filterScopedPlan(plan, targeted);
				if (scopedPlan.kind === 'escalate') return { kind: 'escalated', reason: scopedPlan.reason, pageId: scopedPlan.pageId, operation: scopedPlan.operation };
				executing = scopedPlan.plan;
				targetCount = targeted.size;
			}
			for (const skip of executing.skips) {
				logSkip(skip, deps.log);
				if (!skips.some((known) => JSON.stringify(known) === JSON.stringify(skip))) skips.push(skip);
			}

			const result = await executeSync(executing, {
				vault: deps.vault,
				webdav: clients.webdav,
				api: clients.collectives,
				state,
				links,
				attachments: {
					options: attachmentOptions,
					deleteRemote: deps.settings.deleteRemoteAttachments ?? true,
					remoteDelete: deps.settings.remoteDeleteBehaviour,
					webdav: clients.webdav,
					api: clients.collectives,
				},
				persist: (current, mode) => saver.persist(current, mode),
				now: deps.now ?? (() => new Date()),
				conflictLabel: deps.t('sync.conflictFileLabel'),
				strategy: deps.settings.conflictStrategy,
				sleep: deps.sleep ?? defaultSleep,
				log: deps.log,
				occupied: local.occupied,
			});
			addResult(total, result);
			// A scoped run is one pass (ADR 0041). Otherwise another pass finds what depended on this one (a new collective's
			// pages, a folder page's moved note). A failure ends the loop.
			if (targeted !== null || !plan.followUp || result.failed > 0) break;
		}
	} catch (err) {
		// Also on an abort: lazy saves still pending must reach the disk. A failing flush must not hide the abort reason.
		await saver.flush().catch(() => undefined);
		throw err;
	}
	await saver.flush();
	// Pages the run linked count with their placed file; a file the scan saw without an id keeps its path out of it.
	const localIds = new Map<string, PageId>();
	for (const page of Object.values(state.pages)) if (!isCollision(page)) localIds.set(pathKey(page.localPath), page.pageId);
	for (const [key, pageId] of seenIds) {
		if (pageId === null) localIds.delete(key);
		else localIds.set(key, pageId);
	}
	deps.onLocalIds?.(localIds);
	return { kind: 'done', result: total, skips, openConflicts: countConflicts(state), pages: targetCount ?? Object.keys(state.pages).length };
}

/** Passes of one run: collectives and moved folder pages need a second look at the vault and the server (architecture §7.2). */
const MAX_PASSES = 3;
/** Rounds of questions per pass; answers can reveal further questions (e.g. sub-pages). */
const MAX_ROUNDS = 3;

/** Plans; if the plan asks questions, asks them and plans again with the answers. Questions left open count as 'defer'. */
async function planWithAnswers(input: PlannerInput, decisions: Map<string, Decision>, deps: SyncRunDeps): Promise<SyncPlan> {
	let plan = planSync(input);
	for (let round = 0; round < MAX_ROUNDS && plan.proposals.length > 0; round++) {
		const answers = await deps.confirm(plan.proposals);
		for (const proposal of plan.proposals) decisions.set(proposal.id, answers.get(proposal.id) ?? 'defer');
		plan = planSync(input);
	}
	return plan;
}

function addResult(total: SyncResult, add: SyncResult): void {
	for (const key of Object.keys(total) as (keyof SyncResult)[]) total[key] += add[key];
}

/**
 * Pages whose file is gone and whose text on the server differs from the last synced text. The user's deletion does not
 * reach them (the change wins). A page that cannot be read counts as changed: it is never deleted blind.
 */
async function findRemoteChanged(
	state: SyncState,
	remote: RemoteSnapshot,
	local: LocalSnapshot,
	vault: VaultWriter,
	webdav: Pick<WebdavClient, 'get'>,
	log: Logger,
	links: LinkIndex,
): Promise<Set<PageId>> {
	const changed = new Set<PageId>();
	const index = indexFiles(local.files);
	const listed = new Map<PageId, PageInfo>();
	for (const rc of remote.collectives) for (const page of rc.pages) listed.set(page.id, page);
	for (const known of Object.values(state.pages)) {
		const page = listed.get(known.pageId);
		if (page === undefined || isCollision(known) || locatePage(known, index) !== undefined || index.duplicates.has(known.pageId)) continue;
		if (known.remoteMtime !== UNCONFIRMED_REMOTE_MTIME && page.timestamp === known.remoteMtime && page.size === known.remoteSize) continue;
		try {
			const file = await webdav.get(remotePagePath(page));
			await supplyHeadings(file.content, 'remote', { index: links, sourceId: known.pageId }, { vault, webdav, log });
			if ((await sha256Hex(canonicalRemote(file.content, { index: links, sourceId: known.pageId }))) !== known.baseHash) changed.add(known.pageId);
		} catch (err) {
			if (isRunFatal(err)) throw err;
			log.warn('Deleted page could not be compared with the server', { pageId: known.pageId, ...errorLogFields(err) });
			changed.add(known.pageId);
		}
	}
	return changed;
}

/** Pages in the Collectives trash whose id a local file carries although neither the state nor the server list them. */
async function findRemoteTrash(
	state: SyncState,
	remote: RemoteSnapshot,
	local: LocalSnapshot,
	api: Pick<CollectivesApi, 'listTrashedPages'>,
): Promise<Map<PageId, CollectiveId>> {
	const listed = new Set<PageId>();
	for (const rc of remote.collectives) for (const page of rc.pages) listed.add(page.id);
	const unknown = new Set<PageId>();
	for (const file of local.files) {
		if (file.pageId !== null && state.pages[String(file.pageId)] === undefined && !listed.has(file.pageId)) unknown.add(file.pageId);
	}
	const found = new Map<PageId, CollectiveId>();
	if (unknown.size === 0) return found;
	for (const rc of remote.collectives) {
		for (const page of await api.listTrashedPages(rc.collective.id)) {
			if (unknown.has(page.id)) found.set(page.id, rc.collective.id);
		}
	}
	return found;
}

function toTree(rc: RemoteCollective): CollectiveTree {
	return { collectiveId: rc.collective.id, name: rc.collective.name, pages: rc.pages };
}

/**
 * Metadata hash input for every page that has a planned local target. The title is the remote title; the executor
 * derives the nc_title it actually writes from the file name. Orphans get none; the planner skips them first.
 */
async function buildRemoteMeta(
	collectives: RemoteCollective[],
	paths: PathPlan,
	log: Logger,
): Promise<Map<PageId, { meta: NcMeta; hash: string }>> {
	const out = new Map<PageId, { meta: NcMeta; hash: string }>();
	for (const rc of collectives) {
		const tagNames = new Map<TagId, string>(rc.tags.map((tag: Tag) => [tag.id, tag.name]));
		for (const page of rc.pages) {
			const target = paths.targets.get(page.id);
			if (target === undefined) continue;
			const meta: NcMeta = {
				pageId: page.id,
				collectiveId: rc.collective.id,
				title: page.title,
				emoji: page.emoji,
				tags: tagNamesOf(page, tagNames, log),
			};
			out.set(page.id, { meta, hash: await metaHash(meta.emoji, meta.tags) });
		}
	}
	return out;
}

/** Tag names in the page's own order; a tag ID the collective does not list is left out and logged. */
function tagNamesOf(page: PageInfo, tagNames: ReadonlyMap<TagId, string>, log: Logger): string[] {
	const names: string[] = [];
	for (const tagId of page.tags) {
		const name = tagNames.get(tagId);
		if (name === undefined) {
			log.warn('Unknown tag ID ignored', { pageId: page.id, tagId });
			continue;
		}
		names.push(name);
	}
	return names;
}

function logSkip(skip: Skip, log: Logger): void {
	log.info('Sync item skipped', { ...skip });
}

/** Version check (architecture §12). Only informs; a server that does not answer or answers oddly never stops the sync. */
async function reportServerVersion(ocs: OcsClient, deps: SyncRunDeps): Promise<void> {
	try {
		const version = await fetchServerVersion(ocs);
		if (version === null) deps.log.warn('Server version not readable');
		else deps.onServerVersion?.(version);
	} catch (err) {
		// An auth failure would already have failed getCurrentUserId; anything here is a capabilities-only problem.
		deps.log.warn('Server version check failed', errorLogFields(err));
	}
}
