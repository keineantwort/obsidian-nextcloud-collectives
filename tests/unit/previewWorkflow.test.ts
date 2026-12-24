import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { it } from 'vitest';

const workflow = readFileSync(new URL('../../.forgejo/workflows/preview.yml', import.meta.url), 'utf8');
const removalStep = workflow.match(/^      - name: Remove preview for documentation-only changes\r?\n((?: {8}[^\n]*\n)*)/m)?.[1];
const removalScript = removalStep?.match(/^        run: \|\r?\n((?: {10}[^\n]*\n)+)/m)?.[1];
const removed = 'Documentation-only pull request: preview removed; deployment skipped.\n';
const skipped = 'Documentation-only pull request: preview removal and deployment skipped (PR number outside 1–999).\n';

function runRemoval(pr: number, teardownStatus = 0) {
	assert.ok(removalScript, 'Expected a shell block in the documentation-only removal step');
	const directory = mkdtempSync(join(tmpdir(), 'onc-preview-workflow-'));
	try {
		const summaryPath = join(directory, 'summary');
		const previewScript = join(directory, 'scripts', 'preview', 'preview.mjs');
		mkdirSync(dirname(previewScript), { recursive: true });
		writeFileSync(summaryPath, '');
		writeFileSync(previewScript, `
			if (process.argv.length !== 3 || process.argv[2] !== 'teardown') process.exit(99);
			console.log('Simulated teardown for PR ' + process.env.PR);
			process.exit(${teardownStatus});
		`);
		const result = spawnSync('bash', ['-c', removalScript], {
			cwd: directory,
			encoding: 'utf8',
			env: {
				PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
				PR: String(pr),
				GITHUB_STEP_SUMMARY: summaryPath,
			},
		});
		assert.ifError(result.error);
		return {
			status: result.status,
			log: result.stdout + result.stderr,
			summary: readFileSync(summaryPath, 'utf8'),
		};
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

for (const pr of [1, 999]) {
	it(`reports preview removal after successful teardown for PR ${pr}`, () => {
		const result = runRemoval(pr);

		assert.deepEqual(result, { status: 0, log: `Simulated teardown for PR ${pr}\n${removed}`, summary: removed });
	});
}

it('reports a skip without teardown for PR 1000', () => {
	const result = runRemoval(1000);

	assert.deepEqual(result, { status: 0, log: skipped, summary: skipped });
});

it('propagates teardown failure without reporting removal in the log or summary', () => {
	const result = runRemoval(1, 42);

	assert.deepEqual(result, { status: 42, log: 'Simulated teardown for PR 1\n', summary: '' });
});
