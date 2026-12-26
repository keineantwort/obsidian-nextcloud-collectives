import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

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

it('mirrors a later merge before the version CI finishes and builds from the version commit', () => {
	const ci = readFileSync(new URL('../../.forgejo/workflows/ci.yml', import.meta.url), 'utf8');
	expect(ci).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");

	commit('Initial');
	git('push', '-q', 'origin', 'main');
	writeFileSync(join(work, 'build-input.txt'), 'version');
	const version = commit('Release 1.2.3');
	git('switch', '-qc', 'pr');
	writeFileSync(join(work, 'build-input.txt'), 'follow-up');
	commit('Follow-up change');
	git('switch', '-q', 'main');
	git('merge', '-q', '--no-ff', 'pr', '-m', 'Merge follow-up');
	const merge = git('rev-parse', 'HEAD');

	for (const sha of [merge, version]) {
		const result = run(workflowRun('ci', 'Push main to GitHub'), { REPO: 'fixture/mirror', GITHUB_SHA: sha });
		expect(result.status, result.stderr).toBe(0);
		expect(remoteMain()).toBe(merge);
	}

	const release = readFileSync(new URL('../../.forgejo/workflows/release.yml', import.meta.url), 'utf8');
	const steps = release.split(/^ {6}- /m);
	const checkout = steps.findIndex((step) => step.startsWith('name: Check out the version commit\n'));
	expect(checkout).toBeGreaterThan(steps.findIndex((step) => step.startsWith('name: Wait for the checks of the version commit\n')));
	for (const marker of ['uses: actions/cache@v4', 'name: Install dependencies', 'name: Prepare the release description', 'name: Build, lint and test']) {
		expect(steps.findIndex((step) => step.startsWith(marker + '\n')), marker).toBeGreaterThan(checkout);
	}
	const command = steps[checkout].match(/^ {8}run: (.+)$/m)?.[1];
	expect(command).toBeDefined();
	const pinned = run(command!, { PUBLISH_COMMIT: version });
	expect(pinned.status, pinned.stderr).toBe(0);
	expect(git('rev-parse', 'HEAD')).toBe(version);
	expect(readFileSync(join(work, 'build-input.txt'), 'utf8')).toBe('version');
});

it('bundles later fix, minor and major merges into one new changelog section after the pending release', () => {
	const labelsScript = new URL('../../scripts/release-prs.mjs', import.meta.url).pathname;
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
	const mergeCommits: string[] = [];
	for (const [index, entry] of entries.entries()) {
		git('switch', '-qc', `pr-${index}`);
		merged.push(`- ${entry}`);
		writeFileSync(changelog, `# Changelog\n\n## Unreleased\n\n${merged.join('\n')}\n\n${shipped}`);
		commit(entry);
		git('switch', '-q', 'main');
		git('merge', '-q', '--no-ff', `pr-${index}`, '-m', `Merge PR ${index}`);
		mergeCommits.push(git('rev-parse', 'HEAD'));
	}

	const node = (...args: string[]) => execFileSync(process.execPath, args, { cwd: work, env, encoding: 'utf8' });
	const api = 'https://fixture.invalid/api';
	const pullRequests = ['release:fix', 'release:minor', 'release:major'].map((name, index) => ({
		number: index + 1,
		merged: true,
		merge_commit_sha: mergeCommits[index],
		labels: [{ name }],
	}));
	const preload = `
		globalThis.fetch = async (url) => {
			if (url !== ${JSON.stringify(api + '/pulls?state=all&limit=50')}) {
				throw new Error('Unexpected request: ' + url);
			}
			return Response.json(${JSON.stringify(pullRequests)});
		};
	`;
	const labels = execFileSync(process.execPath, [
		'--import', 'data:text/javascript,' + encodeURIComponent(preload), labelsScript, '1.2.3',
	], { cwd: work, env: { ...env, API: api }, encoding: 'utf8' });
	expect(JSON.parse(labels)).toEqual(['release:fix', 'release:minor', 'release:major']);
	const next: unknown = JSON.parse(node(decision, 'bump', '1.2.3', '1.2.3', labels));
	expect(next).toMatchObject({ action: 'bump', version: '2.0.0' });
	node(bump, '2.0.0');
	const nextVersion = commit('Release 2.0.0');

	expect(JSON.parse(node(notes, '2.0.0', nextVersion))).toMatchObject({ target_commitish: nextVersion, body: merged.join('\n') });
	expect(JSON.parse(node(notes, '1.2.3', version))).toMatchObject({ target_commitish: version, body: '- Previously shipped fix.' });
});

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
	const check = (base: string, head: string, runnerTemp = runner) =>
		run(workflowRun('pr-release-label', 'Check the release label and the changelog entry'), {
			BASE_SHA: base, HEAD_SHA: head, RUNNER_TEMP: runnerTemp,
		});
	const before = check(originalBase, oldHead);
	expect(before.status, before.stderr).toBe(0);
	expect(git('status', '--porcelain', '--untracked-files=all')).toBe('');
	expect(readdirSync(runner).sort()).toEqual(['check-pr-release.mjs', 'pr-labels.json']);

	const inside = join(work, 'runner');
	mkdirSync(inside);
	writeFileSync(join(inside, 'pr-labels.json'), '["release:fix"]');
	const misplaced = check(originalBase, oldHead, inside);
	expect(misplaced.status).toBe(1);
	expect(misplaced.stderr).toContain('Temporary directory is inside the checkout.');
	expect(readdirSync(inside).sort()).toEqual(['check-pr-release.mjs', 'pr-labels.json']);
	rmSync(inside, { recursive: true });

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
	expect(git('status', '--porcelain', '--untracked-files=all')).toBe('');
	expect(readdirSync(runner).sort()).toEqual(['check-pr-release.mjs', 'pr-labels.json']);
});
