// Waits for the required build and Nextcloud 35 statuses on a commit and fails if either failed,
// so that a release is not built from a state whose merge checks are still running or red. Used by
// .forgejo/workflows/release.yml. Usage: node scripts/ci/wait-for-checks.mjs <commit>
// Environment: API (repository API URL), TOKEN (read access), optional TIMEOUT_MIN (default 60), APPEAR_MIN (default 5).
import { pathToFileURL } from 'node:url';

const REQUIRED = ['CI / build-and-test (push)', 'Integration (Nextcloud versions) / Nextcloud 35 (push)'];

/**
 * Decides from the commit statuses (`{ context, status }`): `wait` (checks missing or still pending), `failed` (a hard
 * check is red) or `done`. `problems` names the failed checks.
 */
export function evaluate(statuses) {
	const required = statuses.filter((s) => REQUIRED.includes(s.context));
	const failed = required.filter((s) => s.status === 'failure' || s.status === 'error');
	if (failed.length > 0) return { state: 'failed', problems: failed.map((s) => s.context), soft: [] };
	if (required.length === 0) return { state: 'wait', reason: 'no required checks reported yet', noRequiredChecks: true, soft: [] };
	for (const context of REQUIRED) {
		const matches = required.filter((s) => s.context === context);
		if (matches.length !== 1 || matches[0].status !== 'success') {
			return { state: 'wait', reason: `required check missing or not successful: ${context}`, soft: [] };
		}
	}
	return { state: 'done', soft: [] };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
	const [, , sha] = process.argv;
	const { API, TOKEN } = process.env;
	if (sha === undefined || API === undefined) {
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
			for (const context of result.soft) console.warn(`Not blocking, but red: ${context}`);
			console.log(`All checks on ${sha} are green.`);
			return;
		}
		if (result.noRequiredChecks && Date.now() >= appearBy) {
			console.error(`No required checks reported on ${sha} after the waiting time; refusing to release an unchecked commit.`);
			process.exit(1);
		}
		if (Date.now() > deadline) {
			console.error(`Timeout while waiting for the checks on ${sha} (${result.reason}).`);
			process.exit(1);
		}
		console.log(`Waiting for checks: ${result.reason}`);
		await sleep(30_000);
	}
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
