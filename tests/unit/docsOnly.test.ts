import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, it } from 'vitest';

const cli = fileURLToPath(new URL('../../scripts/ci/docs-only.mjs', import.meta.url));
let fixture: string;
let repo: string;
let ancestor: string;

// Isolate the temporary Git histories from the enclosing checkout and CI Git configuration.
const gitEnv = {
	PATH: process.env.PATH,
	GIT_CONFIG_NOSYSTEM: '1',
	GIT_CONFIG_GLOBAL: '/dev/null',
	GIT_AUTHOR_NAME: 'Fixture',
	GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
	GIT_COMMITTER_NAME: 'Fixture',
	GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
};

function git(...args: string[]): string {
	return execFileSync('git', args, { cwd: repo, env: gitEnv, encoding: 'utf8' }).trim();
}

function write(path: string, content = 'fixture\n'): void {
	const file = join(repo, path);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, content);
}

function commit(message: string): string {
	git('add', '--all');
	git('commit', '--quiet', '--allow-empty', '-m', message);
	return git('rev-parse', 'HEAD');
}

function classify(mode: 'head' | 'merge', base: string, head: string): string {
	const event = join(fixture, 'event.json');
	writeFileSync(event, JSON.stringify({ pull_request: { base: { sha: base }, head: { sha: head } } }));
	return execFileSync(process.execPath, [cli, mode], {
		cwd: repo, encoding: 'utf8', env: { ...gitEnv, GITHUB_EVENT_PATH: event },
	});
}

function merge(base: string, head: string): void {
	git('checkout', '--quiet', '--detach', base);
	git('merge', '--quiet', '--no-ff', '--no-edit', head);
}

function expectClassification(base: string, head: string, result: 'docs' | 'full'): void {
	const headResult = classify('head', base, head);
	merge(base, head);
	assert.deepEqual({ head: headResult, merge: classify('merge', base, head) }, { head: result + '\n', merge: result + '\n' });
}

beforeEach(() => {
	fixture = mkdtempSync(join(tmpdir(), 'onc-docs-'));
	repo = join(fixture, 'repo');
	mkdirSync(repo);
	git('init', '--quiet');
	write('README.md');
	write('docs/guide.md');
	write('src/main.ts');
	ancestor = commit('Common ancestor');
});

afterEach(() => {
	rmSync(fixture, { recursive: true, force: true });
});

describe('documentation-only CLI', () => {
	for (const path of [
		'CHANGELOG.md', 'docs/nested/page.md', 'docs/a.png', 'docs/a.jpg', 'docs/a.jpeg',
		'docs/a.gif', 'docs/a.svg', 'docs/a.webp', 'docs/a.avif',
		'- release\tüber\nnotes.md', 'docs/nested/über [notes]\t.md', 'docs/line\nbreak.md',
	]) {
		it(`classifies a regular documentation file at ${JSON.stringify(path)} as docs`, () => {
			write(path);
			expectClassification(ancestor, commit('Add documentation'), 'docs');
		});
	}

	it('classifies deletion of a documentation file as docs', () => {
		git('rm', 'docs/guide.md');
		expectClassification(ancestor, commit('Delete guide'), 'docs');
	});

	it('classifies a rename within documentation as docs', () => {
		git('mv', 'docs/guide.md', 'docs/manual.md');
		expectClassification(ancestor, commit('Rename guide'), 'docs');
	});

	for (const [from, to] of [['docs/guide.md', 'src/guide.md'], ['src/main.ts', 'docs/main.md']] as const) {
		it(`requires a full run when moving ${from} to ${to}`, () => {
			git('mv', from, to);
			expectClassification(ancestor, commit('Move across documentation boundary'), 'full');
		});
	}

	it('classifies a docs PR against its common ancestor when the base advances with code', () => {
		write('README.md', 'New documentation');
		const head = commit('Update readme');
		git('checkout', '--quiet', '--detach', ancestor);
		write('src/main.ts', 'New base code');
		const base = commit('Advance base');

		git('checkout', '--quiet', '--detach', head);
		expectClassification(base, head, 'docs');
	});

	it('requires a full run for a mixed PR whose latest commit only changes docs', () => {
		write('src/main.ts', 'PR code');
		commit('Change code');
		write('README.md', 'New documentation');

		expectClassification(ancestor, commit('Update readme'), 'full');
	});

	for (const path of [
		'tests/acceptance/onc-95/vault/page.md', 'docs/settings.yml', 'docs/archive.pdf',
		'unknown/page.md', 'image.png',
	]) {
		it(`requires a full run for ${path}`, () => {
			write(path);
			expectClassification(ancestor, commit('Add file'), 'full');
		});
	}

	it('requires a full run for a new documentation symlink', () => {
		symlinkSync('../README.md', join(repo, 'docs/link.md'));
		expectClassification(ancestor, commit('Add symlink'), 'full');
	});

	it('requires a full run for a gitlink at a documentation path', () => {
		git('update-index', '--add', '--cacheinfo', '160000', ancestor, 'docs/project.md');
		git('commit', '--quiet', '-m', 'Add gitlink');
		expectClassification(ancestor, git('rev-parse', 'HEAD'), 'full');
	});

	it('requires a full run when a regular document becomes a symlink', () => {
		rmSync(join(repo, 'docs/guide.md'));
		symlinkSync('../README.md', join(repo, 'docs/guide.md'));
		expectClassification(ancestor, commit('Replace regular file with symlink'), 'full');
	});

	it('requires a full run for an empty comparison', () => {
		expectClassification(ancestor, commit('Empty commit'), 'full');
	});

	it('requires a full run with unrelated histories even when the merge adds only docs', () => {
		git('checkout', '--quiet', '--orphan', 'unrelated');
		git('rm', '-r', '--force', '--quiet', '.');
		write('OTHER.md');
		const head = commit('Unrelated root');

		assert.equal(classify('head', ancestor, head), 'full\n');
		git('checkout', '--quiet', '--detach', ancestor);
		git('merge', '--quiet', '--allow-unrelated-histories', '--no-ff', '--no-edit', head);
		assert.equal(classify('merge', ancestor, head), 'full\n');
	});

	it('requires a full run if an event commit is missing', () => {
		write('OTHER.md');
		const head = commit('Add documentation');
		expectClassification(ancestor, head, 'docs');
		assert.equal(classify('merge', '0'.repeat(40), head), 'full\n');
		git('checkout', '--quiet', '--detach', head);
		assert.equal(classify('head', '0'.repeat(40), head), 'full\n');
	});

	it('requires a full run in a shallow clone even when both event commits are present', () => {
		write('README.md', 'New documentation');
		const head = commit('Update readme');
		merge(ancestor, head);
		git('branch', 'fixture-merge');
		const fullRepo = pathToFileURL(repo).href;
		git('clone', '--quiet', '--depth=2', '--branch', 'fixture-merge', fullRepo, join(fixture, 'shallow'));
		repo = join(fixture, 'shallow');

		assert.equal(git('rev-parse', '--is-shallow-repository'), 'true');
		assert.equal(git('rev-parse', ancestor + '^{commit}'), ancestor);
		assert.equal(classify('merge', ancestor, head), 'full\n');
		git('checkout', '--quiet', '--detach', head);
		assert.equal(classify('head', ancestor, head), 'full\n');
	});

	it('requires a full run when the checkout does not match the requested mode', () => {
		write('OTHER.md');
		const head = commit('Add documentation');
		assert.equal(classify('merge', ancestor, head), 'full\n');

		merge(ancestor, head);
		assert.equal(classify('head', ancestor, head), 'full\n');
	});

	it('requires a full run when the merge parents appear in reverse order', () => {
		write('OTHER.md');
		const head = commit('Add documentation');
		git('checkout', '--quiet', '--detach', ancestor);
		write('BASE.md');
		const base = commit('Advance base');
		merge(head, base);

		assert.equal(classify('merge', base, head), 'full\n');
	});

	it('requires a full run when the merge adds code absent from the PR head', () => {
		write('OTHER.md');
		const head = commit('Add documentation');
		merge(ancestor, head);
		write('src/main.ts', 'Extra code in merge');
		git('add', 'src/main.ts');
		git('commit', '--quiet', '--amend', '--no-edit');

		assert.equal(classify('merge', ancestor, head), 'full\n');
	});
});
