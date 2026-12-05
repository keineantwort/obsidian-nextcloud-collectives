import { describe, expect, it } from 'vitest';
import { asAttachmentId, asCollectiveId, asPageId, asTagId } from '../../src/api/types';
import {
	UNCHECKED_LOCAL_MTIME,
	UNCONFIRMED_REMOTE_MTIME,
	emptyState,
	isCollision,
	parseSyncState,
	serializeSyncState,
} from '../../src/sync/state';
import type { PageState, SyncState } from '../../src/sync/state';

const SERVER = 'https://cloud.example.com';

function pageState(id: number, over: Partial<PageState> = {}): PageState {
	return {
		pageId: asPageId(id),
		collectiveId: asCollectiveId(1),
		localPath: `Handbuch/Seite ${id}.md`,
		localMtime: 1700,
		remoteFilePath: '',
		remoteFileName: `Seite ${id}.md`,
		parentId: asPageId(92),
		remoteEtag: `etag-${id}`,
		remoteMtime: 1792138978,
		remoteSize: 324,
		baseHash: `base-${id}`,
		metaHash: `meta-${id}`,
		status: 'synced',
		conflictPath: null,
		attachments: [{ id: asAttachmentId(7), name: 'bild.png', etag: 'a-etag', localPath: 'Handbuch/.attachments.10/bild.png', hash: 'h', conflictPath: null }],
		lastSyncedAt: 1792138999000,
		...over,
	};
}

/** A complete, valid state with two pages, one collective and one tag cache entry. */
function validState(): SyncState {
	return {
		schemaVersion: 2,
		serverUrl: SERVER,
		user: 'alice',
		collectives: { '1': { collectiveId: asCollectiveId(1), name: 'Handbuch', localFolder: 'Handbuch' } },
		pages: { '10': pageState(10), '92': pageState(92, { status: 'conflict', baseHash: '', conflictPath: 'Handbuch/Handbuch (Konflikt 2026-10-16 1430).md' }) },
		tags: { '1': [{ id: asTagId(3), name: 'Projekt', color: '#00ff00' }] },
	};
}

/** Deep copy of a valid state, mutated by `mutate`, typed as unknown like parsed JSON. */
function mutated(mutate: (raw: Record<string, unknown>) => void): unknown {
	const raw = JSON.parse(JSON.stringify(validState())) as Record<string, unknown>;
	mutate(raw);
	return raw;
}

describe('emptyState', () => {
	it('creates a state with the current schema version and the given server and user and no collectives, pages or tags', () => {
		expect(emptyState(SERVER, 'alice')).toEqual({
			schemaVersion: 2,
			serverUrl: SERVER,
			user: 'alice',
			collectives: {},
			pages: {},
			tags: {},
		});
	});
});

describe('parseSyncState', () => {
	it('accepts a valid state from its JSON form and returns an equal object', () => {
		const state = validState();
		expect(parseSyncState(JSON.parse(JSON.stringify(state)))).toEqual(state);
	});

	it('accepts the empty state', () => {
		const empty = emptyState(SERVER, 'alice');
		expect(parseSyncState(JSON.parse(JSON.stringify(empty)))).toEqual(empty);
	});

	it('returns null for another schemaVersion', () => {
		expect(parseSyncState(mutated((raw) => { raw.schemaVersion = 3; }))).toBeNull();
	});

	it('returns null when a required page field is missing', () => {
		expect(parseSyncState(mutated((raw) => { delete (raw.pages as Record<string, Record<string, unknown>>)['10']?.remoteEtag; }))).toBeNull();
	});

	it('returns null for an unknown page status', () => {
		expect(parseSyncState(mutated((raw) => { (raw.pages as Record<string, Record<string, unknown>>)['10']!.status = 'bogus'; }))).toBeNull();
	});

	it('accepts a page with status collision and keeps the status', () => {
		const state = validState();
		state.pages['10'] = { ...state.pages['10']!, status: 'collision', baseHash: '', localPath: 'Handbuch/Seite 10.md' };
		const parsed = parseSyncState(JSON.parse(JSON.stringify(state)));
		expect(parsed?.pages['10']).toMatchObject({ status: 'collision', baseHash: '' });
	});

	it.each([null, 'text', 42, []])('returns null for a non-object value (%j)', (raw) => {
		expect(parseSyncState(raw)).toBeNull();
	});
});

/** The valid state as JSON in the version-1 format: attachments without `conflictPath`. */
function version1State(): unknown {
	const raw = JSON.parse(JSON.stringify(validState())) as Record<string, unknown>;
	raw.schemaVersion = 1;
	const pages = raw.pages as Record<string, Record<string, unknown>>;
	for (const page of Object.values(pages)) {
		for (const item of page.attachments as Record<string, unknown>[]) delete item.conflictPath;
	}
	return raw;
}

describe('parseSyncState: schema migration from version 1', () => {
	it('widens a valid version-1 state: every attachment gets conflictPath: null, all other data is kept', () => {
		expect(parseSyncState(version1State())).toEqual(validState());
	});

	it('does not treat a valid version-1 state as starting without state', () => {
		const parsed = parseSyncState(version1State());
		expect(parsed).not.toBeNull();
		expect(parsed?.schemaVersion).toBe(2);
		expect(parsed?.pages['10']?.attachments[0]?.conflictPath).toBeNull();
		expect(parsed?.pages['10']?.attachments[0]?.hash).toBe('h');
		expect(parsed?.pages['92']?.conflictPath).toBe('Handbuch/Handbuch (Konflikt 2026-10-16 1430).md');
	});

	it('keeps a conflictPath that a version-1 attachment already has', () => {
		const raw = version1State() as Record<string, unknown>;
		const attachments = (raw.pages as Record<string, Record<string, unknown>>)['10']?.attachments as Record<string, unknown>[];
		attachments[0]!.conflictPath = 'Handbuch/.attachments.10/bild (Konflikt 2026-10-16 1430).png';

		expect(parseSyncState(raw)?.pages['10']?.attachments[0]?.conflictPath).toBe('Handbuch/.attachments.10/bild (Konflikt 2026-10-16 1430).png');
	});

	it('returns null for version 1 with an attachment carrying unknown keys', () => {
		const raw = version1State() as Record<string, unknown>;
		const attachments = (raw.pages as Record<string, Record<string, unknown>>)['10']?.attachments as Record<string, unknown>[];
		attachments[0]!.bogus = 'x';

		expect(parseSyncState(raw)).toBeNull();
	});

	it('returns null for another schemaVersion', () => {
		expect(parseSyncState(mutated((raw) => { raw.schemaVersion = 0; }))).toBeNull();
	});
});

describe('isCollision', () => {
	it.each<{ name: string; status: PageState['status']; expected: boolean }>([
		{ name: 'is true for status collision', status: 'collision', expected: true },
		{ name: 'is false for status synced', status: 'synced', expected: false },
		{ name: 'is false for status conflict, which is a linked page', status: 'conflict', expected: false },
	])('$name', ({ status, expected }) => {
		expect(isCollision({ status })).toBe(expected);
	});
});

describe('serializeSyncState', () => {
	it('gives the same string for equal states whose pages were inserted in another order', () => {
		const state = validState();
		const reordered: SyncState = { ...state, pages: { '92': state.pages['92']!, '10': state.pages['10']! } };
		expect(serializeSyncState(reordered)).toBe(serializeSyncState(state));
	});

	it('gives the same string when the fields of a page object are in another order', () => {
		const state = validState();
		const fieldsReversed = Object.fromEntries(Object.entries(state.pages['10']!).reverse()) as unknown as PageState;
		expect(serializeSyncState({ ...state, pages: { ...state.pages, '10': fieldsReversed } })).toBe(serializeSyncState(state));
	});

	it('round-trips through parseSyncState', () => {
		const state = validState();
		expect(parseSyncState(JSON.parse(serializeSyncState(state)))).toEqual(state);
	});

	it('keeps weak ETags of a compressing proxy unchanged through serialize and parse, so an existing state file needs no migration (ONC-72)', () => {
		const state = validState();
		state.pages['10']!.remoteEtag = 'W/"e1"';
		state.pages['10']!.attachments[0]!.etag = 'W/"a1"';

		const parsed = parseSyncState(JSON.parse(serializeSyncState(state)));

		expect(parsed).toEqual(state);
		expect(parsed?.pages['10']?.remoteEtag).toBe('W/"e1"');
		expect(parsed?.pages['10']?.attachments[0]?.etag).toBe('W/"a1"');
	});
});

describe('sync sentinels', () => {
	it('UNCONFIRMED_REMOTE_MTIME is -1', () => {
		expect(UNCONFIRMED_REMOTE_MTIME).toBe(-1);
	});

	it('UNCHECKED_LOCAL_MTIME is -1', () => {
		expect(UNCHECKED_LOCAL_MTIME).toBe(-1);
	});

	it('a state with both sentinels round-trips through serializeSyncState and parseSyncState', () => {
		const state = validState();
		state.pages['10'] = pageState(10, { localMtime: UNCHECKED_LOCAL_MTIME, remoteMtime: UNCONFIRMED_REMOTE_MTIME });

		const parsed = parseSyncState(JSON.parse(serializeSyncState(state)));

		expect(parsed).toEqual(state);
		expect(parsed?.pages['10']).toMatchObject({ localMtime: -1, remoteMtime: -1 });
	});
});
