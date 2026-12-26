import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

function workflowRun(file: string, name: string): string {
	const workflow = readFileSync(new URL(`../../.forgejo/workflows/${file}.yml`, import.meta.url), 'utf8');
	const step = workflow.split(/^ {6}- /m).find((block) => block.startsWith(`name: ${name}\n`));
	const body = step?.match(/^ {8}run: \|\n((?:^ {10}.*\n|^\n)*)/m)?.[1];
	if (!body) throw new Error(`Missing shell step: ${file} / ${name}`);
	return body.replace(/^ {10}/gm, '');
}

let dir: string;
let work: string;
let remote: string;
const env = {
	PATH: process.env.PATH,
	GIT_CONFIG_NOSYSTEM: '1',
	GIT_CONFIG_GLOBAL: '/dev/null',
	GIT_ALLOW_PROTOCOL: 'file',
	GIT_AUTHOR_NAME: 'Test fixture',
	GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
	GIT_COMMITTER_NAME: 'Test fixture',
	GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
};
const git = (...args: string[]) => execFileSync('git', args, { cwd: work, env, encoding: 'utf8' }).trim();
const commit = (subject: string) => {
	git('add', '.');
	git('commit', '--allow-empty', '-qm', subject);
	return git('rev-parse', 'HEAD');
};
const run = (body: string, variables: Record<string, string>) =>
	spawnSync('bash', ['-eo', 'pipefail', '-c', body], { cwd: work, env: { ...env, ...variables }, encoding: 'utf8' });
const remoteMain = () => git('--git-dir', remote, 'rev-parse', 'refs/heads/main');

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'onc-release-git-'));
	work = join(dir, 'work');
	remote = join(dir, 'remote.git');
	mkdirSync(work);
	git('init', '-q', '-b', 'main');
	git('init', '-q', '--bare', remote);
	git('remote', 'add', 'origin', remote);
	git('config', `url.${remote}.insteadOf`, 'https://github.com/fixture/mirror.git');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('CI mirror with a version commit followed by a merge', () => {
	it.each(['version first', 'merge first'])('leaves main at the newer merge when %s finishes', (order) => {
		commit('Initial');
		git('push', '-q', 'origin', 'main');
		const version = commit('Release 1.2.3');
		git('switch', '-qc', 'pr');
		commit('Follow-up change');
		git('switch', '-q', 'main');
		git('merge', '-q', '--no-ff', 'pr', '-m', 'Merge follow-up');
		const merge = git('rev-parse', 'HEAD');
		const mirror = (sha: string) => run(workflowRun('ci', 'Push main to GitHub'), { REPO: 'fixture/mirror', GITHUB_SHA: sha });
		const [first, second] = order === 'version first' ? [version, merge] : [merge, version];

		const initial = mirror(first);
		expect(initial.status, initial.stderr).toBe(0);
		expect(remoteMain()).toBe(first);
		const later = mirror(second);
		expect(later.status, later.stderr).toBe(0);
		expect(remoteMain()).toBe(merge);
	});

	it('accepts a rejected push when the competing push already mirrored a descendant', () => {
		commit('Initial');
		git('push', '-q', 'origin', 'main');
		const version = commit('Release 1.2.3');
		const descendant = commit('Later merge');
		writeFileSync(join(work, '.git/hooks/pre-push'), [
			'#!/bin/bash',
			'git -c core.hooksPath=/dev/null push -q origin HEAD:main',
			'',
		].join('\n'), { mode: 0o755 });

		const result = run(workflowRun('ci', 'Push main to GitHub'), { REPO: 'fixture/mirror', GITHUB_SHA: version });

		expect(result.status, result.stderr).toBe(0);
		expect(result.stderr).toMatch(/failed to push/);
		expect(remoteMain()).toBe(descendant);
	});

	it('rejects a divergent remote without changing its main ref', () => {
		const anchor = commit('Initial');
		const remoteTip = commit('Remote change');
		git('push', '-q', 'origin', 'main');
		git('switch', '-qc', 'other', anchor);
		writeFileSync(join(work, 'other'), 'local change');
		const localTip = commit('Local change');

		const result = run(workflowRun('ci', 'Push main to GitHub'), { REPO: 'fixture/mirror', GITHUB_SHA: localTip });

		expect(result.status).toBe(1);
		expect(result.stderr).toContain('diverged');
		expect(remoteMain()).toBe(remoteTip);
	});
});

describe('mandatory release label check across a base change', () => {
	it('rejects both an outdated green PR and a conflict-free update that files its entry under the released version', () => {
		mkdirSync(join(work, 'scripts'));
		writeFileSync(join(work, 'scripts/check-pr-release.mjs'), readFileSync(new URL('../../scripts/check-pr-release.mjs', import.meta.url)));
		const changelog = join(work, 'CHANGELOG.md');
		const unreleased = '# Changelog\n\n## Unreleased\n\n### Fixed\n\n- First fix.\n- Second fix.\n- Third fix.\n';
		writeFileSync(changelog, unreleased);
		const originalBase = commit('Unreleased changes');
		git('push', '-q', 'origin', 'main');
		git('switch', '-qc', 'pr');
		writeFileSync(changelog, unreleased + '- Follow-up fix.\n');
		const oldHead = commit('Follow-up fix');
		const runner = join(dir, 'runner');
		mkdirSync(runner);
		writeFileSync(join(runner, 'pr-labels.json'), '["release:fix"]');
		const check = (base: string, head: string) =>
			run(workflowRun('pr-release-label', 'Check the release label and the changelog entry'), {
				BASE_SHA: base, HEAD_SHA: head, RUNNER_TEMP: runner,
			});
		const before = check(originalBase, oldHead);
		expect(before.status, before.stderr).toBe(0);
		rmSync(join(work, 'base-CHANGELOG.md'));
		rmSync(join(work, 'merged-CHANGELOG.md'));

		git('switch', '-q', 'main');
		writeFileSync(changelog, unreleased.replace('## Unreleased', '## 1.2.3 – 2026-12-22'));
		const version = commit('Release 1.2.3');
		git('push', '-q', 'origin', 'main');
		const stale = check(originalBase, oldHead);
		expect(stale.status).toBe(1);
		expect(stale.stderr).toContain('base is outdated');
		git('switch', '-q', 'pr');
		git('merge', '-q', '--no-edit', 'main');
		expect(readFileSync(changelog, 'utf8')).toContain('## 1.2.3 – 2026-12-22\n\n### Fixed');
		expect(readFileSync(changelog, 'utf8')).not.toContain('## Unreleased');
		expect(readFileSync(changelog, 'utf8')).toContain('- Follow-up fix.');

		const updated = check(version, git('rev-parse', 'HEAD'));
		expect(updated.status).toBe(1);
		expect(updated.stderr).toMatch(/Unreleased/);
	});
});

describe('release safety hold', () => {
	it.each(['push', 'schedule', 'workflow_dispatch'])('exits with the safety reason on a fresh %s run', (event) => {
		const result = run(workflowRun('release', 'Stop while release safety is unverified'), { GITHUB_EVENT_NAME: event });

		expect(result.status).toBe(1);
		expect(result.stderr).toContain('check history and exclusion of concurrent job changes are not verified');
	});
});

describe('restart after a concurrent main push', () => {
	it('leaves the winning merge on main and refreshes the next run to that commit', () => {
		const original = commit('Original base');
		git('push', '-q', 'origin', 'main');
		const candidate = commit('Release 1.2.3');
		git('switch', '-qc', 'rival', original);
		commit('Follow-up PR');
		git('switch', '-qc', 'new-main', original);
		git('merge', '-q', '--no-ff', 'rival', '-m', 'Merge follow-up PR');
		const winner = git('rev-parse', 'HEAD');
		git('push', '-q', 'origin', 'HEAD:main');
		git('checkout', '-q', '--detach', candidate);

		const lost = run('git push origin HEAD:main', {});
		expect(lost.status).toBe(1);
		expect(remoteMain()).toBe(winner);
		expect(git('--git-dir', remote, 'tag', '--list')).toBe('');

		const output = join(dir, 'workflow-env');
		const resumed = run(workflowRun('release', 'Refresh main and tags'), { GITHUB_ENV: output });
		expect(resumed.status, resumed.stderr).toBe(0);
		expect(readFileSync(output, 'utf8')).toBe(`BASE_COMMIT=${winner}\n`);
		expect(git('rev-parse', 'HEAD')).toBe(winner);
	});
});

it('pins the pending release decision and notes to the version before a later merge', () => {
	const decision = new URL('../../scripts/release-decision.mjs', import.meta.url).pathname;
	const notes = new URL('../../scripts/release-notes.mjs', import.meta.url).pathname;
	const changelog = join(work, 'CHANGELOG.md');
	writeFileSync(changelog, '# Changelog\n\n## 1.2.2\n\n- Old fix.\n');
	commit('Release 1.2.2');
	git('tag', '1.2.2');
	writeFileSync(changelog, '# Changelog\n\n## 1.2.3\n\n- Shipped fix.\n\n## 1.2.2\n\n- Old fix.\n');
	const version = commit('Release 1.2.3');
	git('switch', '-qc', 'follow-up');
	writeFileSync(changelog, '# Changelog\n\n## Unreleased\n\n- Later feature.\n\n## 1.2.3\n\n- Shipped fix.\n\n## 1.2.2\n\n- Old fix.\n');
	commit('Later feature');
	git('switch', '-q', 'main');
	git('merge', '-q', '--no-ff', 'follow-up', '-m', 'Merge later feature');
	const node = (...args: string[]): unknown => JSON.parse(execFileSync(process.execPath, args, { cwd: work, env, encoding: 'utf8' }));

	expect(node(decision, 'bump', '1.2.3', '1.2.2', '["release:minor"]')).toMatchObject({
		action: 'publish', versionCommit: version,
	});
	git('checkout', '-q', '--detach', version);
	expect(node(notes, '1.2.3', version)).toMatchObject({ target_commitish: version, body: '- Shipped fix.' });
});

it('bundles later fix, minor and major merges into one new changelog section after the pending release', () => {
	const decision = new URL('../../scripts/release-decision.mjs', import.meta.url).pathname;
	const bump = new URL('../../scripts/bump-version.mjs', import.meta.url).pathname;
	const notes = new URL('../../scripts/release-notes.mjs', import.meta.url).pathname;
	const changelog = join(work, 'CHANGELOG.md');
	const shipped = '## 1.2.3\n\n- Previously shipped fix.\n';
	writeFileSync(changelog, `# Changelog\n\n${shipped}`);
	for (const file of ['manifest.json', 'package.json', 'package-lock.json']) {
		writeFileSync(join(work, file), JSON.stringify({ version: '1.2.3', minAppVersion: '1.11.4', packages: { '': { version: '1.2.3' } } }));
	}
	writeFileSync(join(work, 'versions.json'), '{"1.2.3":"1.11.4"}');
	const version = commit('Release 1.2.3');
	git('tag', '1.2.3', version);

	const entries = ['Fix a regression.', 'Add a feature.', 'Change a public interface.'];
	const merged: string[] = [];
	for (const [index, entry] of entries.entries()) {
		git('switch', '-qc', `pr-${index}`);
		merged.push(`- ${entry}`);
		writeFileSync(changelog, `# Changelog\n\n## Unreleased\n\n${merged.join('\n')}\n\n${shipped}`);
		commit(entry);
		git('switch', '-q', 'main');
		git('merge', '-q', '--no-ff', `pr-${index}`, '-m', `Merge PR ${index}`);
	}

	const node = (...args: string[]) => execFileSync(process.execPath, args, { cwd: work, env, encoding: 'utf8' });
	const next: unknown = JSON.parse(node(decision, 'bump', '1.2.3', '1.2.3', '["release:fix","release:minor","release:major"]'));
	expect(next).toMatchObject({ action: 'bump', version: '2.0.0' });
	node(bump, '2.0.0');
	const nextVersion = commit('Release 2.0.0');

	expect(JSON.parse(node(notes, '2.0.0', nextVersion))).toMatchObject({ target_commitish: nextVersion, body: merged.join('\n') });
	expect(JSON.parse(node(notes, '1.2.3', version))).toMatchObject({ target_commitish: version, body: '- Previously shipped fix.' });
});
