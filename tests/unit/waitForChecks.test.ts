import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a CI script)
import { evaluate } from '../../scripts/ci/wait-for-checks.mjs';

type Status = { context: string; status: string };
const run = evaluate as (statuses: Status[]) => { state: string; problems?: string[]; reason?: string; noRequiredChecks?: boolean; soft: string[] };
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

	it('is done when all pass; a red latest or mirror job does not block', () => {
		const result = run([
			s('CI / build-and-test (push)', 'success'),
			s('Integration (Nextcloud versions) / Nextcloud 35 (push)', 'success'),
			s('Integration (Nextcloud versions) / Nextcloud latest (push)', 'failure'),
			s('CI / mirror-github (push)', 'error'),
		]);
		expect(result.state).toBe('done');
		expect(result.soft).toEqual([]);
	});

	it('ignores a pending mirror once both required checks are green', () => {
		expect(run([s('CI / build-and-test (push)', 'success'), s('Integration (Nextcloud versions) / Nextcloud 35 (push)', 'success'), s('CI / mirror-github (push)', 'pending')]).state).toBe('done');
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

const version = 'fixture-version';
const build = 'CI / build-and-test (push)';
const integration = 'Integration (Nextcloud versions) / Nextcloud 35 (push)';

function waitForVersion(statuses: Status[], afterFiveMinutes?: Status[]) {
	const api = 'https://fixture.invalid/api';
	const preload = `
		let elapsed = 0;
		const start = Date.now();
		Date.now = () => start + elapsed;
		globalThis.setTimeout = (callback, delay) => {
			elapsed += delay;
			queueMicrotask(callback);
		};
		globalThis.fetch = async (url) => {
			if (url !== ${JSON.stringify(api + '/commits/' + version + '/status')}) {
				throw new Error('Unexpected request: ' + url);
			}
			const laterStatuses = ${JSON.stringify(afterFiveMinutes ?? null)};
			return Response.json({
				statuses: elapsed > 300_000 && laterStatuses !== null ? laterStatuses : ${JSON.stringify(statuses)},
			});
		};
	`;
	return spawnSync(process.execPath, [
		'--import', 'data:text/javascript,' + encodeURIComponent(preload),
		new URL('../../scripts/ci/wait-for-checks.mjs', import.meta.url).pathname, version,
	], { encoding: 'utf8', env: { API: api }, timeout: 5000 });
}

it('blocks on visible cancellation and accepts both green statuses on a fresh release run', () => {
	for (const missing of [[], [s('CI / mirror-github (push)', 'success')]]) {
		expect(run(missing)).toMatchObject({ state: 'wait', noRequiredChecks: true });
		const absent = waitForVersion(missing);
		expect(absent.status, absent.stderr).toBe(1);
		expect(absent.stderr).toContain(`No required checks reported on ${version}`);
		expect(absent.stdout.match(/Waiting for checks:/g)).toHaveLength(10);
	}

	const green = [s(build, 'success'), s(integration, 'success')];
	const pending = waitForVersion([s(build, 'pending')], green);
	expect(pending.status, pending.stderr).toBe(0);
	expect(pending.stdout.match(/Waiting for checks:/g)).toHaveLength(11);
	expect(pending.stdout).toContain(`All checks on ${version} are green.`);

	const cancelled = [s(build, 'success'), s(integration, 'cancelled')];
	expect(run(cancelled).state).toBe('wait');
	const blocked = waitForVersion(cancelled);
	expect(blocked.status).toBe(1);
	expect(blocked.stderr).toContain(`Timeout while waiting for the checks on ${version}`);
	expect(blocked.stderr).toContain(integration);

	const restarted = waitForVersion(green);
	expect(restarted.status, restarted.stderr).toBe(0);
	expect(restarted.stdout).toContain(`All checks on ${version} are green.`);
});

it('exits with a required failure even if the other check is still pending', () => {
	const failed = waitForVersion([s(build, 'failure'), s(integration, 'pending')]);
	expect(failed.status).toBe(1);
	expect(failed.stderr).toContain(`Checks failed on ${version}: ${build}`);
});
