// ONC-96: inspect both release targets without changing them. Ambiguous API data always stops the run.
import { pathToFileURL } from 'node:url';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

const REQUIRED = ['main.js', 'manifest.json', 'styles.css'];
const SHA = /^[0-9a-f]{40}$/;

export function inspectTarget({ name, tag, release, version, commit, expected }) {
	if (tag === null && release === null) return false;
	if (!SHA.test(commit ?? '')) throw new Error(`${name}: no verified version commit for existing objects`);
	if (tag === null || release === null) throw new Error(`${name}: partial publication; investigate tag and release`);
	if (tag.object?.type !== 'commit' || tag.object.sha !== commit) throw new Error(`${name}: tag does not point directly to the version commit`);
	if (release.tag_name !== version || release.draft !== false || release.prerelease !== false || !Array.isArray(release.assets)) {
		throw new Error(`${name}: release metadata is incomplete or inconsistent`);
	}
	if (expected && (release.name !== expected.name || release.body !== expected.body)) {
		throw new Error(`${name}: release description differs from the checked version`);
	}
	for (const filename of REQUIRED) {
		const matches = release.assets.filter((asset) => asset?.name === filename);
		if (matches.length !== 1 || !Number.isSafeInteger(matches[0].size) || matches[0].size <= 0 || (expected && matches[0].size !== expected.sizes[filename])) {
			throw new Error(`${name}: missing, empty or duplicate asset ${filename}`);
		}
	}
	return true;
}

async function get(url, token, github) {
	const response = await fetch(url, { headers: { Authorization: `${github ? 'Bearer' : 'token'} ${token}`, Accept: 'application/json' }, redirect: 'error' });
	if (response.status === 404) return null;
	if (!response.ok) throw new Error(`Publication API returned HTTP ${response.status}`);
	return response.json();
}

export async function verifyFiles(release, base, token, github, expected) {
	for (const filename of REQUIRED) {
		const asset = release.assets.find((entry) => entry.name === filename);
		let url;
		if (github) {
			if (!Number.isSafeInteger(asset.id) || asset.id <= 0) throw new Error('Invalid GitHub asset ID');
			url = `${base}/releases/assets/${asset.id}`;
		} else {
			url = asset.browser_download_url;
			const parsed = new URL(url);
			if (parsed.origin !== 'https://forgejo.home.msc.wtf' || parsed.username || parsed.password) throw new Error('Invalid Forgejo asset URL');
		}
		let response = await fetch(url, { headers: { Authorization: `${github ? 'Bearer' : 'token'} ${token}`, Accept: 'application/octet-stream' }, redirect: 'manual' });
		if (github && [301, 302, 303, 307, 308].includes(response.status)) {
			const location = response.headers.get('location');
			const redirected = new URL(location ?? '');
			if (redirected.protocol !== 'https:' || !['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(redirected.hostname) || redirected.username || redirected.password) throw new Error('Invalid GitHub asset redirect');
			response = await fetch(redirected, { redirect: 'error' });
		}
		if (!response.ok) throw new Error(`Asset download failed for ${filename}: HTTP ${response.status}`);
		const length = response.headers.get('content-length');
		if (length !== null && Number(length) !== expected.sizes[filename]) throw new Error(`Asset size differs for ${filename}`);
		if (!response.body) throw new Error(`Missing asset body for ${filename}`);
		const hash = createHash('sha256');
		let size = 0;
		for await (const chunk of response.body) {
			size += chunk.length;
			if (size > expected.sizes[filename]) throw new Error(`Asset size differs for ${filename}`);
			hash.update(chunk);
		}
		if (size !== expected.sizes[filename] || hash.digest('hex') !== expected.hashes[filename]) throw new Error(`Asset content differs for ${filename}`);
	}
}

async function main() {
	const { VERSION: version, PUBLISH_COMMIT: commit, API: api, FORGEJO_TOKEN: token, MIRROR_REPO: mirror, MIRROR_TOKEN: mirrorToken } = process.env;
	if (!/^\d+\.\d+\.\d+$/.test(version ?? '') || api !== 'https://forgejo.home.msc.wtf/api/v1/repos/keineantwort.de/nextcloud-collectives' || !token) throw new Error('Invalid original repository, version or token');
	let expected;
	if (process.env.VERIFY_FILES === '1') {
		const notes = JSON.parse(readFileSync('release.json', 'utf8'));
		if (notes.tag_name !== version || notes.target_commitish !== commit || typeof notes.name !== 'string' || typeof notes.body !== 'string') throw new Error('Release description does not match the version commit');
		expected = { name: notes.name, body: notes.body, sizes: Object.fromEntries(REQUIRED.map((file) => [file, statSync(file).size])), hashes: Object.fromEntries(REQUIRED.map((file) => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])) };
	}
	const path = encodeURIComponent(version);
	const forgejoTag = await get(`${api}/git/refs/tags/${path}`, token, false);
	const forgejoRelease = await get(`${api}/releases/tags/${path}`, token, false);
	const forgejo = inspectTarget({ name: 'Forgejo', tag: forgejoTag, release: forgejoRelease, version, commit, expected });
	if (expected && forgejo) await verifyFiles(forgejoRelease, api, token, false, expected);
	let github = false;
	if (mirror) {
		if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(mirror) || mirror.split('/').some((part) => part === '.' || part === '..') || !mirrorToken) throw new Error('Invalid mirror repository or missing token');
		const base = `https://api.github.com/repos/${mirror}`;
		const githubTag = await get(`${base}/git/ref/tags/${path}`, mirrorToken, true);
		const githubRelease = await get(`${base}/releases/tags/${path}`, mirrorToken, true);
		github = inspectTarget({ name: 'GitHub', tag: githubTag, release: githubRelease, version, commit, expected });
		if (expected && github) await verifyFiles(githubRelease, base, mirrorToken, true, expected);
	}
	if (mirror && forgejo !== github) throw new Error('Publication differs between Forgejo and GitHub; investigate both targets');
	if (expected && (!forgejo || (mirror && !github))) throw new Error('Publication disappeared during verification');
	console.log(JSON.stringify({ forgejo, github }));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
