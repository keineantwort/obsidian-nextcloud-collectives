// PR preview (ONC-69, ADR 0035): pure helpers of scripts/preview/preview.mjs; unit-tested in tests/unit/previewLib.test.ts.

export const COMMENT_MARKER = '<!-- onc-preview -->';
export const CI_CONTEXT = 'CI / build-and-test (pull_request)';
export const PLUGIN_FILES = ['main.js', 'manifest.json', 'styles.css'];

const CASE_FOLDER = /^tests\/acceptance\/(onc-[0-9]+)\//;
const PREVIEW_PROJECT = /^onc-preview-([1-9][0-9]{0,2})$/;
const HEADINGS = {
	deploying: '### PR preview: being deployed',
	ready: '### PR preview: ready',
	failed: '### PR preview: failed',
	removed: '### PR preview: removed (Vorschau entfernt)',
};

/**
 * Reads `KEY=value` lines of an env file (e.g. scripts/dev-nextcloud/.env.example) into an object. Blank lines and
 * lines starting with `#` are skipped; the value is everything after the first `=`, without surrounding whitespace.
 */
export function parseEnv(text) {
	const values = {};
	for (const line of text.split(/\r?\n/)) {
		const trimmed = line.trim();
		const eq = trimmed.indexOf('=');
		if (trimmed === '' || trimmed.startsWith('#') || eq < 1) continue;
		values[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
	}
	return values;
}

/**
 * Throws a RangeError unless `pr` is an integer from 1 to 999 (the range the port scheme supports).
 */
function assertPr(pr) {
	if (!Number.isInteger(pr) || pr < 1 || pr > 999) {
		throw new RangeError(`PR number must be an integer from 1 to 999, got ${pr}`);
	}
}

/**
 * Returns the host ports of the preview stack of a pull request: Obsidian, Nextcloud and the plugin file server.
 */
export function previewPorts(pr) {
	assertPr(pr);
	return { obsidian: 10000 + pr, nextcloud: 11000 + pr, files: 12000 + pr };
}

/**
 * Returns the Docker Compose project name of the preview stack of a pull request, e.g. `onc-preview-69`.
 */
export function projectName(pr) {
	assertPr(pr);
	return `onc-preview-${pr}`;
}

/**
 * Returns the pull request number of a preview project name, or null when the name is not a preview project name.
 */
export function prFromProjectName(name) {
	const match = PREVIEW_PROJECT.exec(name);
	return match ? Number(match[1]) : null;
}

/**
 * Returns the test case folders (`onc-<number>`) directly under tests/acceptance/ that contain a changed path,
 * unique and sorted by number.
 */
export function changedCases(paths) {
	const cases = new Set();
	for (const path of paths) {
		const match = CASE_FOLDER.exec(path);
		if (match) cases.add(match[1]);
	}
	return [...cases].sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
}

/**
 * Reduces the commit statuses to the state of one CI context: `success`, `failure` or `pending`. Only the first entry
 * with the context counts; a missing entry, or any status other than success, failure or error, is pending.
 */
export function ciState(statuses, context = CI_CONTEXT) {
	const entry = statuses.find((status) => status.context === context);
	if (!entry) return 'pending';
	if (entry.status === 'success') return 'success';
	if (entry.status === 'failure' || entry.status === 'error') return 'failure';
	return 'pending';
}

/**
 * Returns the preview PR numbers that have no open pull request any more, unique and ascending.
 */
export function orphanedPreviews(previewPrs, openPrs) {
	const open = new Set(openPrs);
	return [...new Set(previewPrs.filter((pr) => !open.has(pr)))].sort((a, b) => a - b);
}

/**
 * Returns the pull request comments that start with COMMENT_MARKER, in API order: the candidates for the preview
 * comment. A comment that only quotes the marker somewhere else is not a candidate.
 */
export function previewComments(comments) {
	return comments.filter((comment) => comment.body.startsWith(COMMENT_MARKER));
}

/**
 * Whether this run may comment on the pull request: PREVIEW_COMMENT is `false` for pull requests from a fork, whose
 * workflow token is read-only (ADR 0042).
 */
export function mayComment(env) {
	return env.PREVIEW_COMMENT !== 'false';
}

/**
 * Turns the text of the preview comment into the text for the job log and the job summary: without the marker.
 */
export function summaryText(body) {
	return body.replace(COMMENT_MARKER, '').trim() + '\n';
}

/**
 * Compares two page paths segment by segment, so that a parent sorts before its children and siblings sort by title.
 */
function comparePaths(a, b) {
	for (let i = 0; i < Math.min(a.length, b.length); i++) {
		const order = a[i].localeCompare(b[i]);
		if (order !== 0) return order;
	}
	return a.length - b.length;
}

/**
 * Turns the Markdown files of a test case's collective folder into wiki pages. Returns `{ path, file }` entries:
 * `path` lists the page titles from the landing page down, `file` is the Markdown file or null for a folder without a
 * page of its own. `Readme.md` at the top level is the landing page with an empty path.
 */
export function collectivePages(files) {
	const pages = new Map();
	const put = (path, file) => pages.set(path.join('/'), { path, file });
	for (const file of files.filter((f) => f.endsWith('.md'))) {
		const path = file === 'Readme.md' ? [] : file.slice(0, -3).split('/');
		put(path, file);
		for (let depth = 1; depth < path.length; depth++) {
			const parent = path.slice(0, depth);
			if (!pages.has(parent.join('/'))) put(parent, null);
		}
	}
	return [...pages.values()].sort((a, b) => comparePaths(a.path, b.path));
}

/**
 * Renders the English Markdown of the pull request comment for one preview status. The comment starts with
 * COMMENT_MARKER so that the comment can be found and updated again. The Nextcloud credentials are only shown when ready.
 */
export function renderComment(info) {
	const { status, pr, sha, runUrl, host, repoUrl, ncUser, ncPassword, ncAdminUser, ncAdminPassword, cases, error } = info;
	const ports = previewPorts(pr);
	const lines = [COMMENT_MARKER, HEADINGS[status], ''];

	if (status === 'deploying') {
		lines.push('The preview of this pull request is being deployed. The links appear here when it is ready.');
	} else if (status === 'ready') {
		lines.push(
			`- Obsidian in the browser: https://${host}:${ports.obsidian} (self-signed certificate: accept the warning once; no login). The vault there already has the plugin enabled and connected.`,
			`- Nextcloud: http://${host}:${ports.nextcloud}, user \`${ncUser}\`, password \`${ncPassword}\` (admin: \`${ncAdminUser}\`, password \`${ncAdminPassword}\`). Throwaway test credentials from \`scripts/dev-nextcloud/.env.example\`.`,
			`- Plugin files for a phone, to copy into \`<vault>/.obsidian/plugins/nextcloud-collectives/\`: ${PLUGIN_FILES.map((file) => `[${file}](http://${host}:${ports.files}/${file})`).join(' · ')}`,
			'',
			'**Test cases**',
			'',
		);
		if (cases.length === 0) {
			lines.push('No test case in this pull request.');
		} else {
			for (const name of cases) {
				const guide = (lang) => `[${lang.toUpperCase()}](${repoUrl}/src/commit/${sha}/tests/acceptance/${name}/guide.${lang}.md)`;
				lines.push(`- ${name}: ${guide('en')} · ${guide('de')}`);
			}
		}
	} else if (status === 'failed') {
		// The fence is longer than any run of backticks in the error text, so the text cannot close the block.
		const fence = '`'.repeat(Math.max(3, ...[...String(error).matchAll(/`+/g)].map((m) => m[0].length + 1)));
		lines.push('The deployment failed. Nothing was deployed.', '', fence, error, fence);
	} else if (status === 'removed') {
		lines.push('The pull request is closed or merged, so its preview environment was removed.');
	}

	const run = `[Workflow run](${runUrl})`;
	lines.push('', sha ? `Commit \`${sha}\` · ${run}` : run);
	return lines.join('\n');
}
