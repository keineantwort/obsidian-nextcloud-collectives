import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a release script)
import { checkPrRelease } from '../../scripts/check-pr-release.mjs';

type Pr = { labels: string[]; baseChangelog: string; changelog: string };
const check = checkPrRelease as (pr: Pr) => string[];

const BASE_WITH_UNRELEASED = `# Changelog

Intro.

## Unreleased

### Fixed

- Existing entry.

## 0.3.4 – 2026-10-31

- Older.
`;
const BASE_WITHOUT_UNRELEASED = `# Changelog

Intro.

## 0.3.4 – 2026-10-31

- Older.
`;
const withNewEntry = (changelog: string) => changelog.replace('- Existing entry.', '- Existing entry.\n- The settings search finds this plugin.');

describe('checkPrRelease: the release label', () => {
	it('accepts a pull request with exactly one allowed label and a new Unreleased entry', () => {
		expect(check({ labels: ['release:minor'], baseChangelog: BASE_WITH_UNRELEASED, changelog: withNewEntry(BASE_WITH_UNRELEASED) })).toEqual([]);
	});

	it('fails without a release label and names the allowed labels', () => {
		const problems = check({ labels: [], baseChangelog: BASE_WITH_UNRELEASED, changelog: BASE_WITH_UNRELEASED });
		expect(problems).not.toEqual([]);
		const joined = problems.join('\n');
		expect(joined).toContain('release:major');
		expect(joined).toContain('release:minor');
		expect(joined).toContain('release:fix');
		expect(joined).toContain('release:none');
	});

	it('fails with more than one release label', () => {
		const problems = check({ labels: ['release:minor', 'release:fix'], baseChangelog: BASE_WITH_UNRELEASED, changelog: withNewEntry(BASE_WITH_UNRELEASED) });
		expect(problems).not.toEqual([]);
		expect(problems.join('\n')).toContain('release:minor');
	});

	it('fails with an unknown label instead of an allowed one', () => {
		const problems = check({ labels: ['release:patch'], baseChangelog: BASE_WITH_UNRELEASED, changelog: withNewEntry(BASE_WITH_UNRELEASED) });
		expect(problems).not.toEqual([]);
		expect(problems.join('\n')).toContain('release:none');
	});
});

describe('checkPrRelease: the changelog entry', () => {
	it('requires a new entry under Unreleased for major, minor and fix', () => {
		for (const label of ['release:major', 'release:minor', 'release:fix']) {
			const problems = check({ labels: [label], baseChangelog: BASE_WITH_UNRELEASED, changelog: BASE_WITH_UNRELEASED });
			expect(problems, label).not.toEqual([]);
			expect(problems.join('\n')).toMatch(/Unreleased/);
		}
	});

	it('accepts an entry in a newly created Unreleased section that the base lacks', () => {
		const changelog = `${BASE_WITHOUT_UNRELEASED}## Unreleased\n\n### Added\n\n- New entry.\n\n`;
		expect(check({ labels: ['release:fix'], baseChangelog: BASE_WITHOUT_UNRELEASED, changelog })).toEqual([]);
	});

	it('does not accept an entry outside the Unreleased section', () => {
		const changelog = BASE_WITH_UNRELEASED.replace('- Older.', '- Older.\n- Entry in the wrong section.');
		const problems = check({ labels: ['release:minor'], baseChangelog: BASE_WITH_UNRELEASED, changelog });
		expect(problems).not.toEqual([]);
		expect(problems.join('\n')).toMatch(/Unreleased/);
	});

	it('needs no changelog entry for release:none', () => {
		expect(check({ labels: ['release:none'], baseChangelog: BASE_WITH_UNRELEASED, changelog: BASE_WITH_UNRELEASED })).toEqual([]);
	});
});
