// Raises the release files to a new version (ADR 0039): the version in manifest.json, package.json, both version fields
// of package-lock.json and the entry of versions.json (mapping to minAppVersion), and renames "## Unreleased" in
// CHANGELOG.md into "## <version> – <date>" with the date in UTC. Used by release.yml after the bump decision and the
// green checks of the merge commit.
// Usage: node scripts/bump-version.mjs <x.y.z>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SEMVER = /^\d+\.\d+\.\d+$/;

/**
 * Returns the given files with `version` in manifest.json, package.json, both package-lock.json fields and
 * versions.json, and with the "## Unreleased" heading of CHANGELOG.md renamed into "## <version> – <date>" (UTC, from
 * `now` as a `number` or `Date`). Throws when the changelog has no "## Unreleased" section. `minAppVersion` is kept and
 * the old entries of versions.json stay.
 */
export function bumpVersion(files, version, now) {
	const date = new Date(now).toISOString().slice(0, 10);
	const lines = files.changelog.split(/\r?\n/);
	const start = lines.findIndex((line) => line.startsWith('## Unreleased') && !/[\w.]/.test(line.charAt('## Unreleased'.length)));
	if (start === -1) throw new Error('CHANGELOG.md has no "## Unreleased" section to rename into the new version');
	lines[start] = `## ${version} – ${date}`;
	return {
		manifest: { ...files.manifest, version },
		pkg: { ...files.pkg, version },
		lock: { ...files.lock, version, packages: { ...files.lock.packages, '': { ...files.lock.packages[''], version } } },
		versions: { ...files.versions, [version]: files.manifest.minAppVersion },
		changelog: lines.join('\n'),
	};
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const version = process.argv[2];
	if (version === undefined || !SEMVER.test(version)) {
		console.error('Usage: node scripts/bump-version.mjs <x.y.z>');
		process.exit(1);
	}
	const files = {
		manifest: readJson('manifest.json'),
		pkg: readJson('package.json'),
		lock: readJson('package-lock.json'),
		versions: readJson('versions.json'),
		changelog: readFileSync('CHANGELOG.md', 'utf8'),
	};
	let bumped;
	try {
		bumped = bumpVersion(files, version, Date.now());
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	}
	writeFileSync('manifest.json', `${JSON.stringify(bumped.manifest, null, '\t')}\n`);
	writeFileSync('package.json', `${JSON.stringify(bumped.pkg, null, 2)}\n`);
	writeFileSync('package-lock.json', `${JSON.stringify(bumped.lock, null, 2)}\n`);
	const versions = Object.entries(bumped.versions).map(([release, minApp]) => `${JSON.stringify(release)}: ${JSON.stringify(minApp)}`);
	writeFileSync('versions.json', `{ ${versions.join(', ')} }\n`);
	writeFileSync('CHANGELOG.md', bumped.changelog);
	console.log(`Bumped the release files to ${version}.`);
}