// Collects the labels of the pull requests that were merged into main since the last tag: all merged pull requests of
// `GET /repos/{owner}/{repo}/pulls?state=all` (the Forgejo instance has no usable `commits/{sha}/pulls` endpoint, so the
// pull requests are matched against the commit history by `merge_commit_sha`, with the PR number in Forgejo's merge
// subject as a fallback only when the SHA is missing). Contradictory or incomplete merge data stops the decision. A direct push without a pull request
// contributes no labels. Used by release.yml before the bump decision (ADR 0039).
// Usage: API=<repo api url> TOKEN=<token> node scripts/release-prs.mjs <last-tag> [<rev-range>]
// <rev-range> defaults to `<last-tag>..HEAD`; the version of <last-tag> must be x.y.z. Prints a JSON array of the label
// names – the exact input for the <labels-json> argument of check-pr-release.mjs and release-decision.mjs; pass the
// array through unchanged, never join the names with commas (a name may contain a comma).
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SEMVER = /^\d+\.\d+\.\d+$/;

/**
 * Returns the label names (one per name, verbatim) of the merged pull requests represented in `commits` (`{ sha,
 * subject }[]`, the history since the tag). Fetches every page of the pull requests API through `fetchImpl` (default
 * `fetch`).
 */
export async function mergedReleaseLabels({ api, token, fetchImpl = fetch, commits }) {
	const headers = token === undefined || token === '' ? {} : { Authorization: `token ${token}` };
	const fetched = [];
	const seen = new Set();
	const pulls = new URL(`${api}/pulls`);
	for (let url = `${api}/pulls?state=all&limit=50`; url !== null; ) {
		const page = new URL(url);
		if (page.origin !== pulls.origin || page.pathname !== pulls.pathname || page.searchParams.get('state') !== 'all'
			|| page.searchParams.get('limit') !== '50' || seen.has(page.href)) {
			throw new Error('Invalid or repeated pull request pagination URL.');
		}
		seen.add(page.href);
		const response = await fetchImpl(url, { headers });
		if (!response.ok) {
			throw new Error(`${url} failed with HTTP ${response.status}`);
		}
		fetched.push(...(await response.json()));
		const link = response.headers.get('Link');
		const next = link === null ? undefined : link.split(',').map((part) => part.trim()).find((part) => part.endsWith('rel="next"'));
		url = next === undefined ? null : next.slice(next.indexOf('<') + 1, next.indexOf('>'));
	}
	const reached = new Set(commits.map((commit) => commit.sha));
	const byNumber = new Map(fetched.filter((pr) => pr.merged).map((pr) => [pr.number, pr]));
	const subjects = new Map();
	for (const commit of commits) {
		const match = /^Merge pull request '.+' \(#(\d+)\) from .+ into main$/.exec(commit.subject);
		if (match === null) continue;
		const number = Number(match[1]);
		const pr = byNumber.get(number);
		if (pr === undefined || (pr.merge_commit_sha && pr.merge_commit_sha !== commit.sha)) {
			throw new Error(`Merge data for pull request #${number} is missing or contradicts commit ${commit.sha}.`);
		}
		if (subjects.has(number)) throw new Error(`Multiple merge commits refer to pull request #${number}.`);
		subjects.set(number, commit.sha);
	}
	const labels = [];
	for (const pr of fetched.filter((pr) => pr.merged)) {
		const inHistory = pr.merge_commit_sha !== null && reached.has(pr.merge_commit_sha);
		const bySubject = subjects.has(pr.number);
		if (inHistory || bySubject) {
			if (!Array.isArray(pr.labels) || pr.labels.some((label) => typeof label?.name !== 'string')) {
				throw new Error(`Missing or invalid labels for pull request #${pr.number}.`);
			}
			const releaseLabels = pr.labels.filter((label) => ['release:major', 'release:minor', 'release:fix', 'release:none'].includes(label.name));
			if (releaseLabels.length !== 1) throw new Error(`Pull request #${pr.number} must have exactly one release label.`);
			for (const label of pr.labels) labels.push(label.name);
		}
	}
	return labels;
}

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

async function main() {
	const [lastTag, range] = process.argv.slice(2);
	const { API, TOKEN } = process.env;
	if (lastTag === undefined || !SEMVER.test(lastTag) || !API) {
		console.error('Usage: API=<repo api url> TOKEN=<token> node scripts/release-prs.mjs <last-tag> [<rev-range>]');
		process.exit(1);
	}
	try {
		const labels = await mergedReleaseLabels({ api: API, token: TOKEN, commits: gitCommits(range ?? `${lastTag}..HEAD`) });
		console.log(JSON.stringify(labels));
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	}
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await main();
}
