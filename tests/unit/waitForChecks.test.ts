import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain ES module without types (a CI script)
import { evaluate, evaluateJobs, readJobs } from '../../scripts/ci/wait-for-checks.mjs';

type Status = { context: string; status: string };
const run = evaluate as (statuses: Status[]) => { state: string; problems?: string[]; reason?: string; soft: string[] };
type Job = { name: string; status: string; attempt: number; handle: string; task_id: number };
const checkJobs = evaluateJobs as (jobs: Job[]) => { state: string; reason: string };
const getJobs = readJobs as (api: string, token: string, sha: string) => Promise<Job[]>;
const s = (context: string, status: string): Status => ({ context, status });

describe('wait-for-checks evaluate', () => {
	it('waits while nothing is reported, ignoring the release run itself and pull request checks', () => {
		expect(run([]).state).toBe('wait');
		expect(run([s('Release / release (workflow_dispatch)', 'pending'), s('CI / build-and-test (pull_request)', 'success')]).state).toBe('wait');
	});

	it('ignores its own pending status when the run was started by a push', () => {
		const result = run([
			s('Release / release (push)', 'pending'),
			s('CI / build-and-test (push)', 'success'),
			s('Integration (Nextcloud versions) / Nextcloud 35 (push)', 'success'),
		]);
		expect(result.state).toBe('done');
		expect(result.soft).toEqual([]);
	});

	it('waits while a check is pending', () => {
		const result = run([s('CI / build-and-test (push)', 'success'), s('Integration (Nextcloud versions) / Nextcloud 35 (push)', 'pending')]);
		expect(result.state).toBe('wait');
		expect(result.reason).toContain('Nextcloud 35');
	});

	it('fails on a red hard check', () => {
		const result = run([s('CI / build-and-test (push)', 'failure'), s('Integration (Nextcloud versions) / Nextcloud 35 (push)', 'success')]);
		expect(result).toMatchObject({ state: 'failed', problems: ['CI / build-and-test (push)'] });
	});

	it('is done when all pass; a red latest or mirror job does not block but is named', () => {
		const result = run([
			s('CI / build-and-test (push)', 'success'),
			s('Integration (Nextcloud versions) / Nextcloud 35 (push)', 'success'),
			s('Integration (Nextcloud versions) / Nextcloud latest (push)', 'failure'),
			s('CI / mirror-github (push)', 'error'),
		]);
		expect(result.state).toBe('done');
		expect(result.soft).toHaveLength(2);
	});

	it('still waits for a pending soft check', () => {
		expect(run([s('CI / build-and-test (push)', 'success'), s('CI / mirror-github (push)', 'pending')]).state).toBe('wait');
	});

	it('fails the push run when an integration check of the merge commit is red', () => {
		const result = run([
			s('CI / build-and-test (push)', 'success'),
			s('Integration (Nextcloud versions) / Nextcloud 35 (push)', 'failure'),
			s('Release / release (push)', 'pending'),
		]);
		expect(result).toMatchObject({ state: 'failed', problems: ['Integration (Nextcloud versions) / Nextcloud 35 (push)'] });
	});
});

describe('mandatory Actions jobs', () => {
	const job = (name: string, status = 'success', attempt = 1) => ({ name, status, attempt, handle: 'job-handle', task_id: 1 });
	it('blocks even green first attempts when uninterrupted execution is not proven', () => {
		expect(checkJobs([job('build-and-test'), job('Nextcloud 35')])).toMatchObject({ state: 'blocked' });
	});
	it('blocks a successful repeat and a cancelled attempt', () => {
		expect(checkJobs([job('build-and-test', 'success', 2)])).toMatchObject({ state: 'blocked' });
		expect(checkJobs([job('build-and-test', 'cancelled')])).toMatchObject({ state: 'blocked' });
	});
	it('blocks after an observed cancellation even when the same attempt later appears green', () => {
		const ci = job('build-and-test');
		const integration = job('Nextcloud 35');
		expect(checkJobs([ci, { ...integration, status: 'cancelled' }])).toMatchObject({
			state: 'blocked', reason: 'cancelled or repeated mandatory job: Nextcloud 35',
		});
		expect(checkJobs([ci, integration])).toMatchObject({
			state: 'blocked', reason: 'successful first attempts do not prove an uninterrupted job history',
		});
	});

	it('waits for the delayed integration job and still requires history when it turns green', () => {
		const ci = job('build-and-test');
		expect(checkJobs([ci, job('Nextcloud 35', 'waiting')])).toMatchObject({ state: 'wait' });
		expect(checkJobs([ci, job('Nextcloud 35')])).toMatchObject({ state: 'blocked' });
	});

	it('reports a genuine failure even if the other mandatory job was cancelled', () => {
		expect(checkJobs([job('build-and-test', 'cancelled'), job('Nextcloud 35', 'failure')])).toMatchObject({
			state: 'failed', reason: 'mandatory job failed: Nextcloud 35',
		});
	});

	it('prioritizes a genuine failure over a waiting job', () => {
		expect(checkJobs([job('build-and-test', 'waiting'), job('Nextcloud 35', 'failure')])).toMatchObject({ state: 'failed' });
	});
	it('waits for a running first attempt and rejects skipped results', () => {
		expect(checkJobs([job('build-and-test', 'running')])).toMatchObject({ state: 'wait' });
		expect(checkJobs([job('build-and-test', 'skipped')])).toMatchObject({ state: 'blocked' });
	});
});

describe('Actions run identity', () => {
	afterEach(() => vi.unstubAllGlobals());
	it.each([
		{ full_name: 'keineantwort.de/nextcloud-collectives', fork: false },
		{ id: 21, full_name: 'keineantwort.de/nextcloud-collectives', fork: false },
		{ id: 20, full_name: 'keineantwort.de/nextcloud-collectives', fork: true },
		{ id: 20, full_name: 'keineantwort.de/nextcloud-collectives' },
	])('rejects an untrusted repository identity: %o', async (repository) => {
		vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => repository }));
		await expect(getJobs('https://forgejo.example/api/v1/repos/keineantwort.de/nextcloud-collectives', 'test-token', 'a'.repeat(40))).rejects.toThrow('Invalid original repository identity');
	});
	it('binds both jobs to the original repository, push and exact commit', async () => {
		const sha = 'a'.repeat(40);
		const repository = { id: 20, full_name: 'keineantwort.de/nextcloud-collectives', fork: false };
		vi.stubGlobal('fetch', async (url: string) => {
			const u = new URL(url);
			let data: unknown = repository;
			if (u.pathname.endsWith('/actions/runs')) {
				const workflow = u.searchParams.get('workflow_id');
				const id = workflow === 'ci.yml' ? 1 : 2;
				data = { total_count: 1, workflow_runs: [{ id, repository, workflow_id: workflow, commit_sha: sha, event: 'push', trigger_event: 'push', prettyref: 'main', is_ref_deleted: false, is_fork_pull_request: false, event_payload: JSON.stringify({ repository, ref: 'refs/heads/main', after: sha }) }] };
			} else if (u.pathname.endsWith('/jobs')) {
				const id = u.pathname.includes('/runs/1/') ? 1 : 2;
				data = [{ id, repo_id: 20, run_id: id, name: id === 1 ? 'build-and-test' : 'Nextcloud 35', status: 'success', attempt: 1, handle: 'handle', task_id: id }];
			}
			return { ok: true, json: async () => data };
		});
		const jobs = await getJobs('https://forgejo.example/api/v1/repos/keineantwort.de/nextcloud-collectives', 'test-token', sha);
		expect(jobs.map((job: { name: string }) => job.name)).toEqual(['build-and-test', 'Nextcloud 35']);
		expect(checkJobs(jobs).state).toBe('blocked');
	});

	it('rejects a matching SHA whose push payload names a different ref', async () => {
		const sha = 'a'.repeat(40);
		const repository = { id: 20, full_name: 'keineantwort.de/nextcloud-collectives', fork: false };
		vi.stubGlobal('fetch', async (url: string) => {
			const u = new URL(url);
			const data = u.pathname.endsWith('/actions/runs')
				? { total_count: 1, workflow_runs: [{ id: 1, repository, workflow_id: 'ci.yml', commit_sha: sha, event: 'push', trigger_event: 'push', prettyref: 'main', is_ref_deleted: false, is_fork_pull_request: false, event_payload: JSON.stringify({ repository, ref: 'refs/tags/main', after: sha }) }] }
				: repository;
			return { ok: true, json: async () => data };
		});
		await expect(getJobs('https://forgejo.example/api/v1/repos/keineantwort.de/nextcloud-collectives', 'test-token', sha)).rejects.toThrow('identity is inconsistent');
	});
});
