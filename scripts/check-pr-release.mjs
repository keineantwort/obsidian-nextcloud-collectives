// Checks the mandatory release label and changelog entry of a pull request (ADR 0039): exactly one of
// release:major, release:minor, release:fix or release:none, and for the first three a new entry under "## Unreleased"
// in CHANGELOG.md. Runs as the required check on every pull request (.forgejo/workflows/pr-release-label.yml).
// Usage: node scripts/check-pr-release.mjs <labels> <base-changelog> [<changelog>]
// <labels> is a comma-separated list of the PR label names; <base-changelog> is CHANGELOG.md of the base branch and
// <changelog> the one of the pull request (default CHANGELOG.md). Exits 1 with the problems on stderr.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ALLOWED = ['release:major', 'release:minor', 'release:fix', 'release:none'];

/** The lines of the "## Unreleased" section (after its heading, up to the next "## "); empty without that section. */
function unreleasedLines(changelog) {
	const lines = changelog.split(/\r?\n/);
	const start = lines.findIndex((line) => line.startsWith('## Unreleased') && !/[\w.]/.test(line.charAt('## Unreleased'.length)));
	if (start === -1) return [];
	const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
	return lines.slice(start + 1, end === -1 ? undefined : end);
}

/** Whether the pull request adds a list entry under "## Unreleased" that the base changelog does not have. */
function hasNewUnreleasedEntry(baseChangelog, changelog) {
	const known = new Set(unreleasedLines(baseChangelog).map((line) => line.trim()).filter((line) => line !== ''));
	return unreleasedLines(changelog).some((line) => {
		const trimmed = line.trim();
		return /^[-*] /.test(trimmed) && !known.has(trimmed);
	});
}

/**
 * Returns a list of problems; empty = the label and changelog rules are met. `pr` = the label names of the pull
 * request and the CHANGELOG.md of the base branch and of the pull request. Labels besides the one release label (for
 * example "factory:do-not-merge") do not count; exactly one of the four release labels must be present.
 */
export function checkPrRelease({ labels, baseChangelog, changelog }) {
	const chosen = labels.filter((label) => ALLOWED.includes(label));
	if (chosen.length !== 1) {
		const found = labels.length > 0 ? labels.join(', ') : 'no labels';
		return [`expected exactly one of the labels ${ALLOWED.join(', ')}; found ${found}`];
	}
	if (chosen[0] === 'release:none') return [];
	if (!hasNewUnreleasedEntry(baseChangelog, changelog)) {
		return [`CHANGELOG.md needs a new entry under "## Unreleased" for the label ${chosen[0]} (docs/release.md)`];
	}
	return [];
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [labelsArgument, basePath, changelogPath = 'CHANGELOG.md'] = process.argv.slice(2);
	if (labelsArgument === undefined || basePath === undefined) {
		console.error('Usage: node scripts/check-pr-release.mjs <labels> <base-changelog> [<changelog>]');
		process.exit(1);
	}
	const labels = labelsArgument.split(',').filter((label) => label !== '');
	const problems = checkPrRelease({ labels, baseChangelog: readFileSync(basePath, 'utf8'), changelog: readFileSync(changelogPath, 'utf8') });
	if (problems.length > 0) {
		for (const problem of problems) console.error(problem);
		process.exit(1);
	}
	console.log('Release label and changelog of the pull request are fine.');
}