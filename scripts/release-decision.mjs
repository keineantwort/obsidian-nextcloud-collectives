// Decides what release.yml does with the version in manifest.json: release it, end the run successfully (the version is
// published completely and the run started with a push) or fail (published completely and started by hand, or published
// partly). decideRelease is the pure decision; the CLI only maps the facts that the workflow shell collected and prints
// the action to stdout and the reason to stderr (ADR 0037).
// Usage: node scripts/release-decision.mjs <event> <version> <tag> <forgejo-release> <github-release> <mirroring>
// The last four arguments are "1" or "0"; the GitHub release counts as published only while <mirroring> is "1".
// Exits 1 when the action is "fail".
import { pathToFileURL } from 'node:url';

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

const USAGE = 'Usage: node scripts/release-decision.mjs <event> <version> <tag> <forgejo-release> <github-release> <mirroring>';

function main() {
	const [event, version, ...flags] = process.argv.slice(2);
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