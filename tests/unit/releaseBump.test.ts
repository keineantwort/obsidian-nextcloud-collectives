import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a release script)
import { decideBump, findVersionCommit } from '../../scripts/release-decision.mjs';

type Facts = { version: string; lastTag: string | null; labels: string[]; versionCommit: boolean };
type Decision = { action: string; version?: string; reason: string };
const decide = decideBump as (facts: Facts) => Decision;
const find = findVersionCommit as (commits: { sha: string; subject: string }[], version: string) => string | null;

const atTag = (labels: string[]): Facts => ({ version: '0.3.4', lastTag: '0.3.4', labels, versionCommit: false });

describe('decideBump: the version anchor', () => {
	it('fails clearly when the repository has no x.y.z tag', () => {
		const result = decide({ version: '0.3.4', lastTag: null, labels: ['release:minor'], versionCommit: false });
		expect(result.action).toBe('fail');
		expect(result.reason).toMatch(/tag/i);
	});

	it('fails an invalid version before anything is mutated', () => {
		for (const version of ['0.4', '1.2;rm -rf /']) {
			const result = decide({ version, lastTag: '0.3.4', labels: ['release:minor'], versionCommit: false });
			expect(result.action, version).toBe('fail');
			expect(result.reason, version).toContain(version);
			expect(result.reason, version).toMatch(/x\.y\.z/);
		}
	});
});

describe('decideBump: the bump from PR labels', () => {
	it('bumps 0.3.4 by the single label: major to 1.0.0, minor to 0.4.0, fix to 0.3.5', () => {
		expect(decide(atTag(['release:major']))).toMatchObject({ action: 'bump', version: '1.0.0' });
		expect(decide(atTag(['release:minor']))).toMatchObject({ action: 'bump', version: '0.4.0' });
		expect(decide(atTag(['release:fix']))).toMatchObject({ action: 'bump', version: '0.3.5' });
	});

	it('follows semver above 0.x as well', () => {
		const above = (labels: string[]): Facts => ({ version: '1.2.3', lastTag: '1.2.3', labels, versionCommit: false });
		expect(decide(above(['release:major']))).toMatchObject({ action: 'bump', version: '2.0.0' });
		expect(decide(above(['release:minor']))).toMatchObject({ action: 'bump', version: '1.3.0' });
		expect(decide(above(['release:fix']))).toMatchObject({ action: 'bump', version: '1.2.4' });
	});

	it('lets the highest label of several merged pull requests win', () => {
		expect(decide(atTag(['release:fix', 'release:minor']))).toMatchObject({ action: 'bump', version: '0.4.0' });
		expect(decide(atTag(['release:minor', 'release:major']))).toMatchObject({ action: 'bump', version: '1.0.0' });
	});

	it('ends the run green without a bump when no merged pull request carries major, minor or fix', () => {
		for (const labels of [[], ['release:none'], ['enhancement'], ['release:patch']]) {
			const result = decide(atTag(labels));
			expect(result.action, labels.join(', ')).toBe('none');
			expect(result.reason, labels.join(', ')).toMatch(/label/i);
		}
	});
});

describe('decideBump: the hanging version commit', () => {
	const hanging = (labels: string[]): Facts => ({ version: '0.4.0', lastTag: '0.3.4', labels, versionCommit: true });

	it('publishes a pushed version commit without a second bump, on a retry and on the push trigger', () => {
		const result = decide(hanging(['release:minor']));
		expect(result.action).toBe('publish');
		expect(result.reason).toContain('0.4.0');
	});

	it('keeps a pull request merged during the retry out of the hanging version', () => {
		expect(decide(hanging(['release:minor', 'release:fix'])).action).toBe('publish');
	});

	it('fails when the manifest version differs from the tag but no Release commit is found', () => {
		const result = decide({ version: '0.4.0', lastTag: '0.3.4', labels: [], versionCommit: false });
		expect(result.action).toBe('fail');
		expect(result.reason).toContain('Release 0.4.0');
	});

	it('bumps a later merge in a following run, after the retry published the hanging version', () => {
		const result = decide({ version: '0.4.0', lastTag: '0.4.0', labels: ['release:fix'], versionCommit: false });
		expect(result).toMatchObject({ action: 'bump', version: '0.4.1' });
	});
});

describe('findVersionCommit', () => {
	const history = [
		{ sha: 'a1a1a1', subject: "Merge pull request 'Anchors' (#31) from pla-31 into main" },
		{ sha: 'b2b2b2', subject: 'Release 0.4.0' },
		{ sha: 'c3c3c3', subject: 'Update docs' },
	];

	it('finds the commit with the exact "Release <version>" message', () => {
		expect(find(history, '0.4.0')).toBe('b2b2b2');
	});

	it('returns null without such a commit, on a near miss, and when it is not unique', () => {
		expect(find(history, '0.5.0')).toBeNull();
		expect(find([{ sha: 'd4d4d4', subject: 'Release 0.40.0' }], '0.4.0')).toBeNull();
		expect(find([...history, { sha: 'e5e5e5', subject: 'Release 0.4.0' }], '0.4.0')).toBeNull();
	});
});
