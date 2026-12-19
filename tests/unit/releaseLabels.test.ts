import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a release script)
import { checkPrRelease } from '../../scripts/check-pr-release.mjs';
// @ts-expect-error plain ES module without types (a release script)
import { decideBump } from '../../scripts/release-decision.mjs';

type Pr = { labels: string[]; baseChangelog: string; changelog: string };
const check = checkPrRelease as (pr: Pr) => string[];
type Facts = { version: string; lastTag: string | null; labels: string[]; versionCommit: boolean };
type Decision = { action: string; version?: string; reason: string };
const decide = decideBump as (facts: Facts) => Decision;

const baseChangelog = `# Changelog

## Unreleased

### Fixed

- Existing entry.

## 0.3.4 – 2026-10-31

- Older.
`;
const changelog = baseChangelog.replace('- Existing entry.', '- Existing entry.\n- A new user-visible change.');
const atTag = (labels: string[]): Facts => ({ version: '0.3.4', lastTag: '0.3.4', labels, versionCommit: false });

describe('release label names as data: checkPrRelease', () => {
	it('treats a name containing a comma as one unknown label, never as two release labels', () => {
		const problems = check({ labels: ['release:none,release:major'], baseChangelog, changelog });
		expect(problems).not.toEqual([]);
		expect(problems.join('\n')).toContain('release:none,release:major');
	});

	it('does not accept release:none through a combined name', () => {
		expect(check({ labels: ['release:none,foo'], baseChangelog, changelog })).not.toEqual([]);
	});

	it('accepts exactly one release label beside ordinary labels such as factory:do-not-merge', () => {
		expect(check({ labels: ['factory:do-not-merge', 'release:minor'], baseChangelog, changelog })).toEqual([]);
	});

	it('still fails without a release label when only ordinary labels are present', () => {
		const problems = check({ labels: ['factory:do-not-merge', 'enhancement'], baseChangelog, changelog });
		expect(problems).not.toEqual([]);
		expect(problems.join('\n')).toContain('release:none');
	});
});

describe('release label names as data: decideBump', () => {
	it('does not turn a name containing a comma into a major bump', () => {
		const result = decide(atTag(['release:none,release:major']));
		expect(result.action).toBe('none');
	});

	it('bumps by the exact release label beside ordinary labels', () => {
		expect(decide(atTag(['factory:do-not-merge', 'release:minor']))).toMatchObject({ action: 'bump', version: '0.4.0' });
	});

	it('discards unknown names next to an exact release label', () => {
		expect(decide(atTag(['release:major', 'release:patch']))).toMatchObject({ action: 'bump', version: '1.0.0' });
	});
});

const script = (name: string) => fileURLToPath(new URL(`../../scripts/${name}`, import.meta.url));
const basePath = fileURLToPath(new URL('../fixtures/release/base-changelog.md', import.meta.url));
const prPath = fileURLToPath(new URL('../fixtures/release/pr-changelog.md', import.meta.url));
const checkCli = (labelsJson: string) =>
	spawnSync(process.execPath, [script('check-pr-release.mjs'), labelsJson, basePath, prPath], { encoding: 'utf8' });
const bumpCli = (labelsJson: string) =>
	spawnSync(process.execPath, [script('release-decision.mjs'), 'bump', '0.3.4', '0.3.4', labelsJson], { encoding: 'utf8' });

describe('the label argument of the CLIs is a JSON array', () => {
	it('fails a combined name instead of splitting it (check-pr-release)', () => {
		const result = checkCli('["release:none,foo"]');
		expect(result.status).toBe(1);
		expect(result.stderr).toContain('release:none,foo');
	});

	it('accepts a JSON array with one release label and ordinary labels (check-pr-release)', () => {
		const result = checkCli('["release:minor","factory:do-not-merge"]');
		expect(result.status).toBe(0);
	});

	it('rejects the old comma-separated argument instead of splitting it (check-pr-release)', () => {
		const result = checkCli('release:minor');
		expect(result.status).toBe(1);
		expect(result.stderr).toContain('JSON');
	});

	it('ends without a bump for a combined name instead of splitting it (release-decision)', () => {
		const result = bumpCli('["release:none,release:major"]');
		const decision = JSON.parse(result.stdout.trim()) as Decision;
		expect(result.status).toBe(0);
		expect(decision.action).toBe('none');
	});

	it('bumps by a JSON array of one release label and ordinary labels (release-decision)', () => {
		const result = bumpCli('["release:minor","factory:do-not-merge"]');
		const decision = JSON.parse(result.stdout.trim()) as Decision;
		expect(result.status).toBe(0);
		expect(decision).toMatchObject({ action: 'bump', version: '0.4.0' });
	});

	it('rejects the old comma-separated argument instead of splitting it (release-decision)', () => {
		const result = bumpCli('release:minor');
		expect(result.status).toBe(1);
		expect(result.stderr).toContain('JSON');
	});
});