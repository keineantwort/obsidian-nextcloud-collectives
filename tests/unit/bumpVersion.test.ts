import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a release script)
import { bumpVersion } from '../../scripts/bump-version.mjs';

type Files = {
	manifest: { version: string; minAppVersion: string };
	pkg: { version: string };
	lock: { version: string; packages: { '': { version: string } } };
	versions: Record<string, string>;
	changelog: string;
};
const bump = bumpVersion as (files: Files, version: string, now: number | Date) => Files;

const UNRELEASED = `# Changelog

Intro.

## Unreleased

### Added

- New search.

## 0.3.4 – 2026-10-31

- Older.
`;
const files = (): Files => ({
	manifest: { version: '0.3.4', minAppVersion: '1.11.4' },
	pkg: { version: '0.3.4' },
	lock: { version: '0.3.4', packages: { '': { version: '0.3.4' } } },
	versions: { '0.3.4': '1.11.4' },
	changelog: UNRELEASED,
});
const NIGHT = Date.UTC(2026, 11, 18, 23, 30);

describe('bumpVersion', () => {
	it('raises the version in manifest.json, package.json, both package-lock.json fields and versions.json', () => {
		const bumped = bump(files(), '0.4.0', NIGHT);
		expect(bumped.manifest.version).toBe('0.4.0');
		expect(bumped.manifest.minAppVersion).toBe('1.11.4');
		expect(bumped.pkg.version).toBe('0.4.0');
		expect(bumped.lock.version).toBe('0.4.0');
		expect(bumped.lock.packages[''].version).toBe('0.4.0');
		expect(bumped.versions['0.4.0']).toBe('1.11.4');
		expect(bumped.versions['0.3.4']).toBe('1.11.4');
	});

	it('renames Unreleased into the version and date and keeps the entries and the older sections', () => {
		const bumped = bump(files(), '0.4.0', NIGHT);
		expect(bumped.changelog).toContain('## 0.4.0 – 2026-12-18');
		expect(bumped.changelog).toContain('- New search.');
		expect(bumped.changelog).toContain('## 0.3.4 – 2026-10-31');
		expect(bumped.changelog).not.toContain('## Unreleased');
	});

	it('writes the release date in UTC, not in the local time zone', () => {
		const originalTz = process.env.TZ;
		process.env.TZ = 'Europe/Berlin';
		try {
			const bumped = bump(files(), '0.4.0', NIGHT);
			expect(bumped.changelog).toContain('## 0.4.0 – 2026-12-18');
		} finally {
			process.env.TZ = originalTz;
		}
	});

	it('refuses to bump a changelog without an Unreleased section', () => {
		const without = files();
		without.changelog = '# Changelog\n\n## 0.3.4 – 2026-10-31\n\n- Older.\n';
		expect(() => bump(without, '0.4.0', NIGHT)).toThrow(/Unreleased/);
	});
});
