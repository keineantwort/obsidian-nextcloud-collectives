import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(new URL('../../.forgejo/workflows/pr-release-label.yml', import.meta.url), 'utf8');
const trigger = workflow.slice(workflow.indexOf('pull_request:'), workflow.indexOf('jobs:'));

/** The body of the step whose name contains `marker`, from its head line to the next step. */
const step = (marker: string): string => {
	const at = workflow.indexOf(marker);
	expect(at, `the step "${marker}" is missing from pr-release-label.yml`).toBeGreaterThanOrEqual(0);
	// The next head line of a step – or the comment block that introduces the following step (indent 6).
	const ends = [workflow.indexOf('\n      - ', at), workflow.indexOf('\n      # ', at)].filter((i) => i > at);
	return workflow.slice(at, ends.length === 0 ? workflow.length : Math.min(...ends));
};

const CHECK_STEP = 'Check the release label and the changelog entry';
const LABEL_STEP = 'Read the current labels of the pull request';

describe('pr-release-label.yml: the mandatory check on every pull request', () => {
	it('re-evaluates on every pull request update and label change, without a paths filter', () => {
		expect(workflow).toContain('pull_request:');
		for (const type of ['opened', 'synchronize', 'reopened', 'labeled', 'unlabeled']) {
			expect(trigger, `the pull_request trigger must include ${type}`).toContain(type);
		}
		expect(trigger).not.toContain('paths:');
	});

	it('runs the pull request release label check script', () => {
		expect(workflow).toContain('check-pr-release.mjs');
	});
});

describe('pr-release-label.yml: no code of the pull request runs with github.token (PLA-67 H1)', () => {
	it('only runs for pull requests from this repository and the factory fork, like preview.yml', () => {
		expect(workflow).toMatch(
			/if: >-\n\s+github\.event\.pull_request\.head\.repo\.full_name == github\.repository\n\s+\|\| github\.event\.pull_request\.head\.repo\.full_name == 'planet-express\/nextcloud-collectives'\n\s+runs-on:/,
		);
	});

	it('takes the checker from the base revision instead of a plain run out of the checkout', () => {
		expect(workflow, 'the checker must not run from the pull request checkout').not.toContain(
			'node scripts/check-pr-release.mjs',
		);
		const check = step(CHECK_STEP);
		expect(check).toContain('if git cat-file -e "${BASE_SHA}:scripts/check-pr-release.mjs" 2>/dev/null; then');
		expect(check).toContain('git show "${BASE_SHA}:scripts/check-pr-release.mjs"');
		expect(check).toContain('node "${RUNNER_TEMP:-/tmp}/check-pr-release.mjs"');
	});

	it('uses the copy in the checkout only in the bootstrap else branch of the guarded base extraction', () => {
		const check = step(CHECK_STEP);
		const guarded = check.match(/if git cat-file -e[\s\S]*?; then\n([\s\S]*?)^\s*else\n([\s\S]*?)^\s*fi/m);
		expect(guarded, 'the base extraction must be guarded with an explicit bootstrap else').not.toBeNull();
		const [, trusted, bootstrap] = guarded!;
		expect(trusted, 'the trusted path must take the checker from the base revision').toContain(
			'git show "${BASE_SHA}:scripts/check-pr-release.mjs"',
		);
		expect(trusted, 'the trusted path must not copy from the checkout').not.toContain('cp scripts/');
		expect(
			bootstrap.trim().startsWith('cp scripts/check-pr-release.mjs'),
			'the bootstrap fallback must be the copy from the checkout',
		).toBe(true);
	});

	it('keeps github.token in the API step only and never hands it to the step with the checker', () => {
		const labels = step(LABEL_STEP);
		expect(labels).toContain('${{ github.token }}');
		expect(labels, 'the step with the token must not run the checker').not.toContain('check-pr-release.mjs');
		const check = step(CHECK_STEP);
		expect(check).not.toMatch(/github\.token|TOKEN|secrets\./);
		expect(check, 'the checker needs the base sha only').toContain('BASE_SHA');
	});

	it('does not store a credential of the workflow token in the git configuration', () => {
		const checkout = step('- uses: actions/checkout@v4');
		expect(checkout).toContain('persist-credentials: false');
		expect(checkout).toContain('fetch-depth: 0');
	});
});

describe('pr-release-label.yml: the labels travel as a JSON array', () => {
	it('builds the array from the API response without joining or splitting names', () => {
		const labels = step(LABEL_STEP);
		expect(labels).toContain('JSON.stringify(JSON.parse(process.argv[1]).labels.map(');
		expect(workflow, 'label names must never be joined on commas').not.toContain('join(",")');
		expect(workflow, 'label names must never be split on commas').not.toContain('split(",")');
	});

	it('passes the array unchanged as one quoted argument to the checker', () => {
		const check = step(CHECK_STEP);
		expect(check).toContain('"$(cat "${RUNNER_TEMP:-/tmp}/pr-labels.json")"');
	});
});
