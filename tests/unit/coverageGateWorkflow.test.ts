import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(new URL('../../.forgejo/workflows/coverage-gate.yml', import.meta.url), 'utf8');
const trigger = workflow.slice(workflow.indexOf('\n  pull_request_target:\n'), workflow.indexOf('\njobs:\n'));

/** The step whose name contains `marker`, from its head line to the next step. */
const step = (marker: string): string => {
	const at = workflow.indexOf(marker);
	expect(at, `the step "${marker}" is missing from coverage-gate.yml`).toBeGreaterThanOrEqual(0);
	const ends = [workflow.indexOf('\n      - ', at), workflow.indexOf('\n      # ', at)].filter((i) => i > at);
	return workflow.slice(at, ends.length === 0 ? workflow.length : Math.min(...ends));
};

/** The job body of `name`, from its head line to the line of the next job. */
const job = (name: string): string => {
	const lines = workflow.split('\n');
	const at = lines.findIndex((line) => line === `  ${name}:`);
	expect(at, `the job "${name}" is missing from coverage-gate.yml`).toBeGreaterThanOrEqual(0);
	let end = lines.length;
	for (let i = at + 1; i < lines.length; i += 1) {
		if (/^ {2}\S/.test(lines[i])) {
			end = i;
			break;
		}
	}
	return lines.slice(at, end).join('\n');
};

const MEASURE_BASELINE = 'Measure the current main baseline';
const MEASURE_MERGE_STATE = 'Measure the merge state of the pull request';
const VERIFY_TOOLING = 'Verify the measurement tooling';
const PREPARE = 'Prepare the baseline and the merge state';
const REBUILD = 'Rebuild the measured trees';
const READ_COMMENTS = 'Read the pull request comments';
const EVALUATE = 'Evaluate the gate';
const PUBLISH = 'Publish the verdict comment';

describe('coverage-gate.yml: the check runs from main, not from the pull request', () => {
	it('triggers on pull_request_target with the re-evaluation pokes, without a paths filter', () => {
		expect(workflow).toContain('pull_request_target:');
		expect(trigger, 'the gate must not run on pull_request (ADR 0029: no paths filter, reported on every pull request)').not.toContain('pull_request:');
		for (const type of ['opened', 'synchronize', 'reopened', 'labeled', 'unlabeled']) {
			expect(trigger, `the trigger must include ${type} (PLA-94 W1: a label change re-evaluates an exception)`).toContain(type);
		}
		expect(trigger).not.toContain('paths:');
	});

	it('runs only for pull requests from this repository against the default branch', () => {
		expect(workflow).toContain('if: github.event.pull_request.head.repo.full_name == github.repository');
		expect(workflow).toContain('github.event.pull_request.base.ref == github.event.repository.default_branch');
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

describe('coverage-gate.yml: pull request code is isolated from the write token (PLA-95 H1)', () => {
	it('runs the measurement in its own job without any token', () => {
		const measure = job('measure');
		expect(measure, 'the measurement job must not carry the token').not.toMatch(/github\.token|secrets\.|TOKEN:/);
		expect(measure).toContain('npm ci --prefer-offline --no-audit --no-fund --ignore-scripts');
		for (const name of [PREPARE, MEASURE_BASELINE, MEASURE_MERGE_STATE, VERIFY_TOOLING]) {
			expect(step(name), `the step "${name}" must not carry the token`).not.toMatch(/github\.token|secrets\.|TOKEN:/);
		}
	});

	it('gives github.token only to the two API steps of the decision job', () => {
		expect(workflow.match(/\$\{\{ github\.token \}\}/g)).toHaveLength(2);
		expect(job('check')).toContain('github.token');
		expect(step(READ_COMMENTS)).toContain('${{ github.token }}');
		expect(step(PUBLISH)).toContain('${{ github.token }}');
		expect(workflow, 'no secrets for code of the pull request').not.toContain('secrets.');
	});

	it('keeps the rights minimal and the token off the command line', () => {
		const measure = job('measure');
		const check = job('check');
		expect(measure).toContain('permissions:\n      contents: read');
		expect(check).toContain('permissions:\n      contents: read\n      issues: write');
		expect(workflow.match(/permissions:/g)).toHaveLength(2);
		expect(workflow).toContain('printf \'header = "Authorization: token %s"\\n\'');
		expect(workflow).toContain('--config "${RUNNER_TEMP:-/tmp}/curl.conf"');
		expect(workflow).not.toContain('-H "Authorization: token');
	});

	it('hands the measurements over as artifacts and never executes the measurement script here', () => {
		expect(workflow).toContain('actions/upload-artifact@v4');
		expect(workflow).toContain('actions/download-artifact@v4');
		const check = job('check');
		expect(check).not.toContain('npm ci');
		expect(check).not.toContain('vitest run');
	});

	it('runs the decision job after every outcome of the measurement', () => {
		// A failed measurement must still produce a verdict: the decision job runs fail-closed after the
		// measurement job, and it downloads only what the measurement actually produced.
		const check = job('check');
		expect(check).toContain('needs: measure');
		expect(check).toContain("if: always() && needs.measure.result != 'skipped'");
		expect(check).toContain("if: needs.measure.result == 'success'");
	});
});

describe('coverage-gate.yml: the measurement is pinned and comparable', () => {
	it('measures both sides with the same literal vitest command', () => {
		const baseline = step(MEASURE_BASELINE);
		const mergeState = step(MEASURE_MERGE_STATE);
		for (const [name, body] of [[MEASURE_BASELINE, baseline], [MEASURE_MERGE_STATE, mergeState]] as const) {
			expect(body, `${name} must run npm ci like ci.yml, without lifecycle scripts`).toContain('npm ci --prefer-offline --no-audit --no-fund --ignore-scripts');
			expect(body, `${name} must measure with the pinned coverage command`).toContain('node_modules/.bin/vitest run --config vitest.config.ts --coverage');
		}
		expect(workflow.match(/node_modules\/\.bin\/vitest run --config vitest\.config\.ts --coverage/g)).toHaveLength(2);
	});

	it('verifies identical tooling and records the provenance', () => {
		const verify = step(VERIFY_TOOLING);
		expect(verify).toContain('diff -rq "${BASE_ROOT}/node_modules/${pkg}" "${CURRENT_ROOT}/node_modules/${pkg}"');
		expect(verify).toContain('measuredBase');
		expect(verify).toContain('toolingBase');
	});

	it('measures the current main as baseline and blocks a main that moved afterwards (PLA-95 M2)', () => {
		expect(workflow).toContain('BASE_COMMIT=$(git rev-parse origin/main)');
		expect(workflow).toContain('CURRENT_MAIN=$(git rev-parse origin/main)');
		expect(step(EVALUATE)).toContain('--current-main "${CURRENT_MAIN:-}"');
	});
});

describe('coverage-gate.yml: unprivileged measurement is separated from the verdict', () => {
	it('fetches the comment data after the measurement, so no measurement step can lay data in between', () => {
		expect(workflow.indexOf(MEASURE_MERGE_STATE)).toBeLessThan(workflow.indexOf(READ_COMMENTS));
		expect(workflow.indexOf(READ_COMMENTS)).toBeLessThan(workflow.indexOf(EVALUATE));
		expect(workflow.indexOf(EVALUATE)).toBeLessThan(workflow.indexOf(PUBLISH));
	});

	it('reads the comments with pagination and removes any stale verdict first', () => {
		const read = step(READ_COMMENTS);
		expect(read).toContain('per_page=50&page=${PAGE}');
		expect(read).toContain('PAGE=$((PAGE + 1))');
		const evaluate = step(EVALUATE);
		expect(evaluate).toContain('rm -f "${RUNNER_TEMP:-/tmp}/gate-comment.md"');
		const rebuild = step(REBUILD);
		expect(rebuild).toContain('git -C "${CURRENT_ROOT}" merge-base --is-ancestor "${HEAD_SHA}" HEAD');
		expect(rebuild).toContain('git -C "${CURRENT_ROOT}" merge-base --is-ancestor "${TREE_BASE}" HEAD');
		expect(evaluate).toContain('--base-commit');
		expect(evaluate).toContain('--current-commit');
		expect(evaluate, 'the evaluation must pass the comment data as a file, not as shell text').toContain('--comments "${RUNNER_TEMP:-/tmp}/pr-comments.json"');
	});

	it('stops reading comments after a thousand and keeps the block', () => {
		// The author check needs every comment: when the list cannot be read completely, the run must fail
		// closed instead of deciding over a truncated comment list or looping forever.
		const read = step(READ_COMMENTS);
		expect(read).toContain('[ "${PAGE}" -gt 20 ]');
		expect(read).toContain('(fail-closed)');
		expect(read).toContain('exit 1');
	});

	it('publishes only after the evaluation ran, and only the own comment of the workflow user', () => {
		const publish = step(PUBLISH);
		expect(publish).toContain("if: always() && steps.evaluate.outcome != 'skipped'");
		expect(publish).toContain('<!-- coverage-gate -->');
		expect(publish, 'the body reaches the API only as a JSON file').toContain('JSON.stringify({ body })');
		expect(publish).toContain('--data-binary @');
		expect(publish).toContain('${API}/issues/${PR}/comments');
		expect(publish).toContain('${API}/issues/comments/${EXISTING}');
		expect(publish, 'the verdict comment of another author is never overwritten (PLA-95 M3)').toContain('"${API}/user"');
		expect(publish).toContain('entry.user.login === login');
	});
});

describe('coverage-gate.yml: no way to force a green run', () => {
	it('contains no continue-on-error, no || true and no secret', () => {
		expect(workflow).not.toContain('continue-on-error');
		expect(workflow).not.toContain('|| true');
		expect(workflow).not.toContain('secrets.');
	});

	it('builds the expected merge state with a real merge that fails on conflicts', () => {
		const prepare = step(PREPARE);
		expect(prepare).toContain('git worktree add --detach');
		expect(prepare).toContain('merge --no-edit "${HEAD_SHA}"');
		expect(prepare, 'a merge conflict must fail the gate, not be swallowed').not.toMatch(/merge.*\|\|/);
	});
});
