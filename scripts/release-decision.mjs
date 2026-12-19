// Decides what release.yml does with the version in manifest.json. Three pure decisions (ADR 0037, ADR 0039):
// - decideRelease: publish the version, end the run successfully (published completely, run started with a push) or fail
//   (published completely and started by hand, or published partly).
// - decideBump: bump the version from the labels of the merged pull requests, publish an already pushed version commit
//   ("Release <version>") without a second bump, end without a bump (no major/minor/fix label) or fail.
// - findVersionCommit: the unique commit "Release <version>" that tag and releases point at.
// The CLI only maps the facts that the workflow shell collected and prints the action to the standard output.
// Usage: node scripts/release-decision.mjs <event> <version> <tag> <forgejo-release> <github-release> <mirroring>
//   the publication decision; the last four arguments are "1" or "0"; the GitHub release counts as published only while
//   <mirroring> is "1"; action on stdout, reason on stderr, exits 1 when the action is "fail"
// Usage: node scripts/release-decision.mjs bump <version> <last-tag> <labels-json>
//   the bump decision; <labels-json> is a JSON array of the label names of the merged pull requests since <last-tag>
//   (the output of scripts/release-prs.mjs, passed through unchanged – label names are data and are never split);
//   prints JSON { action, version?, versionCommit?, reason } and exits 1 when the action is "fail"
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SEMVER = /^\d+\.\d+\.\d+$/;

/**
 * Decides from the start `event` and the publication state of `version` what a release run does. `tag`, `forgejoRelease`
 * and `githubRelease` tell whether the tag, the Forgejo release and the GitHub release exist; `githubRelease` counts only
 * while `mirror` is on. Returns `{ action, reason }`: `release` (nothing of the version is published), `skip` (published
 * completely and started with a push), `fail` (published completely and started by hand, or published partly). `reason`
 * explains the decision and names what a partial state leaves to delete by hand.
 */
export function decideRelease({ event, version, tag, forgejoRelease, githubRelease, mirror }) {
	const parts = [
		['tag', tag],
		['Forgejo release', forgejoRelease],
		...(mirror ? [['GitHub release', githubRelease]] : []),
	];
	const existing = parts.filter(([, present]) => present).map(([name]) => name);
	const missing = parts.filter(([, present]) => !present).map(([name]) => name);
	if (existing.length === 0) {
		return { action: 'release', reason: `Version ${version} is not published yet; releasing it after the checks of the commit.` };
	}
	const listed = `existing: ${existing.join(', ')}; missing: ${missing.length > 0 ? missing.join(', ') : 'none'}`;
	if (missing.length === 0) {
		const published = parts.map(([name]) => name).join(', ');
		if (event === 'push') {
			return { action: 'skip', reason: `Version ${version} is published already (${published}). Runs started by a push end here successfully: changes without a new version in manifest.json are not shipped (docs/release.md).` };
		}
		return { action: 'fail', reason: `Version ${version} is published already (${published}). A run started by hand fails for a published version: raise the version in manifest.json (docs/release.md), or delete the old tag and release if it was a failed attempt.` };
	}
	return { action: 'fail', reason: `Version ${version} is published partially (${listed}). Delete the leftovers by hand before the next run (docs/release.md): a failed rollback leaves this state, and a partial publication is never released automatically.` };
}

/**
 * The bump from the labels of the merged pull requests since the last tag. `facts` = the version in manifest.json, the
 * last pure `x.y.z` tag of the history (`null` when there is none), the label names and whether a commit "Release
 * <version>" already carries an unpublished version. Returns `{ action, version?, reason }`: `bump` (raise the version to
 * the returned one and release it), `publish` (the pushed version commit is released unchanged, without a second bump),
 * `none` (end the run green: no merged pull request carries release:major, release:minor or release:fix) or `fail`.
 * Labels outside the three bump levels count as none; the highest level of several pull requests wins. A major bump
 * takes a `0.x` version to `1.0.0` (Semver for 0.x: minor to the next `0.x.0`), otherwise Semver as usual.
 */
export function decideBump({ version, lastTag, labels, versionCommit }) {
	if (typeof version !== 'string' || !SEMVER.test(version)) {
		return { action: 'fail', reason: `Version "${String(version)}" is not x.y.z; nothing is bumped before the version is valid.` };
	}
	if (lastTag === null || lastTag === undefined) {
		return { action: 'fail', reason: 'No x.y.z tag found in the history of main: the decision needs the last tag as its anchor (docs/release.md).' };
	}
	if (version !== lastTag) {
		if (versionCommit) {
			return { action: 'publish', version, reason: `Version ${version} is already on main as its version commit "Release ${version}"; publishing it without a second bump (docs/release.md).` };
		}
		return { action: 'fail', reason: `manifest.json is at version ${version}, the last tag is ${lastTag} and no commit "Release ${version}" was found: refusing to publish such a state (docs/release.md).` };
	}
	// Only names that exactly equal one of the three count; an unknown name (for example "release:none,release:major") is
	// discarded and cannot raise the level.
	const level = ['release:major', 'release:minor', 'release:fix'].find((name) => labels.includes(name));
	if (level === undefined) {
		return { action: 'none', reason: `No merged pull request carries a release:major, release:minor or release:fix label (labels: ${labels.length > 0 ? labels.join(', ') : 'none'}): the run ends without a version change (docs/release.md).` };
	}
	const [x, y, z] = version.split('.').map(Number);
	const next = level === 'release:major' ? (x === 0 ? '1.0.0' : `${x + 1}.0.0`) : level === 'release:minor' ? `${x}.${y + 1}.0` : `${x}.${y}.${z + 1}`;
	return { action: 'bump', version: next, reason: `Version ${version} is released with a ${level} bump to ${next} from the labels of the merged pull requests (docs/release.md).` };
}

/** The sha of the one commit whose subject is exactly "Release <version>"; null without exactly one such commit. */
export function findVersionCommit(commits, version) {
	const matches = commits.filter((commit) => commit.subject === `Release ${version}`);
	return matches.length === 1 ? matches[0].sha : null;
}

const USAGE = 'Usage: node scripts/release-decision.mjs <event> <version> <tag> <forgejo-release> <github-release> <mirroring>\n       node scripts/release-decision.mjs bump <version> <last-tag> <labels-json>\n<labels-json> is a JSON array of the label names, for example ["release:minor"].';

/** The `{ sha, subject }` pairs of a rev range (for example `0.3.4..HEAD`); throws on a git error. */
function gitCommits(range) {
	const log = spawnSync('git', ['log', '--format=%H%x09%s', range], { encoding: 'utf8' });
	if (log.status !== 0) {
		throw new Error(`git log ${range} failed: ${log.stderr.trim()}`);
	}
	return log.stdout.split(/\r?\n/).filter((line) => line !== '').map((line) => {
		const tab = line.indexOf('\t');
		return { sha: line.slice(0, tab), subject: line.slice(tab + 1) };
	});
}

function runBump(version, lastTag, labelsArgument) {
	if (version === undefined || lastTag === undefined || labelsArgument === undefined) {
		console.error(USAGE);
		process.exit(1);
	}
	let labels;
	try {
		labels = JSON.parse(labelsArgument);
	} catch {
		labels = undefined;
	}
	if (!Array.isArray(labels) || labels.some((name) => typeof name !== 'string')) {
		console.error(USAGE);
		process.exit(1);
	}
	const anchor = lastTag === '' ? null : lastTag;
	// The version commit only matters when the manifest version differs from the last tag (the hanging version); the
	// label decision of the version == lastTag case needs no git (also keeps the tests independent of a full clone).
	const versionCommit = anchor === null || version === anchor ? null : findVersionCommit(gitCommits(`${anchor}..HEAD`), version);
	const decision = decideBump({ version, lastTag: anchor, labels, versionCommit: versionCommit !== null });
	console.error(decision.reason);
	console.log(JSON.stringify(versionCommit === null ? decision : { ...decision, versionCommit }));
	if (decision.action === 'fail') process.exit(1);
}

function main() {
	const argv = process.argv.slice(2);
	if (argv[0] === 'bump') {
		try {
			runBump(argv[1], argv[2], argv[3]);
		} catch (error) {
			console.error(error instanceof Error ? error.message : String(error));
			process.exit(1);
		}
		return;
	}
	const [event, version, ...flags] = argv;
	if (flags.length !== 4 || flags.some((value) => value !== '0' && value !== '1')) {
		console.error(USAGE);
		process.exit(1);
	}
	const [tag, forgejoRelease, githubRelease, mirror] = flags.map((value) => value === '1');
	const decision = decideRelease({ event, version, tag, forgejoRelease, githubRelease, mirror });
	console.error(decision.reason);
	console.log(decision.action);
	if (decision.action === 'fail') process.exit(1);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
