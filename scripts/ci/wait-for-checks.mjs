// Waits until the other workflows on a commit (CI, integration tests, mirror) are finished and fails if one of them failed,
// so that a release is not built from a state whose merge checks are still running or red. Used by
// .forgejo/workflows/release.yml. Usage: node scripts/ci/wait-for-checks.mjs <commit>
// Environment: API (repository API URL), TOKEN (read access), optional TIMEOUT_MIN (default 60), APPEAR_MIN (default 5).
import { pathToFileURL } from 'node:url';

const OWN = /^Release \//; // this workflow, pending itself
const PULL_REQUEST = /\(pull_request\)$/;
const SOFT = /latest|mirror-github/; // may be red (early warning) or is not needed for the release files
const PENDING = new Set(['pending', 'running', 'queued']);
const REQUIRED = ['CI / build-and-test (push)', 'Integration (Nextcloud versions) / Nextcloud 35 (push)'];

/**
 * Decides from the commit statuses (`{ context, status }`): `wait` (checks missing or still pending), `failed` (a hard
 * check is red) or `done`. `problems` names the failed checks; `soft` the failed ones that do not block.
 */
export function evaluate(statuses) {
	const relevant = statuses.filter((s) => !OWN.test(s.context) && !PULL_REQUEST.test(s.context));
	const hard = relevant.filter((s) => !SOFT.test(s.context));
	const failed = hard.filter((s) => s.status === 'failure' || s.status === 'error');
	const soft = relevant.filter((s) => SOFT.test(s.context) && (s.status === 'failure' || s.status === 'error')).map((s) => s.context);
	if (failed.length > 0) return { state: 'failed', problems: failed.map((s) => s.context), soft };
	if (hard.length === 0) return { state: 'wait', reason: 'no checks reported yet', soft };
	const pending = relevant.filter((s) => PENDING.has(s.status));
	if (pending.length > 0) return { state: 'wait', reason: `pending: ${pending.map((s) => s.context).join(', ')}`, soft };
	for (const context of REQUIRED) {
		const matches = hard.filter((s) => s.context === context);
		if (matches.length !== 1 || matches[0].status !== 'success') {
			return { state: 'wait', reason: `required check missing, ambiguous or not successful: ${context}`, soft };
		}
	}
	const unknown = hard.filter((s) => s.status !== 'success');
	if (unknown.length > 0) return { state: 'wait', reason: `unknown check result: ${unknown.map((s) => s.context).join(', ')}`, soft };
	return { state: 'done', soft };
}

/** Evaluate current mandatory Actions jobs. Any repetition remains blocked for manual investigation. */
export function evaluateJobs(jobs) {
	const failed = jobs.filter((job) => job.status === 'failure');
	if (failed.length > 0) return { state: 'failed', reason: `mandatory job failed: ${failed.map((job) => job.name).join(', ')}` };
	for (const job of jobs) {
		if (!Number.isSafeInteger(job.attempt) || job.attempt < 1 || typeof job.handle !== 'string' || job.handle.length === 0) {
			return { state: 'blocked', reason: `invalid attempt or handle: ${job.name}` };
		}
		if (job.attempt !== 1 || job.status === 'cancelled') return { state: 'blocked', reason: `cancelled or repeated mandatory job: ${job.name}` };
		if (['waiting', 'blocked', 'running'].includes(job.status)) continue;
		if (job.status !== 'success' || !Number.isSafeInteger(job.task_id) || job.task_id < 1) {
			return { state: 'blocked', reason: `unknown or invalid mandatory job result: ${job.name}` };
		}
	}
	if (jobs.some((job) => job.status !== 'success')) return { state: 'wait', reason: 'mandatory jobs still running' };
	// Forgejo can overwrite a cancelled status with success in the same attempt. An API snapshot does not prove
	// uninterrupted execution, even when both jobs are green. ONC-96 remains blocked until that evidence exists.
	return { state: 'blocked', reason: 'successful first attempts do not prove an uninterrupted job history' };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function readJobs(api, token, sha) {
	const headers = { Authorization: `token ${token}` };
	const get = async (url) => {
		const response = await fetch(url, { headers });
		if (!response.ok) throw new Error(`Actions API request failed: HTTP ${response.status}`);
		return response.json();
	};
	const repo = await get(api);
	const parts = new URL(api).pathname.match(/^\/api\/v1\/repos\/([^/]+)\/([^/]+)$/);
	if (parts === null || repo.id !== 20 || repo.fork !== false
		|| repo.full_name !== 'keineantwort.de/nextcloud-collectives'
		|| repo.full_name !== `${decodeURIComponent(parts[1])}/${decodeURIComponent(parts[2])}`) throw new Error('Invalid original repository identity.');
	const jobs = [];
	for (const [workflow, name] of [['ci.yml', 'build-and-test'], ['integration.yml', 'Nextcloud 35']]) {
		const found = [];
		let total;
		for (let page = 1; ; page++) {
			if (page > 100) throw new Error(`Too many run pages for ${workflow}.`);
			const query = new URLSearchParams({ workflow_id: workflow, event: 'push', ref: 'refs/heads/main', head_sha: sha, page: String(page), limit: '50' });
			const result = await get(`${api}/actions/runs?${query}`);
			if (!Array.isArray(result.workflow_runs) || !Number.isSafeInteger(result.total_count) || result.total_count < 0 || (total !== undefined && total !== result.total_count)) {
				throw new Error(`Incomplete or inconsistent runs for ${workflow}.`);
			}
			total = result.total_count;
			found.push(...result.workflow_runs);
			if (found.length === total) break;
			if (result.workflow_runs.length === 0 || found.length > total) throw new Error(`Incomplete runs for ${workflow}.`);
		}
		if (found.length !== 1) throw new Error(`Expected one push run for ${workflow}, found ${found.length}.`);
		const run = found[0];
		let payload;
		try { payload = JSON.parse(run.event_payload); } catch { throw new Error(`Invalid push payload for ${workflow}.`); }
		if (!Number.isSafeInteger(run.id) || run.id < 1 || run.repository?.id !== repo.id || run.repository?.full_name !== repo.full_name
			|| run.workflow_id !== workflow || run.commit_sha !== sha || run.event !== 'push' || run.trigger_event !== 'push'
			|| run.prettyref !== 'main' || run.is_ref_deleted !== false || run.is_fork_pull_request !== false
			|| payload?.repository?.id !== repo.id || payload.ref !== 'refs/heads/main' || payload.after !== sha) {
			throw new Error(`Push run identity is inconsistent for ${workflow}.`);
		}
		const list = await get(`${api}/actions/runs/${run.id}/jobs`);
		if (!Array.isArray(list)) throw new Error(`Invalid jobs for ${workflow}.`);
		const matches = list.filter((job) => job.name === name);
		if (matches.length !== 1 || matches[0].repo_id !== repo.id || matches[0].run_id !== run.id
			|| !Number.isSafeInteger(matches[0].id) || matches[0].id < 1) throw new Error(`Missing or ambiguous job ${name}.`);
		jobs.push(matches[0]);
	}
	return jobs;
}

async function main() {
	const [, , sha] = process.argv;
	const { API, TOKEN } = process.env;
	if (sha === undefined || !/^[0-9a-f]{40}$/.test(sha) || API === undefined || !TOKEN) {
		console.error('Usage: API=<repo api url> TOKEN=<token> node scripts/ci/wait-for-checks.mjs <commit>');
		process.exit(1);
	}
	const deadline = Date.now() + Number(process.env.TIMEOUT_MIN ?? 60) * 60_000;
	const appearBy = Date.now() + Number(process.env.APPEAR_MIN ?? 5) * 60_000;
	for (;;) {
		const response = await fetch(`${API}/commits/${sha}/status`, { headers: { Authorization: `token ${TOKEN}` } });
		if (!response.ok) {
			console.error(`Reading the statuses of ${sha} failed: HTTP ${response.status}`);
			process.exit(1);
		}
		const body = await response.json();
		const statuses = (body.statuses ?? []).map((s) => ({ context: String(s.context), status: String(s.status ?? s.state) }));
		const result = evaluate(statuses);
		if (result.state === 'failed') {
			console.error(`Checks failed on ${sha}: ${result.problems.join(', ')}`);
			process.exit(1);
		}
		if (result.state === 'done') {
			try {
				const checked = evaluateJobs(await readJobs(API, TOKEN, sha));
				if (checked.state !== 'wait') {
					console.error(`Release blocked on ${sha}: ${checked.reason}.`);
					process.exit(1);
				}
			} catch (error) {
				console.error(`Release blocked on ${sha}: ${error instanceof Error ? error.message : String(error)}`);
				process.exit(1);
			}
		}
		if (result.reason?.startsWith('no checks') && Date.now() > appearBy) {
			console.error(`No checks reported on ${sha} after the waiting time; refusing to release an unchecked commit.`);
			process.exit(1);
		}
		if (Date.now() > deadline) {
			console.error(`Timeout while waiting for the checks on ${sha} (${result.reason ?? 'mandatory jobs still running'}).`);
			process.exit(1);
		}
		console.log(`Waiting for checks: ${result.reason ?? 'mandatory jobs still running'}`);
		await sleep(30_000);
	}
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
