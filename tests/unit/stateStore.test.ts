import { describe, expect, it } from 'vitest';
import { asAttachmentId, asCollectiveId, asPageId, asTagId } from '../../src/api/types';
import { StateStore } from '../../src/sync/stateStore';
import type { StateFile } from '../../src/sync/stateStore';
import { emptyState, serializeSyncState } from '../../src/sync/state';
import type { PageState, SyncState } from '../../src/sync/state';
import { Logger } from '../../src/util/logger';

const SERVER = 'https://cloud.example.com';

/** In-memory StateFile that counts writes. `text` is what is currently stored (null = no file). */
class FakeStateFile implements StateFile {
	text: string | null = null;
	writes = 0;

	async read(): Promise<string | null> {
		return this.text;
	}

	async write(text: string): Promise<void> {
		this.text = text;
		this.writes++;
	}
}

function pageState(id: number): PageState {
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
		attachments: [{ id: asAttachmentId(7), name: 'bild.png', etag: 'a', localPath: 'Handbuch/.attachments.10/bild.png', hash: 'h', conflictPath: null }],
		lastSyncedAt: 1792138999000,
	};
}

function stateWithPage(): SyncState {
	const state = emptyState(SERVER, 'alice');
	state.collectives['1'] = { collectiveId: asCollectiveId(1), name: 'Handbuch', localFolder: 'Handbuch' };
	state.pages['10'] = pageState(10);
	state.tags['1'] = [{ id: asTagId(3), name: 'Projekt', color: '0082c9' }];
	return state;
}

describe('StateStore.load', () => {
	it('returns null when the state file does not exist', async () => {
		const store = new StateStore(new FakeStateFile());

		expect(await store.load()).toBeNull();
	});

	it('returns null when the stored text is not valid JSON', async () => {
		const file = new FakeStateFile();
		file.text = '{"schemaVersion": 1, "serverUrl": ';
		const store = new StateStore(file);

		expect(await store.load()).toBeNull();
	});

	it('returns null when the stored state has another schemaVersion', async () => {
		const file = new FakeStateFile();
		file.text = JSON.stringify({ ...stateWithPage(), schemaVersion: 3 });
		const store = new StateStore(file);

		expect(await store.load()).toBeNull();
	});

	it('returns the state that was saved, when read by a new store on the same file', async () => {
		const file = new FakeStateFile();
		const state = stateWithPage();
		await new StateStore(file).save(state);

		const loaded = await new StateStore(file).load();

		expect(loaded).toEqual(state);
	});

	it('loads a stored version-1 state as version 2 (every attachment gets conflictPath: null) instead of starting without state', async () => {
		const file = new FakeStateFile();
		const raw = JSON.parse(JSON.stringify(stateWithPage())) as Record<string, unknown>;
		raw.schemaVersion = 1;
		const pages = raw.pages as Record<string, Record<string, unknown>>;
		for (const page of Object.values(pages)) {
			for (const item of page.attachments as Record<string, unknown>[]) delete item.conflictPath;
		}
		file.text = JSON.stringify(raw);
		const store = new StateStore(file);

		const loaded = await store.load();

		expect(loaded).toEqual(stateWithPage());
		expect(loaded?.schemaVersion).toBe(2);
		expect(loaded?.pages['10']?.attachments[0]?.conflictPath).toBeNull();
		expect(loaded?.pages['10']?.attachments[0]?.hash).toBe('h');
	});
});

/** A state file exactly as the plugin wrote it before ONC-44 (schema version 1: attachments without `conflictPath`). */
const VERSION_1_TEXT = `{
  "collectives": {
    "1": {
      "collectiveId": 1,
      "localFolder": "Handbuch",
      "name": "Handbuch"
    }
  },
  "pages": {
    "10": {
      "attachments": [
        {
          "etag": "\\"att-7\\"",
          "hash": "29f8b47d4b10232e1f4bf604959edde91f5c8ea0c97359cab0da37a7defa872e",
          "id": 7,
          "localPath": "Handbuch/_attachments/Seite 10/bild.png",
          "name": "bild.png"
        },
        {
          "etag": "\\"att-8\\"",
          "hash": "5153a146b94537f0d2c295cbc999b7248cac35335110067b1776e876efe1223a",
          "id": 8,
          "localPath": "Handbuch/_attachments/Seite 10/plan.pdf",
          "name": "plan.pdf"
        }
      ],
      "baseHash": "9a9334b899a9af8dd1abc62e2858df6a13e618c8b1c108c2d44fba43d18bff7f",
      "collectiveId": 1,
      "conflictPath": null,
      "lastSyncedAt": 1792138999000,
      "localMtime": 1792138999000,
      "localPath": "Handbuch/Seite 10.md",
      "metaHash": "707596607cea93bcc4576348d871fa8d7221ae8ece6625d54cea347ad5710fe0",
      "pageId": 10,
      "parentId": 92,
      "remoteEtag": "\\"1234abcd\\"",
      "remoteFileName": "Seite 10.md",
      "remoteFilePath": "",
      "remoteMtime": 1792138978,
      "remoteSize": 324,
      "status": "synced"
    },
    "92": {
      "attachments": [
        {
          "etag": "\\"att-9\\"",
          "hash": "0b937ce64ce8eea24ac7fda9eb74937c4deb9a2f1a6afd623f99e8961ea650c7",
          "id": 9,
          "localPath": "Handbuch/Kapitel/_attachments/Seite 92/uebersicht.png",
          "name": "uebersicht.png"
        }
      ],
      "baseHash": "33ad43ba9d820e3404cc93e6434d7ad0943bdac1b5cc72e7dde170281bc50dcf",
      "collectiveId": 1,
      "conflictPath": "Handbuch/Kapitel/Seite 92 (Konflikt 2026-10-16 1430).md",
      "lastSyncedAt": 1792139510000,
      "localMtime": 1792139500000,
      "localPath": "Handbuch/Kapitel/Seite 92.md",
      "metaHash": "2c9ae4f97cf831bda8ac1a56e96414e7ac49cae994f95be7ec244247178b2309",
      "pageId": 92,
      "parentId": 0,
      "remoteEtag": "\\"5678ef00\\"",
      "remoteFileName": "Seite 92.md",
      "remoteFilePath": "Kapitel",
      "remoteMtime": 1792139480,
      "remoteSize": 512,
      "status": "conflict"
    }
  },
  "schemaVersion": 1,
  "serverUrl": "https://cloud.example.com",
  "tags": {
    "1": [
      {
        "color": "#0082c9",
        "id": 3,
        "name": "Projekt"
      }
    ]
  },
  "user": "alice"
}`;

/** That state as the current schema version 2 expects it: every attachment carries `conflictPath: null`. */
const MIGRATED: SyncState = {
	schemaVersion: 2,
	serverUrl: SERVER,
	user: 'alice',
	collectives: { '1': { collectiveId: asCollectiveId(1), name: 'Handbuch', localFolder: 'Handbuch' } },
	pages: {
		'10': {
			pageId: asPageId(10),
			collectiveId: asCollectiveId(1),
			localPath: 'Handbuch/Seite 10.md',
			localMtime: 1792138999000,
			remoteFilePath: '',
			remoteFileName: 'Seite 10.md',
			parentId: asPageId(92),
			remoteEtag: '"1234abcd"',
			remoteMtime: 1792138978,
			remoteSize: 324,
			baseHash: '9a9334b899a9af8dd1abc62e2858df6a13e618c8b1c108c2d44fba43d18bff7f',
			metaHash: '707596607cea93bcc4576348d871fa8d7221ae8ece6625d54cea347ad5710fe0',
			status: 'synced',
			conflictPath: null,
			attachments: [
				{ id: asAttachmentId(7), name: 'bild.png', etag: '"att-7"', localPath: 'Handbuch/_attachments/Seite 10/bild.png', hash: '29f8b47d4b10232e1f4bf604959edde91f5c8ea0c97359cab0da37a7defa872e', conflictPath: null },
				{ id: asAttachmentId(8), name: 'plan.pdf', etag: '"att-8"', localPath: 'Handbuch/_attachments/Seite 10/plan.pdf', hash: '5153a146b94537f0d2c295cbc999b7248cac35335110067b1776e876efe1223a', conflictPath: null },
			],
			lastSyncedAt: 1792138999000,
		},
		'92': {
			pageId: asPageId(92),
			collectiveId: asCollectiveId(1),
			localPath: 'Handbuch/Kapitel/Seite 92.md',
			localMtime: 1792139500000,
			remoteFilePath: 'Kapitel',
			remoteFileName: 'Seite 92.md',
			parentId: asPageId(0),
			remoteEtag: '"5678ef00"',
			remoteMtime: 1792139480,
			remoteSize: 512,
			baseHash: '33ad43ba9d820e3404cc93e6434d7ad0943bdac1b5cc72e7dde170281bc50dcf',
			metaHash: '2c9ae4f97cf831bda8ac1a56e96414e7ac49cae994f95be7ec244247178b2309',
			status: 'conflict',
			conflictPath: 'Handbuch/Kapitel/Seite 92 (Konflikt 2026-10-16 1430).md',
			attachments: [
				{ id: asAttachmentId(9), name: 'uebersicht.png', etag: '"att-9"', localPath: 'Handbuch/Kapitel/_attachments/Seite 92/uebersicht.png', hash: '0b937ce64ce8eea24ac7fda9eb74937c4deb9a2f1a6afd623f99e8961ea650c7', conflictPath: null },
			],
			lastSyncedAt: 1792139510000,
		},
	},
	tags: { '1': [{ id: asTagId(3), name: 'Projekt', color: '#0082c9' }] },
};

describe('StateStore.load: a state the plugin wrote before ONC-44 (schema version 1)', () => {
	it('loads it as version 2 with conflictPath: null for every attachment and keeps all other data', async () => {
		const file = new FakeStateFile();
		file.text = VERSION_1_TEXT;

		const loaded = await new StateStore(file).load();

		expect(loaded).toEqual(MIGRATED);
		expect(loaded?.schemaVersion).toBe(2);
		expect(loaded?.pages['10']?.attachments.map((a) => a.conflictPath)).toEqual([null, null]);
		expect(loaded?.pages['92']?.attachments.map((a) => a.conflictPath)).toEqual([null]);
	});

	it('does not log "starting without state"', async () => {
		const log = new Logger();
		const file = new FakeStateFile();
		file.text = VERSION_1_TEXT;

		const loaded = await new StateStore(file, log).load();

		expect(loaded).not.toBeNull();
		expect(log.entries().filter((entry) => entry.message.includes('starting without state'))).toEqual([]);
	});
});

describe('StateStore.save', () => {
	it('writes the state on the first save and reports true', async () => {
		const file = new FakeStateFile();
		const state = stateWithPage();

		const written = await new StateStore(file).save(state);

		expect(written).toBe(true);
		expect(file.writes).toBe(1);
		expect(file.text).toBe(serializeSyncState(state));
	});

	it('does not write again when the same state is saved twice', async () => {
		const file = new FakeStateFile();
		const store = new StateStore(file);
		const state = stateWithPage();
		await store.save(state);

		const written = await store.save(state);

		expect(written).toBe(false);
		expect(file.writes).toBe(1);
	});

	it('writes again when the state changed', async () => {
		const file = new FakeStateFile();
		const store = new StateStore(file);
		const state = stateWithPage();
		await store.save(state);
		const changed = { ...state, pages: { ...state.pages, '10': { ...pageState(10), status: 'conflict' as const, conflictPath: 'Handbuch/Seite 10 (Konflikt 2026-10-16 1430).md' } } };

		const written = await store.save(changed);

		expect(written).toBe(true);
		expect(file.writes).toBe(2);
		expect(file.text).toBe(serializeSyncState(changed));
	});

	it('does not write an identical state after load, even if the stored text is formatted differently', async () => {
		const state = stateWithPage();
		const file = new FakeStateFile();
		file.text = JSON.stringify(state);
		const store = new StateStore(file);
		const loaded = await store.load();
		expect(loaded).not.toBeNull();

		const written = await store.save(loaded ?? state);

		expect(written).toBe(false);
		expect(file.writes).toBe(0);
		expect(file.text).toBe(JSON.stringify(state));
	});
});
