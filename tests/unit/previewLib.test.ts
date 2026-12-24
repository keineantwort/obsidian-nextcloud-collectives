import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a CI script)
import { CI_CONTEXT, COMMENT_MARKER, PLUGIN_FILES, changedCases, ciState, collectivePages, mayComment, orphanedPreviews, parseEnv, previewComments, prFromProjectName, previewPorts, projectName, renderComment, summaryText } from '../../scripts/preview/lib.mjs';

type Ports = { obsidian: number; nextcloud: number; files: number };
type Status = { context: string; status: string };
type Page = { path: string[]; file: string | null };
type Comment = { id: number; body: string };
type Info = { status: string; pr: number; sha: string; runUrl: string; host: string; repoUrl: string; ncUser: string; ncPassword: string; ncAdminUser: string; ncAdminPassword: string; cases: string[]; error?: string };

const ports = previewPorts as (pr: number) => Ports;
const nameOf = projectName as (pr: number) => string;
const prOf = prFromProjectName as (name: string) => number | null;
const casesOf = changedCases as (paths: string[]) => string[];
const stateOf = ciState as (statuses: Status[], context?: string) => string;
const orphans = orphanedPreviews as (previewPrs: number[], openPrs: number[]) => number[];
const candidates = previewComments as (comments: Comment[]) => Comment[];
const pagesOf = collectivePages as (files: string[]) => Page[];
const render = renderComment as (info: Info) => string;
const commentAllowed = mayComment as (env: Record<string, string | undefined>) => boolean;
const summaryOf = summaryText as (body: string) => string;
const envOf = parseEnv as (text: string) => Record<string, string>;
const ciContext = CI_CONTEXT as string;
const commentMarker = COMMENT_MARKER as string;
const pluginFiles = PLUGIN_FILES as string[];

const invalidPrNumbers = [0, 1000, -1, 1.5, Number.NaN, '12'] as unknown[];
const sha = 'a'.repeat(40);
const base: Info = {
	status: 'ready',
	pr: 69,
	sha,
	runUrl: 'https://forgejo.example/owner/repo/actions/runs/1',
	host: '192.168.6.138',
	repoUrl: 'https://forgejo.example/owner/repo',
	ncUser: 'test-user',
	ncPassword: 'test-password-123',
	ncAdminUser: 'test-admin',
	ncAdminPassword: 'admin-password-456',
	cases: ['onc-12'],
};

describe('preview constants', () => {
	it('lists the plugin files that are served from the preview host', () => {
		expect(pluginFiles).toEqual(['main.js', 'manifest.json', 'styles.css']);
	});

	it('uses the pull request CI context by default', () => {
		expect(ciContext).toBe('CI / build-and-test (pull_request)');
	});
});

describe('previewPorts', () => {
	it('derives the obsidian, nextcloud and files ports from the PR number', () => {
		expect(ports(69)).toEqual({ obsidian: 10069, nextcloud: 11069, files: 12069 });
	});

	it.each(invalidPrNumbers)('throws a RangeError for %s', (pr) => {
		expect(() => ports(pr as number)).toThrow(RangeError);
	});
});

describe('projectName', () => {
	it('returns onc-preview with the PR number', () => {
		expect(nameOf(69)).toBe('onc-preview-69');
	});

	it.each(invalidPrNumbers)('throws a RangeError for %s', (pr) => {
		expect(() => nameOf(pr as number)).toThrow(RangeError);
	});
});

describe('prFromProjectName', () => {
	it('returns the PR number for a preview project name', () => {
		expect(prOf('onc-preview-69')).toBe(69);
	});

	it.each(['onc-preview-0', 'onc-preview-1000', 'onc-preview-07', 'nc-test-35', 'onc-preview-69-x', ''])('returns null for %j', (name) => {
		expect(prOf(name)).toBeNull();
	});
});

describe('changedCases', () => {
	it('returns the case folder that contains a changed path', () => {
		expect(casesOf(['tests/acceptance/onc-12/guide.en.md'])).toEqual(['onc-12']);
	});

	it('ignores files directly in tests/acceptance', () => {
		expect(casesOf(['tests/acceptance/README.md'])).toEqual([]);
	});

	it('ignores folders whose name does not match onc-<number>', () => {
		expect(casesOf(['tests/acceptance/foo/x.md', 'tests/acceptance/ONC-12/x.md'])).toEqual([]);
	});

	it('ignores paths outside tests/acceptance', () => {
		expect(casesOf(['src/main.ts', 'docs/tests/acceptance/onc-1/x.md'])).toEqual([]);
	});

	it('sorts the cases numerically, so onc-9 comes before onc-12', () => {
		expect(casesOf(['tests/acceptance/onc-12/a.md', 'tests/acceptance/onc-9/a.md'])).toEqual(['onc-9', 'onc-12']);
	});

	it('lists a case only once when several of its files changed', () => {
		expect(casesOf(['tests/acceptance/onc-9/a.md', 'tests/acceptance/onc-9/b.md'])).toEqual(['onc-9']);
	});
});

describe('ciState', () => {
	it('is pending when no entry has the CI context', () => {
		expect(stateOf([{ context: 'Integration (Nextcloud versions) / Nextcloud 35 (pull_request)', status: 'failure' }])).toBe('pending');
	});

	it('is success when the CI context succeeded, even if another context failed', () => {
		const statuses = [
			{ context: 'Integration (Nextcloud versions) / Nextcloud 35 (pull_request)', status: 'failure' },
			{ context: ciContext, status: 'success' },
		];
		expect(stateOf(statuses)).toBe('success');
	});

	it('is failure when the CI context failed', () => {
		expect(stateOf([{ context: ciContext, status: 'failure' }])).toBe('failure');
	});

	it('is failure when the CI context has the status error', () => {
		expect(stateOf([{ context: ciContext, status: 'error' }])).toBe('failure');
	});

	it.each(['pending', 'running', 'queued', 'warning'])('is pending for status %s', (status) => {
		expect(stateOf([{ context: ciContext, status }])).toBe('pending');
	});

	it('looks only at the first entry with the context', () => {
		const statuses = [
			{ context: ciContext, status: 'pending' },
			{ context: ciContext, status: 'success' },
		];
		expect(stateOf(statuses)).toBe('pending');
	});

	it('uses a custom context when one is passed', () => {
		expect(stateOf([{ context: 'custom', status: 'failure' }], 'custom')).toBe('failure');
	});
});

describe('orphanedPreviews', () => {
	it('returns the preview PRs that are no longer open', () => {
		expect(orphans([69, 12, 3], [12])).toEqual([3, 69]);
	});

	it('returns each orphaned number only once', () => {
		expect(orphans([5, 5, 3], [])).toEqual([3, 5]);
	});

	it('sorts the numbers numerically, not as text', () => {
		expect(orphans([10, 2], [])).toEqual([2, 10]);
	});
});

describe('previewComments', () => {
	it('returns every comment that starts with the marker, in API order', () => {
		const comments = [
			{ id: 1, body: 'unrelated' },
			{ id: 2, body: `${commentMarker}\nold preview` },
			{ id: 3, body: `${commentMarker}\nnewer preview` },
		];
		expect(candidates(comments).map((c) => c.id)).toEqual([2, 3]);
	});

	it('returns no candidate when no comment starts with the marker', () => {
		expect(candidates([{ id: 1, body: 'unrelated' }])).toEqual([]);
	});

	it('finds a comment written by an earlier deployment by its literal marker', () => {
		const earlier = { id: 7, body: '<!-- onc-preview -->\n### PR preview: ready' };
		expect(candidates([earlier])).toEqual([earlier]);
	});

	it('ignores a comment that only quotes the marker further down', () => {
		expect(candidates([{ id: 1, body: `Why does the bot write ${commentMarker}?` }])).toEqual([]);
	});
});

describe('mayComment and summaryText (pull requests from the fork)', () => {
	it('comments unless PREVIEW_COMMENT is false', () => {
		expect(commentAllowed({})).toBe(true);
		expect(commentAllowed({ PREVIEW_COMMENT: 'true' })).toBe(true);
		expect(commentAllowed({ PREVIEW_COMMENT: 'false' })).toBe(false);
	});

	it('drops the comment marker and keeps the text', () => {
		expect(summaryOf(`${COMMENT_MARKER}\n### PR preview: ready\n\ntext`)).toBe('### PR preview: ready\n\ntext\n');
	});
});

describe('collectivePages', () => {
	it('returns landing page, own pages, nested pages without a parent file, sorted siblings and ignores non-md files', () => {
		const files = ['Zeta.md', 'image.png', 'Alpha/Beta.md', 'Readme.md', 'Alpha/Aardvark.md'];
		expect(pagesOf(files)).toEqual([
			{ path: [], file: 'Readme.md' },
			{ path: ['Alpha'], file: null },
			{ path: ['Alpha', 'Aardvark'], file: 'Alpha/Aardvark.md' },
			{ path: ['Alpha', 'Beta'], file: 'Alpha/Beta.md' },
			{ path: ['Zeta'], file: 'Zeta.md' },
		]);
	});

	it('lists a parent that has its own file only once', () => {
		expect(pagesOf(['A.md', 'A/B.md'])).toEqual([
			{ path: ['A'], file: 'A.md' },
			{ path: ['A', 'B'], file: 'A/B.md' },
		]);
	});
});

describe('renderComment', () => {
	it.each(['deploying', 'ready', 'failed', 'removed'])('starts with the marker for status %s', (status) => {
		const out = render({ ...base, status, error: 'boom' });
		expect(out.startsWith(commentMarker)).toBe(true);
	});

	it.each(['deploying', 'ready', 'failed', 'removed'])('contains the full sha for status %s', (status) => {
		const out = render({ ...base, status, error: 'boom' });
		expect(out).toContain(sha);
	});

	it.each(['deploying', 'ready', 'failed', 'removed'])('contains the run URL for status %s', (status) => {
		const out = render({ ...base, status, error: 'boom' });
		expect(out).toContain(base.runUrl);
	});

	it('shows the Obsidian URL on the obsidian port when ready', () => {
		expect(render(base)).toContain('https://192.168.6.138:10069');
	});

	it('shows the Nextcloud URL on the nextcloud port when ready', () => {
		expect(render(base)).toContain('http://192.168.6.138:11069');
	});

	it('shows the Nextcloud admin account and its password when ready', () => {
		const out = render(base);
		expect(out).toContain('`test-admin`');
		expect(out).toContain('`admin-password-456`');
	});

	it('shows the Nextcloud user when ready', () => {
		expect(render(base)).toContain('test-user');
	});

	it('shows the Nextcloud password when ready', () => {
		expect(render(base)).toContain('test-password-123');
	});

	it.each(pluginFiles)('links the plugin file %s on the files port when ready', (file) => {
		expect(render(base)).toContain(`http://192.168.6.138:12069/${file}`);
	});

	it.each(['en', 'de'])('links the guide.%s.md of each case when ready', (lang) => {
		expect(render(base)).toContain(`https://forgejo.example/owner/repo/src/commit/${sha}/tests/acceptance/onc-12/guide.${lang}.md`);
	});

	it('says that there is no test case when ready without cases', () => {
		expect(render({ ...base, cases: [] })).toContain('No test case');
	});

	it('contains the error text when failed', () => {
		expect(render({ ...base, status: 'failed', error: 'Build broke in step 3' })).toContain('Build broke in step 3');
	});

	it('never contains the Nextcloud password when failed', () => {
		expect(render({ ...base, status: 'failed', error: 'boom' })).not.toContain(base.ncPassword);
	});

	it('never contains the Nextcloud password while deploying', () => {
		expect(render({ ...base, status: 'deploying' })).not.toContain(base.ncPassword);
	});

	it.each([
		['teardown on an open or closed pull request', sha, `Commit \`${sha}\` · `],
		['cleanup of a closed pull request', '', ''],
	])('renders a neutral removal comment for %s', (_source, commitSha, commitLink) => {
		const out = render({ ...base, status: 'removed', sha: commitSha });

		expect(out).toBe([
			commentMarker,
			'### PR preview: removed (Vorschau entfernt)',
			'',
			'The preview environment was removed.',
			'',
			`${commitLink}[Workflow run](${base.runUrl})`,
		].join('\n'));
	});

	it('never contains the Nextcloud password when removed', () => {
		expect(render({ ...base, status: 'removed' })).not.toContain(base.ncPassword);
	});
});

describe('parseEnv', () => {
	it('reads KEY=value lines and skips comments and blank lines', () => {
		const text = '# Throwaway credentials\n\nNC_ADMIN_USER=admin\nNC_ADMIN_PASSWORD=local-admin-pw\r\n';
		expect(envOf(text)).toEqual({ NC_ADMIN_USER: 'admin', NC_ADMIN_PASSWORD: 'local-admin-pw' });
	});

	it('keeps an equals sign inside the value', () => {
		expect(envOf('NC_TEST_PASSWORD=a=b')).toEqual({ NC_TEST_PASSWORD: 'a=b' });
	});

	it('skips a line without a key', () => {
		expect(envOf('=value\nplain text')).toEqual({});
	});
});
