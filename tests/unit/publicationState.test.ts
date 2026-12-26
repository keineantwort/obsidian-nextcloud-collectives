import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
// @ts-expect-error plain ES module without types (a release script)
import { inspectTarget, verifyFiles } from '../../scripts/ci/check-publication.mjs';

const commit = 'a'.repeat(40);
const tag = { object: { type: 'commit', sha: commit } };
const release = { tag_name: '1.2.3', draft: false, prerelease: false, assets: ['main.js', 'manifest.json', 'styles.css'].map((name) => ({ name, size: 10 })) };
const inspectPublication = inspectTarget as (facts: Record<string, unknown>) => boolean;
const inspect = (overrides: Record<string, unknown> = {}): boolean => inspectPublication({ name: 'test', tag, release, version: '1.2.3', commit, ...overrides });

describe('publication inspection', () => {
	it('accepts a complete publication at the exact commit', () => expect(inspect()).toBe(true));
	it('recognizes a wholly absent publication', () => expect(inspect({ tag: null, release: null })).toBe(false));
	it('rejects partial, wrong-target and ambiguous publications', () => {
		expect(() => inspect({ release: null })).toThrow();
		expect(() => inspect({ tag: { object: { type: 'commit', sha: 'b'.repeat(40) } } })).toThrow();
		expect(() => inspect({ commit: '' })).toThrow();
		expect(() => inspect({ release: { ...release, assets: release.assets.slice(1) } })).toThrow();
		expect(() => inspect({ release: { ...release, assets: [...release.assets, release.assets[0]] } })).toThrow();
		expect(() => inspect({ release: { ...release, draft: true } })).toThrow();
		expect(() => inspect({ expected: { name: '1.2.3', body: 'notes', sizes: { 'main.js': 10, 'manifest.json': 10, 'styles.css': 10 } } })).toThrow();
	});
});


describe('published asset contents', () => {
	afterEach(() => vi.unstubAllGlobals());
	it('rejects altered bytes even when their length matches', async () => {
		const download = verifyFiles as (release: unknown, base: string, token: string, github: boolean, expected: unknown) => Promise<void>;
		const assets = release.assets.map((asset) => ({ ...asset, browser_download_url: `https://forgejo.home.msc.wtf/attachments/${asset.name}` }));
		const expected = { sizes: Object.fromEntries(assets.map((asset) => [asset.name, 3])), hashes: Object.fromEntries(assets.map((asset) => [asset.name, createHash('sha256').update('abc').digest('hex')])) };
		vi.stubGlobal('fetch', vi.fn(async () => new Response('xyz', { status: 200 })));
		await expect(download({ assets }, '', 'test-token', false, expected)).rejects.toThrow('Asset content differs');
		vi.stubGlobal('fetch', vi.fn(async () => new Response('abc', { status: 200 })));
		await expect(download({ assets }, '', 'test-token', false, expected)).resolves.toBeUndefined();
	});
});

describe('publication inspection across both targets', () => {
	it.each(['Forgejo', 'GitHub'])('rejects a later merge as the tag target for %s', (name) => {
		const laterMerge = 'b'.repeat(40);
		expect(() => inspect({ name, tag: { object: { type: 'commit', sha: laterMerge } } }))
			.toThrow(`${name}: tag does not point directly to the version commit`);
	});

	it('rejects notes from a later merge even when the version name and asset sizes match', () => {
		const expected = { name: '1.2.3', body: 'Version fix', sizes: { 'main.js': 10, 'manifest.json': 10, 'styles.css': 10 } };
		expect(inspect({ release: { ...release, name: '1.2.3', body: 'Version fix' }, expected })).toBe(true);
		expect(() => inspect({ release: { ...release, name: '1.2.3', body: 'Version fix\nFollow-up fix' }, expected }))
			.toThrow('release description differs from the checked version');
	});
});


it('stops the publication CLI when the configured mirror is missing the complete Forgejo release', () => {
	const api = 'https://forgejo.home.msc.wtf/api/v1/repos/keineantwort.de/nextcloud-collectives';
	const stub = `globalThis.fetch = async (url) => {
		if (url === ${JSON.stringify(api + '/git/refs/tags/1.2.3')}) return Response.json(${JSON.stringify(tag)});
		if (url === ${JSON.stringify(api + '/releases/tags/1.2.3')}) return Response.json(${JSON.stringify(release)});
		if (['https://api.github.com/repos/fixture/mirror/git/ref/tags/1.2.3',
			'https://api.github.com/repos/fixture/mirror/releases/tags/1.2.3'].includes(url)) {
			return new Response(null, { status: 404 });
		}
		throw new Error('Unexpected request in publication fixture');
	};`;
	const script = new URL('../../scripts/ci/check-publication.mjs', import.meta.url).pathname;
	const result = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(stub)}`, script], {
		encoding: 'utf8',
		env: { API: api, VERSION: '1.2.3', PUBLISH_COMMIT: commit, FORGEJO_TOKEN: 'fixture', MIRROR_REPO: 'fixture/mirror', MIRROR_TOKEN: 'fixture' },
	});

	expect(result.status).toBe(1);
	expect(result.stdout).toBe('');
	expect(result.stderr).toContain('Publication differs between Forgejo and GitHub');
});
