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
