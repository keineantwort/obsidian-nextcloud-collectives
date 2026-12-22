// The passes after "Create sub-page" put a note below a synced leaf (ONC-89): the upload turns the leaf
// into a folder page on the server, the follow-up pass moves the parent's note into its folder, and a
// further pass has nothing left to do — no operation twice, no duplicate page.
import { describe, expect, it } from 'vitest';
import {
	asCollectiveId, asPageId, localFile, opsOf, page, pageState, planFor, remote, remoteCollective, seitePage, startPage, syncState,
} from '../fakes/plannerFixtures';
import type { SyncState } from '../../src/sync/state';

/** The sub-page the command created below the leaf "Seite", as the server lists it after the upload. */
function kindPage(): ReturnType<typeof page> {
	return page(21, { title: 'Kind', fileName: 'Kind.md', filePath: 'Seite', parentId: asPageId(10) });
}

/** The leaf "Seite" as the folder page the server made of it (Collectives turns Title.md into Title/Readme.md). */
function folderNoteSeite(): ReturnType<typeof seitePage> {
	return seitePage({ fileName: 'Readme.md', filePath: 'Seite' });
}

function convertedRemote(): ReturnType<typeof remote> {
	return remote([remoteCollective(1, 'Coll', [startPage(), folderNoteSeite(), kindPage()])]);
}

function plainState(): SyncState {
	return syncState({
		collectives: [{ collectiveId: asCollectiveId(1), name: 'Coll', localFolder: 'Coll' }],
		tags: { '1': [] },
	});
}

describe('planSync: a sub-page the command created below a leaf (ONC-89)', () => {
	it('moves the parent’s note into its new folder in the follow-up pass, and uploads nothing again', () => {
		const state = plainState();
		state.pages['1'] = pageState(startPage(), 1, 'Coll/Coll.md');
		state.pages['10'] = pageState(seitePage(), 1, 'Coll/Seite.md'); // still the leaf of before the upload
		state.pages['21'] = pageState(kindPage(), 1, 'Coll/Seite/Kind.md'); // the command’s note, uploaded by the pass before
		const plan = planFor({
			remote: convertedRemote(),
			state,
			files: [localFile('Coll/Coll.md', 1), localFile('Coll/Seite.md', 10), localFile('Coll/Seite/Kind.md', 21)],
		});

		const [rename] = opsOf(plan, 'renameLocal');
		expect(opsOf(plan, 'renameLocal')).toHaveLength(1);
		expect(rename?.page.id).toBe(asPageId(10));
		expect(rename?.from).toBe('Coll/Seite.md');
		expect(rename?.path).toBe('Coll/Seite/Seite.md');
		expect(opsOf(plan, 'createRemote')).toEqual([]);
		expect(opsOf(plan, 'create')).toEqual([]);
		expect(plan.skips).toEqual([]);
		expect(plan.followUp).toBe(false);
	});

	it('plans nothing once the parent’s note sits in its folder: no operation runs twice', () => {
		const state = plainState();
		state.pages['1'] = pageState(startPage(), 1, 'Coll/Coll.md');
		state.pages['10'] = pageState(folderNoteSeite(), 1, 'Coll/Seite/Seite.md');
		state.pages['21'] = pageState(kindPage(), 1, 'Coll/Seite/Kind.md');
		const plan = planFor({
			remote: convertedRemote(),
			state,
			files: [localFile('Coll/Coll.md', 1), localFile('Coll/Seite/Seite.md', 10), localFile('Coll/Seite/Kind.md', 21)],
		});

		expect(plan.ops).toEqual([]);
		expect(plan.skips).toEqual([]);
		expect(plan.followUp).toBe(false);
	});
});
