import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a release script)
import { mergedReleaseLabels } from '../../scripts/release-prs.mjs';

type Pr = { number: number; merged: boolean; merge_commit_sha: string | null; labels: { name: string }[] };
type Commit = { sha: string; subject: string };
const collect = mergedReleaseLabels as (args: { api: string; token: string; fetchImpl: unknown; commits: Commit[] }) => Promise<string[]>;

const pr = (number: number, labels: string[], merged = true, sha = `merge-${number}`): Pr => ({
	number,
	merged,
	merge_commit_sha: merged ? sha : null,
	labels: labels.map((name) => ({ name })),
});
const mergeCommit = (number: number): Commit => ({ sha: `merge-${number}`, subject: `Merge pull request 'PR ${number}' (#${number}) from branch into main` });

const fakeApi = (prs: Pr[]) => {
	const urls: string[] = [];
	const fetchImpl = async (url: unknown) => {
		const raw = String(url);
		urls.push(raw);
		expect(raw, 'the instance has no commits/{sha}/pulls endpoint').not.toMatch(/\/commits\/[^/]+\/pulls/);
		const u = new URL(raw);
		if (!u.pathname.endsWith('/pulls')) throw new Error(`unexpected endpoint: ${raw}`);
		const state = u.searchParams.get('state');
		const visible = state === 'all' ? prs : prs.filter((p) => !p.merged);
		const page = Number(u.searchParams.get('page') ?? '1');
		const limit = Math.min(Number(u.searchParams.get('limit') ?? '10'), 50);
		const slice = visible.slice((page - 1) * limit, page * limit);
		const next = page * limit < visible.length ? `<${u.origin}${u.pathname}?state=all&limit=${limit}&page=${page + 1}>; rel="next"` : null;
		return {
			ok: true,
			status: 200,
			json: async () => slice,
			headers: { get: (name: string) => (name.toLowerCase() === 'link' ? next : null) },
		};
	};
	return { fetchImpl, urls };
};

const run = async (prs: Pr[], commits: Commit[]) => {
	const api = fakeApi(prs);
	const labels = await collect({ api: 'https://forgejo.example/api/v1/repos/owner/repo', token: 'test-token', fetchImpl: api.fetchImpl, commits });
	return { labels, urls: api.urls };
};

describe('mergedReleaseLabels: pull requests since the last tag', () => {
	it('collects the labels of merged pull requests from every page of pulls?state=all', async () => {
		const prs = Array.from({ length: 55 }, (_, i) => pr(i + 1, i + 1 === 54 ? ['release:minor'] : i + 1 === 55 ? ['release:major'] : ['release:none']));
		const commits = prs.map((p) => mergeCommit(p.number));
		const { labels, urls } = await run(prs, commits);
		expect(labels).toContain('release:minor');
		expect(labels).toContain('release:major');
		expect(labels).toContain('release:none');
		expect(urls.length, 'a single request cannot cover 55 pull requests').toBeGreaterThan(1);
		expect(urls.every((raw) => raw.includes('state=all'))).toBe(true);
	});

	it('ignores open and closed but unmerged pull requests', async () => {
		const prs = [pr(1, ['release:fix']), pr(2, ['release:minor'], false), pr(3, ['release:major'], false)];
		const { labels } = await run(prs, [mergeCommit(1)]);
		expect(labels).toEqual(['release:fix']);
	});

	it('counts only pull requests whose merge commit is reachable since the tag', async () => {
		const prs = [pr(1, ['release:minor']), pr(2, ['release:major'])];
		const { labels } = await run(prs, [mergeCommit(1)]);
		expect(labels).toEqual(['release:minor']);
	});

	it('refuses a merged pull request with missing or contradictory release labels', async () => {
		await expect(run([pr(1, [])], [mergeCommit(1)])).rejects.toThrow('exactly one release label');
		await expect(run([pr(1, ['release:fix', 'release:minor'])], [mergeCommit(1)])).rejects.toThrow('exactly one release label');
	});
});

describe('mergedReleaseLabels: commits without a pull request', () => {
	it('lets a direct push contribute no labels', async () => {
		const { labels } = await run([pr(1, ['release:fix'])], [{ sha: 'direct-1', subject: 'Update the README' }]);
		expect(labels).toEqual([]);
	});

	it('refuses a merge subject that contradicts the API merge commit', async () => {
		const prs = [pr(7, ['release:fix'], true, 'api-sha-7')];
		const commits = [{ sha: 'merge-7', subject: "Merge pull request 'Anchors' (#7) from pla-7 into main" }];
		await expect(run(prs, commits)).rejects.toThrow('contradicts commit');
	});

	it('refuses a merge subject whose pull request is not merged', async () => {
		const commits = [{ sha: 'merge-8', subject: "Merge pull request 'Still open' (#8) from pla-8 into main" }];
		await expect(run([pr(8, ['release:major'], false)], commits)).rejects.toThrow('missing or contradicts');
	});

	it('uses a matching merge subject when the merged pull request has no merge SHA', async () => {
		const merged = { ...pr(7, ['release:fix']), merge_commit_sha: null };
		const commits = [{ sha: 'merge-7', subject: "Merge pull request 'Anchors' (#7) from pla-7 into main" }];
		expect((await run([merged], commits)).labels).toEqual(['release:fix']);
	});

	it('does not interpret an arbitrary subject mentioning a pull request as a merge', async () => {
		const { labels } = await run([pr(7, ['release:fix'])], [{ sha: 'direct', subject: 'Document issue (#7)' }]);
		expect(labels).toEqual([]);
	});
});

describe('mergedReleaseLabels: pagination safety', () => {
	it('does not send its token to a pagination URL on another host', async () => {
		let calls = 0;
		const fetchImpl = async () => {
			calls++;
			return { ok: true, json: async () => [], headers: { get: () => '<https://other.example/pulls?state=all&limit=50>; rel="next"' } };
		};
		await expect(collect({ api: 'https://forgejo.example/api/v1/repos/owner/repo', token: 'test-token', fetchImpl, commits: [] })).rejects.toThrow('pagination URL');
		expect(calls).toBe(1);
	});
});
