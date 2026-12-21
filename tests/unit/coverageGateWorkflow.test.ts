import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(new URL('../../.forgejo/workflows/coverage-gate.yml', import.meta.url), 'utf8');
const trigger = workflow.slice(workflow.indexOf('pull_request_target:'), workflow.indexOf('jobs:'));

/** The step whose name contains `marker`, from its head line to the next step. */
const step = (marker: string): string => {
	const at = workflow.indexOf(marker);
	expect(at, `the step "${marker}" is missing from coverage-gate.yml`).toBeGreaterThanOrEqual(0);
	const ends = [workflow.indexOf('\n      - ', at), workflow.indexOf('\n      # ', at)].filter((i) => i > at);
	return workflow.slice(at, ends.length === 0 ? workflow.length : Math.min(...ends));
};

const MEASURE_BASELINE = 'Measure the current main baseline';
const MEASURE_MERGE_STATE = 'Measure the merge state of the pull request';
const READ_COMMENTS = 'Read the pull request comments';
const EVALUATE = 'Evaluate the gate';
const PUBLISH = 'Publish the verdict comment';

describe('coverage-gate.yml: the check runs from main, not from the pull request', () => {
	it('triggers on pull_request_target for every new commit, without a paths filter', () => {
		expect(workflow).toContain('pull_request_target:');
		expect(trigger, 'the gate must not run on pull_request (ADR 0029: no paths filter, reported on every pull request)').not.toContain('pull_request:');
		for (const type of ['opened', 'synchronize', 'reopened']) {
			expect(trigger, `the trigger must include ${type}`).toContain(type);
		}
		expect(trigger).not.toContain('paths:');
	});

	it('runs only for pull requests from this repository, like pr-release-label.yml', () => {
		expect(workflow).toContain('if: github.event.pull_request.head.repo.full_name == github.repository');
	});

	it('checks out the base revision and keeps no credential in git', () => {
		const checkout = step('- uses: actions/checkout@v4');
		expect(checkout).toContain('ref: ${{ github.event.pull_request.base.sha }}');
		expect(checkout).toContain('persist-credentials: false');
		expect(checkout).toContain('fetch-depth: 0');
	});

	it('refuses to run when the base branch does not carry the gate script', () => {
		expect(workflow).toContain('if [ ! -f scripts/ci/coverage-gate.mjs ]; then');
		expect(workflow).toContain('node scripts/ci/coverage-gate.mjs');
	});
});

describe('coverage-gate.yml: unprivileged measurement is separated from the verdict', () => {
	it('measures baseline and merge state with the same command as the ci unit step', () => {
		const baseline = step(MEASURE_BASELINE);
		const mergeState = step(MEASURE_MERGE_STATE);
		for (const [name, body] of [[MEASURE_BASELINE, baseline], [MEASURE_MERGE_STATE, mergeState]] as const) {
			expect(body, `${name} must run npm ci like ci.yml`).toContain('npm ci --prefer-offline --no-audit --no-fund');
			expect(body, `${name} must measure with the coverage command`).toContain('npm run test:coverage');
		}
		expect(workflow.match(/npm run test:coverage/g)).toHaveLength(2);
	});

	it('gives github.token only to the two API steps', () => {
		expect(workflow.match(/\$\{\{ github\.token \}\}/g)).toHaveLength(2);
		for (const marker of [MEASURE_BASELINE, MEASURE_MERGE_STATE, EVALUATE, 'Prepare the baseline and the merge state']) {
			expect(step(marker), `the step "${marker}" must not carry the token`).not.toMatch(/github\.token|secrets\.|TOKEN:/);
		}
		expect(step(READ_COMMENTS)).toContain('${{ github.token }}');
		expect(step(PUBLISH)).toContain('${{ github.token }}');
		expect(workflow, 'no secrets for code of the pull request').not.toContain('secrets.');
	});

	it('fetches the comment data after the measurement, so no measurement step can lay data in between', () => {
		expect(workflow.indexOf(MEASURE_MERGE_STATE)).toBeLessThan(workflow.indexOf(READ_COMMENTS));
		expect(workflow.indexOf(READ_COMMENTS)).toBeLessThan(workflow.indexOf(EVALUATE));
		expect(workflow.indexOf(EVALUATE)).toBeLessThan(workflow.indexOf(PUBLISH));
	});

	it('reads the provenance from the worktrees and removes any stale verdict first', () => {
		const evaluate = step(EVALUATE);
		expect(evaluate).toContain('rm -f "${RUNNER_TEMP:-/tmp}/gate-comment.md"');
		expect(evaluate).toContain('git -C "${RUNNER_TEMP:-/tmp}/pr" merge-base --is-ancestor "${HEAD_SHA}" HEAD');
		expect(evaluate).toContain('git -C "${RUNNER_TEMP:-/tmp}/pr" merge-base --is-ancestor "${BASE_SHA}" HEAD');
		expect(evaluate).toContain('--base-commit');
		expect(evaluate).toContain('--current-commit');
		expect(evaluate, 'the evaluation must pass the comment data as a file, not as shell text').toContain('--comments "${RUNNER_TEMP:-/tmp}/pr-comments.json"');
	});

	it('publishes only after the evaluation ran, and always as one marked comment', () => {
		const publish = step(PUBLISH);
		expect(publish).toContain("if: always() && steps.evaluate.outcome != 'skipped'");
		expect(publish).toContain('<!-- coverage-gate -->');
		expect(publish, 'the body reaches the API only as a JSON file').toContain('JSON.stringify({ body })');
		expect(publish).toContain('--data-binary @');
		expect(publish).toContain('${API}/issues/${PR}/comments');
		expect(publish).toContain('${API}/issues/comments/${EXISTING}');
	});
});

describe('coverage-gate.yml: no way to force a green run', () => {
	it('contains no continue-on-error, no || true and no secret', () => {
		expect(workflow).not.toContain('continue-on-error');
		expect(workflow).not.toContain('|| true');
		expect(workflow).not.toContain('secrets.');
	});

	it('builds the expected merge state with a real merge that fails on conflicts', () => {
		const prepare = step('Prepare the baseline and the merge state');
		expect(prepare).toContain('git worktree add --detach');
		expect(prepare).toContain('merge --no-edit "${HEAD_SHA}"');
		expect(prepare, 'a merge conflict must fail the gate, not be swallowed').not.toMatch(/merge.*\|\|/);
	});
});