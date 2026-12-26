import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

	it('creates main on a readable empty mirror', () => {
		const version = commit('Release 1.2.3');

		const result = run(workflowRun('ci', 'Push main to GitHub'), { REPO: 'fixture/mirror', GITHUB_SHA: version });

		expect(result.status, result.stderr).toBe(0);
		expect(result.stdout).toContain('GitHub main is absent');
		expect(remoteMain()).toBe(version);
	});

	it('stops on a mirror read error without attempting an initial push', () => {
		const original = commit('Initial');
		git('push', '-q', 'origin', 'main');
		const version = commit('Release 1.2.3');
		const readError = `git() {
			if [[ "$*" == *"ls-remote"* ]]; then return 128; fi
			command git "$@"
		}`;

		const result = run(readError + '\n' + workflowRun('ci', 'Push main to GitHub'), {
			REPO: 'fixture/mirror', GITHUB_SHA: version,
		});

		expect(result.status).toBe(1);
		expect(result.stderr).toContain('Cannot read GitHub main (status 128)');
		expect(result.stdout).not.toContain('attempting initial fast-forward push');
		expect(remoteMain()).toBe(original);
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

describe('version push and publisher lock after a concurrent main push', () => {
	const ref = 'refs/heads/onc-release-lock';
	const ownerOnRemote = () => git('--git-dir', remote, 'for-each-ref', '--format=%(objectname)', ref);
	let runner: string;
	let base: string;
	let variables: Record<string, string>;
	const acquire = () => run(workflowRun('release', 'Acquire publisher lock'), variables);
	const copyScript = (source: string, destination: string) =>
		copyFileSync(new URL(`../../scripts/${source}`, import.meta.url), destination);

	beforeEach(() => {
		runner = join(dir, 'runner');
		mkdirSync(runner);
		mkdirSync(join(work, 'scripts/ci'), { recursive: true });
		for (const script of ['bump-version.mjs', 'ci/release-lock.sh', 'ci/check-publication.mjs']) {
			copyScript(script, join(work, 'scripts', script));
		}
		writeFileSync(join(work, 'manifest.json'), '{"version":"1.2.2","minAppVersion":"1.11.4"}');
		writeFileSync(join(work, 'package.json'), JSON.stringify({
			version: '1.2.2',
			scripts: { 'release:check': `test -z "\${FORGEJO_TOKEN+x}" && test "$(node -p 'require("./manifest.json").version')" = 1.2.3` },
		}));
		writeFileSync(join(work, 'package-lock.json'), '{"version":"1.2.2","packages":{"":{"version":"1.2.2"}}}');
		writeFileSync(join(work, 'versions.json'), '{"1.2.2":"1.11.4"}');
		writeFileSync(join(work, 'CHANGELOG.md'), '# Changelog\n\n## Unreleased\n\n- Fix.\n');
		git('config', `url.${remote}.insteadOf`, 'https://forgejo.home.msc.wtf/keineantwort.de/nextcloud-collectives.git');
		base = commit('Original base');
		git('push', '-q', 'origin', 'main');
		variables = {
			BASE_COMMIT: base, VERSION: '1.2.3', RUNNER_TEMP: runner, FORGEJO_TOKEN: 'fixture',
			GITHUB_ENV: join(runner, 'env'), GITHUB_OUTPUT: join(runner, 'output'),
		};
		const result = acquire();
		expect(result.status, result.stderr).toBe(0);
		variables.LOCK_OWNER = ownerOnRemote();
		expect(readFileSync(join(runner, 'env'), 'utf8')).toBe(`LOCK_OWNER=${variables.LOCK_OWNER}\n`);
	});

	const advanceMain = () => {
		git('switch', '-qc', 'rival', base);
		commit('Follow-up PR');
		git('switch', '-qc', 'new-main', base);
		git('merge', '-q', '--no-ff', 'rival', '-m', 'Merge follow-up PR');
		const winner = git('rev-parse', 'HEAD');
		git('push', '-q', 'origin', 'HEAD:main');
		git('checkout', '-q', '--detach', base);
		return winner;
	};
	const bump = (prefix = '') => run(prefix + '\n' + workflowRun('release', 'Bump the version files and push the version commit'), variables);
	const output = () => readFileSync(join(runner, 'output'), 'utf8');

	it('releases its own lock after explicit rejection and starts the next run from the winning merge', () => {
		const winner = advanceMain();

		const result = bump();

		expect(result.status, result.stderr).toBe(0);
		expect(output()).toBe('retry=true\n');
		expect(readFileSync(join(runner, 'env'), 'utf8')).not.toContain('PUBLISH_COMMIT');
		expect(remoteMain()).toBe(winner);
		expect(ownerOnRemote()).toBe('');
		expect(git('--git-dir', remote, 'tag', '--list')).toBe('');

		const reacquired = acquire();
		expect(reacquired.status, reacquired.stderr).toBe(0);
		expect(ownerOnRemote()).toMatch(/^[a-f0-9]{40}$/);
		expect(ownerOnRemote()).not.toBe(variables.LOCK_OWNER);
		const resumed = run(workflowRun('release', 'Refresh main and tags'), variables);
		expect(resumed.status, resumed.stderr).toBe(0);
		expect(readFileSync(join(runner, 'env'), 'utf8')).toContain(`BASE_COMMIT=${winner}\n`);
		expect(git('rev-parse', 'HEAD')).toBe(winner);
	});

	it.each(['unclear response', 'no remote progress'])('retains the lock for %s', (scenario) => {
		const winner = scenario === 'unclear response' ? advanceMain() : base;
		const response = scenario === 'unclear response'
			? 'printf "transport interrupted\\n"'
			: 'printf "To fixture\\n!\\tHEAD:refs/heads/main\\t[rejected] (fetch first)\\nDone\\n"';

		const result = bump(`git() {
			if [[ "$*" == *"push --porcelain origin HEAD:main" ]]; then
				${response}
				return 1
			fi
			command git "$@"
		}`);

		expect(result.status).toBe(1);
		expect(result.stderr).toContain(scenario === 'unclear response' ? 'Push result is ambiguous' : 'Remote state is ambiguous');
		expect(ownerOnRemote()).toBe(variables.LOCK_OWNER);
		expect(remoteMain()).toBe(winner);
		expect(readFileSync(join(runner, 'env'), 'utf8')).not.toContain('PUBLISH_COMMIT');
	});

	it('retains the lock when Git cannot prove the rejected version is absent from the advancing main', () => {
		const winner = advanceMain();
		const unreadableAncestry = `git() {
			if [[ "$1 $2 $3" == "merge-base --is-ancestor HEAD" ]]; then
				echo "fatal: cannot read version commit ancestry" >&2
				return 128
			fi
			command git "$@"
		}`;

		const result = bump(unreadableAncestry);

		expect({ status: result.status, owner: ownerOnRemote(), main: remoteMain() }).toEqual({
			status: 1, owner: variables.LOCK_OWNER, main: winner,
		});
	});

	it('retains a newer owner even after an explicit rejection with confirmed progress', () => {
		const winner = advanceMain();
		const released = run(workflowRun('release', 'Release publisher lock'), variables);
		expect(released.status, released.stderr).toBe(0);
		const acquired = acquire();
		expect(acquired.status, acquired.stderr).toBe(0);
		const newer = ownerOnRemote();
		expect(newer).not.toBe(variables.LOCK_OWNER);

		const result = bump();

		expect(result.status).toBe(1);
		expect(result.stderr).toContain('Lock release failed or is ambiguous');
		expect(ownerOnRemote()).toBe(newer);
		expect(remoteMain()).toBe(winner);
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

it('rebuilds an existing version without writer tokens and verifies it with both tokens before restoring main', () => {
	const decision = workflowRun('release', 'Decide whether to release this version');
	const rebuild = decision.match(/^verify_existing\(\) \{[\s\S]*?^\}/m)?.[0];
	if (!rebuild) throw new Error('Missing publication verification function');
	const runner = join(dir, 'runner');
	mkdirSync(runner);
	mkdirSync(join(work, 'scripts'));
	writeFileSync(join(work, 'scripts/release-notes.mjs'), [
		'if (process.env.FORGEJO_TOKEN || process.env.MIRROR_TOKEN) process.exit(1);',
		'console.log(JSON.stringify({ version: process.argv[2], commit: process.argv[3] }));',
	].join('\n'));
	const version = commit('Release 1.2.3');
	const main = commit('Later merge');
	writeFileSync(join(runner, 'check-publication.mjs'), [
		'import { readFileSync } from "node:fs";',
		'const e = process.env;',
		'const notes = JSON.parse(readFileSync("release.json", "utf8"));',
		'if (!e.FORGEJO_TOKEN || !e.MIRROR_TOKEN || e.VERIFY_FILES !== "1" || notes.commit !== e.PUBLISH_COMMIT || notes.version !== e.VERSION) process.exit(1);',
		'console.log("Verified " + notes.commit);',
	].join('\n'));
	const fakeBuild = `npm() {
		test -z "\${FORGEJO_TOKEN+x}\${MIRROR_TOKEN+x}" || return 1
		test "$(git rev-parse HEAD)" = "$FIXTURE_VERSION" || return 1
		printf '%s\\n' "$1" >> "$RUNNER_TEMP/build-stages"
	}`;

	const result = run(fakeBuild + '\n' + rebuild + '\nverify_existing "$FIXTURE_VERSION" 1.2.3', {
		RUNNER_TEMP: runner, FIXTURE_VERSION: version, BASE_COMMIT: main, FORGEJO_TOKEN: 'fixture', MIRROR_TOKEN: 'fixture',
	});

	expect(result.status, result.stderr).toBe(0);
	expect(readFileSync(join(runner, 'build-stages'), 'utf8')).toBe('ci\nrun\n');
	expect(result.stdout).toContain(`Verified ${version}`);
	expect(git('rev-parse', 'HEAD')).toBe(main);
});
