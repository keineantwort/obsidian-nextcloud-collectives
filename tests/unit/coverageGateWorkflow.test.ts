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
		const prepare = step(PREPARE);
		expect(prepare).toContain('if [ ! -f scripts/ci/coverage-gate.mjs ]; then');
		expect(prepare, 'a missing gate script must fail the job, not just warn').toContain('exit 1');
		expect(step(EVALUATE), 'the evaluation must run the gate script of the base checkout').toContain('spawnSync(process.execPath, ["scripts/ci/coverage-gate.mjs"');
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
		expect(workflow.match(/printf 'header = "Authorization: token %s"\\n' "\$\{TOKEN\}" > "\$\{GATE_TEMP\}\/curl\.conf"/g), 'each API step writes the token only into its private curl config').toHaveLength(2);
		expect(workflow.match(/chmod 600 "\$\{GATE_TEMP\}\/curl\.conf"/g), 'each API step keeps its curl config private').toHaveLength(2);
		expect(workflow.match(/--config "\$\{GATE_TEMP\}\/curl\.conf"/g), 'every curl call must take the token from the private config file').toHaveLength(4);
		expect(workflow).not.toContain('-H "Authorization: token');
	});

	it('gives the API steps only the API coordinates and the token, never measurement values', () => {
		for (const name of [READ_COMMENTS, PUBLISH]) {
			const body = step(name);
			const env = body.slice(body.indexOf('env:') + 'env:'.length, body.indexOf('\n        run:'));
			const keys = env.split('\n').filter((line) => line.trim() !== '').map((line) => line.trim().split(':')[0] ?? '');
			expect(keys, `${name} must receive only API, PR and TOKEN, no measurement value`).toEqual(['API', 'PR', 'TOKEN']);
		}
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
		const evaluate = step(EVALUATE);
		// The measured commits must match the HEADs of the rebuilt trees: a main that moved after the
		// measurement removes the trust basis and the gate blocks.
		expect(evaluate).toContain('CURRENT_MAIN=$(git -C "${BASE_ROOT}" rev-parse --verify HEAD)');
		expect(evaluate).toContain('CURRENT_COMMIT=$(git -C "${CURRENT_ROOT}" rev-parse --verify HEAD)');
		expect(evaluate).toContain('p.measuredBase !== currentMain || p.measuredCurrent !== currentCommit');
		expect(evaluate).toContain('"--current-main", currentMain');
	});

	it('rebuilds the measured trees from the current main and fails closed on unknown commits', () => {
		const rebuild = step(REBUILD);
		expect(rebuild).toContain("CURRENT_MAIN=$(git rev-parse --verify 'origin/main^{commit}')");
		expect(rebuild).toContain('git rev-parse --verify "${HEAD_SHA}^{commit}" >/dev/null');
		expect(rebuild).toContain('git rev-parse --verify "${BASE_SHA}^{commit}" >/dev/null');
		expect(rebuild).toContain('git -C "${CURRENT_ROOT}" merge-base --is-ancestor "${HEAD_SHA}" HEAD');
		expect(rebuild).toContain('git -C "${CURRENT_ROOT}" merge-base --is-ancestor "${CURRENT_MAIN}" HEAD');
	});

	it('blocks on forged measurement provenance before the gate script runs', () => {
		const evaluate = step(EVALUATE);
		expect(evaluate).toContain('if (data.length > 4096) throw new Error("provenance too large");');
		expect(evaluate).toContain('Object.keys(p).length !== keys.length');
		expect(evaluate).toContain('keys.some(k => !Object.hasOwn(p, k) || typeof p[k] !== "string")');
		expect(evaluate).toContain('const sha = /^[0-9a-f]{40}$/;');
		expect(evaluate).toContain('p.headSha !== head || p.eventBaseSha !== base');
		expect(evaluate).toContain('!tool.test(p.toolingBase) || !tool.test(p.toolingCurrent) || p.toolingBase !== p.toolingCurrent');
		expect(evaluate).toContain('"Invalid or missing measurement provenance; the gate blocks."');
		expect(evaluate).toContain('process.exit(1)');
	});

	it('builds the merge state identically in both jobs, with the merge date pinned to the baseline', () => {
		// The evaluation only accepts a merge state whose commit matches the measured one, so both jobs
		// must build it the same way: same merge, same pinned author and committer date.
		for (const [name, commit] of [[PREPARE, 'BASE_COMMIT'], [REBUILD, 'CURRENT_MAIN']] as const) {
			const body = step(name);
			expect(body).toContain(`MERGE_DATE=$(git show -s --format=%cI "\${${commit}}")`);
			expect(body).toContain('GIT_AUTHOR_DATE="${MERGE_DATE}" GIT_COMMITTER_DATE="${MERGE_DATE}"');
			expect(body).toContain('merge --no-edit "${HEAD_SHA}"');
		}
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
		expect(evaluate).toContain('rm -f "${GATE_TEMP}/gate-comment.md"');
		expect(evaluate).toContain('--base-commit');
		expect(evaluate).toContain('--current-commit');
		expect(evaluate, 'the evaluation must pass the comment data as a file, not as shell text').toContain('"--comments", `${temp}/pr-comments.json`');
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

describe('coverage-gate.yml: each job keeps its intermediate files in a private temporary directory', () => {
	it('creates an unpredictable private directory in its own first step of each job', () => {
		for (const name of ['measure', 'check']) {
			const body = job(name);
			expect(body, `${name} must set its temporary paths first`).toContain('- name: Set temporary paths');
			const setPaths = body.slice(body.indexOf('Set temporary paths'), body.indexOf('- uses: actions/checkout@v4'));
			expect(setPaths, `${name} must create its directory private before the checkout`).toContain('umask 077');
			expect(setPaths).toContain('GATE_DIR=$(mktemp -d "${RUNNER_TEMP:-/tmp}/coverage-gate.XXXXXX")');
		}
		expect(workflow.match(/RUNNER_TEMP/g), 'the shared runner temp directory is only the parent of the private one').toHaveLength(2);
		expect(workflow, 'no gate file is placed in the shared runner temp directory directly').not.toContain('runner.temp');
	});

	it('exports only the temporary path variables through GITHUB_ENV, never measurement values', () => {
		const writes = workflow.match(/.*>> "\$\{GITHUB_ENV\}".*/g) ?? [];
		expect(writes, 'only the three path variables per job may reach GITHUB_ENV').toHaveLength(6);
		for (const write of writes) {
			expect(write).toMatch(/echo "(BASE_ROOT=\$\{GATE_DIR\}\/base|CURRENT_ROOT=\$\{GATE_DIR\}\/pr|GATE_TEMP=\$\{GATE_DIR\})" >> "\$\{GITHUB_ENV\}"$/);
		}
	});

	it('routes the summaries, the provenance, the comments and the verdict through the private directory', () => {
		expect(step(MEASURE_BASELINE)).toContain('cp coverage/coverage-summary.json "${GATE_TEMP}/base-summary.json"');
		expect(step(MEASURE_MERGE_STATE)).toContain('cp coverage/coverage-summary.json "${GATE_TEMP}/current-summary.json"');
		expect(step(VERIFY_TOOLING)).toContain('"${GATE_TEMP}/provenance.json"');
		expect(step(READ_COMMENTS)).toContain('"${GATE_TEMP}/pr-comments.json"');
		expect(step(EVALUATE)).toContain('"${GATE_TEMP}/measurement/provenance.json"');
		expect(step(PUBLISH)).toContain('"${GATE_TEMP}/gate-comment.json"');
		expect(workflow.match(/\$\{\{ env\.GATE_TEMP \}\}/g), 'the artifacts travel through the private directory').toHaveLength(4);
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
