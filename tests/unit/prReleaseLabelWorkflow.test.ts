import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(new URL('../../.forgejo/workflows/pr-release-label.yml', import.meta.url), 'utf8');
const trigger = workflow.slice(workflow.indexOf('pull_request:'), workflow.indexOf('jobs:'));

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
