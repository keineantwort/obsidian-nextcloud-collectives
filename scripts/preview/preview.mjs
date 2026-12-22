#!/usr/bin/env node
// PR preview (ONC-69, ADR 0035): deploys, removes and cleans up the preview of a pull request on the runner dev-docker.
// Called by .forgejo/workflows/preview.yml; dev tooling only (runs in Node on the runner, never bundled into the plugin).
//
//   node scripts/preview/preview.mjs deploy     build, start a fresh preview, seed the test cases, comment the links
//   node scripts/preview/preview.mjs teardown   delete the preview of a closed pull request, comment "removed"
//   node scripts/preview/preview.mjs cleanup    delete every preview whose pull request is no longer open
//
// Environment (all from the workflow): API (repository API URL, e.g. https://forgejo/api/v1/repos/owner/repo), TOKEN
// (may write issue comments, unless PREVIEW_COMMENT is `false`), PR (number; deploy, teardown), SHA (head commit;
// deploy, teardown), BASE (git ref of the base branch, fetched; deploy), PREVIEW_HOST (LAN address of the runner host),
// REPO_URL (web URL of the repository), RUN_URL (web URL of this workflow run). Optional: CI_TIMEOUT_MIN (default 30), NC_VERSION (default 35),
// PREVIEW_COMMENT (`false` for pull requests from a fork: the token is read-only, so the text goes to the job log and to
// GITHUB_STEP_SUMMARY instead of a comment, ADR 0042).
// The Nextcloud accounts are the throwaway ones of the local test server (scripts/dev-nextcloud/.env.example), so they
// are known before a preview exists and can stand in the pull request (ADR 0035).
//
// Everything a pull request contributes (titles, file names, texts) only travels as data: into files, JSON bodies and
// argument arrays of execFileSync, never into a shell command line.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	CI_CONTEXT, COMMENT_MARKER, PLUGIN_FILES, changedCases, ciState, collectivePages, mayComment, orphanedPreviews, previewComments,
	parseEnv, prFromProjectName, previewPorts, projectName, renderComment, summaryText,
} from './lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const here = join(root, 'scripts', 'preview');
const composeFile = join(here, 'docker-compose.yml');
const PLUGIN = 'nextcloud-collectives';
const COLLECTIVE = 'ONC Preview';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function env(name) {
	const value = process.env[name];
	if (value === undefined || value === '') throw new Error(`Environment variable ${name} is missing`);
	return value;
}

const credentials = parseEnv(readFileSync(join(root, 'scripts', 'dev-nextcloud', '.env.example'), 'utf8'));
for (const key of ['NC_ADMIN_USER', 'NC_ADMIN_PASSWORD', 'NC_TEST_USER', 'NC_TEST_PASSWORD']) {
	if (!credentials[key]) throw new Error(`scripts/dev-nextcloud/.env.example has no ${key}`);
}
const NC_USER = credentials.NC_TEST_USER;

/** Runs a command without a shell; returns stdout. */
function run(cmd, args, options = {}) {
	return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...options });
}

/** Runs a command and lets its output through to the job log. */
function runVisible(cmd, args, options = {}) {
	execFileSync(cmd, args, { stdio: 'inherit', ...options });
}

// --- Forgejo API -------------------------------------------------------------------------------------------------

async function api(method, path, body) {
	const res = await fetch(`${env('API')}${path}`, {
		method,
		headers: { Authorization: `token ${env('TOKEN')}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
		body: body ? JSON.stringify(body) : undefined,
	});
	if (!res.ok) throw Object.assign(new Error(`Forgejo API ${method} ${path} → HTTP ${res.status}`), { status: res.status });
	return res.status === 204 ? undefined : res.json();
}

/**
 * Creates the preview comment of the pull request or updates the existing one (found by its marker). A comment that
 * only looks like ours (someone else's, starting with the marker) cannot be edited: the next candidate is tried, and only
 * when none can be edited a new comment is written. So repeated runs keep editing that new comment.
 * Without permission to comment the text goes to the job log and the job summary (the latest status replaces the last).
 */
async function upsertComment(pr, body) {
	if (!mayComment(process.env)) {
		const text = summaryText(body);
		console.log(text);
		if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, text);
		return;
	}
	const comments = [];
	for (let page = 1; ; page++) {
		const batch = await api('GET', `/issues/${pr}/comments?page=${page}&limit=50`);
		comments.push(...batch);
		if (batch.length < 50) break;
	}
	for (const candidate of previewComments(comments)) {
		try { await api('PATCH', `/issues/comments/${candidate.id}`, { body }); return; } catch (e) {
			console.error(`Updating comment ${candidate.id} failed (${e.message}); trying the next one`);
		}
	}
	await api('POST', `/issues/${pr}/comments`, { body });
}

/** Comment without failing the job a second time: a broken comment must not hide the original error. */
async function tryComment(pr, body) {
	try { await upsertComment(pr, body); } catch (e) { console.error(`Writing the PR comment failed: ${e.message}`); }
}

/** Waits until the CI check of the commit is green; throws if it is red or does not finish in time. */
async function waitForCi(sha) {
	const deadline = Date.now() + Number(process.env.CI_TIMEOUT_MIN ?? 30) * 60_000;
	for (;;) {
		const body = await api('GET', `/commits/${sha}/status`);
		const statuses = (body.statuses ?? []).map((s) => ({ context: String(s.context), status: String(s.status ?? s.state) }));
		const state = ciState(statuses);
		if (state === 'success') return;
		if (state === 'failure') throw new Error(`The check "${CI_CONTEXT}" is red; nothing is deployed.`);
		if (Date.now() > deadline) throw new Error(`The check "${CI_CONTEXT}" did not finish in time; nothing is deployed.`);
		await sleep(15_000);
	}
}

// --- Docker ------------------------------------------------------------------------------------------------------

function compose(pr, composeEnv, args, visible = false) {
	const options = { cwd: here, env: { ...process.env, ...composeEnv, COMPOSE_PROJECT_NAME: projectName(pr) } };
	const full = ['compose', '-f', composeFile, ...args];
	return visible ? runVisible('docker', full, options) : run('docker', full, options);
}

/** Deletes containers and volumes of a preview; needs no compose file (works from the project labels). */
function removePreview(pr) {
	runVisible('docker', ['compose', '-p', projectName(pr), 'down', '-v', '--remove-orphans']);
}

// --- Test cases --------------------------------------------------------------------------------------------------

/**
 * Throws if any part of the path from the checkout root down to `path` is a symlink: a test case could otherwise make
 * the preview read files of the runner outside the checkout (and publish them as pages or notes).
 */
function assertNoSymlink(path) {
	const parts = relative(root, path).split(sep);
	for (let i = 1; i <= parts.length; i++) {
		const part = join(root, ...parts.slice(0, i));
		if (existsSync(part) && lstatSync(part).isSymbolicLink()) throw new Error(`Test case path is a symlink: ${relative(root, part)}`);
	}
}

/** All regular files below `dir`; throws on a symlink anywhere in a test case. */
function filesBelow(dir) {
	if (!existsSync(dir)) return [];
	assertNoSymlink(dir);
	const out = [];
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		const info = lstatSync(full);
		if (info.isSymbolicLink()) throw new Error(`Test case path is a symlink: ${relative(root, full)}`);
		if (info.isDirectory()) out.push(...filesBelow(full));
		else if (info.isFile()) out.push(full);
	}
	return out;
}

/** Case names from the diff against the base; each one must exist in the checkout (a case may have been deleted). */
function casesOfPullRequest(base) {
	// -z: paths with umlauts would otherwise come quoted; --no-renames: a move between cases lists both paths.
	const paths = run('git', ['diff', '--name-only', '-z', '--no-renames', `${base}...HEAD`, '--', 'tests/acceptance'], { cwd: root }).split('\0').filter(Boolean);
	return changedCases(paths).filter((c) => existsSync(join(root, 'tests', 'acceptance', c)));
}

// --- Nextcloud ---------------------------------------------------------------------------------------------------

function occ(pr, composeEnv, args, extraEnv = {}) {
	const envFlags = Object.keys(extraEnv).flatMap((k) => ['-e', k]);
	return compose(pr, { ...composeEnv, ...extraEnv }, ['exec', '-T', '-u', 'www-data', ...envFlags, 'nextcloud', 'php', 'occ', ...args]);
}

/** Collectives, Circles and the test user: the same hook as the local test server, run once after the start. */
function installApps(pr, composeEnv) {
	const hook = join(root, 'scripts', 'dev-nextcloud', 'hooks', '10-collectives.sh');
	compose(pr, composeEnv, ['cp', hook, 'nextcloud:/tmp/10-collectives.sh']);
	compose(pr, composeEnv, ['exec', '-T', '-u', 'www-data', '-e', 'NC_TEST_USER', '-e', 'NC_TEST_PASSWORD', 'nextcloud', 'sh', '/tmp/10-collectives.sh'], true);
}

async function seedNextcloud(pr, composeEnv, ncBase, cases) {
	const appPassword = occ(pr, composeEnv, ['user:auth-tokens:add', '--password-from-env', '--name', 'obsidian-preview', NC_USER], { OC_PASS: composeEnv.NC_TEST_PASSWORD })
		.trim().split('\n').pop().trim();
	const auth = 'Basic ' + Buffer.from(`${NC_USER}:${appPassword}`).toString('base64');
	const ocs = async (method, path, body) => {
		const res = await fetch(`${ncBase}/ocs/v2.php/apps/collectives/api/v1.0${path}`, {
			method,
			headers: { 'OCS-APIRequest': 'true', Accept: 'application/json', Authorization: auth, ...(body ? { 'Content-Type': 'application/json' } : {}) },
			body: body ? JSON.stringify(body) : undefined,
		});
		if (!res.ok) throw new Error(`Nextcloud ${method} ${path} → HTTP ${res.status}`);
		return (await res.json()).ocs.data;
	};
	const put = async (page, text) => {
		const dir = page.filePath ? `${page.collectivePath}/${page.filePath}` : page.collectivePath;
		const path = `${dir}/${page.fileName}`.split('/').map(encodeURIComponent).join('/');
		const res = await fetch(`${ncBase}/remote.php/dav/files/${encodeURIComponent(NC_USER)}/${path}`, {
			method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'text/markdown' }, body: text,
		});
		if (!res.ok) throw new Error(`Nextcloud PUT ${page.fileName} → HTTP ${res.status}`);
	};

	const { collective } = await ocs('POST', '/collectives', { name: COLLECTIVE });
	const landing = (await ocs('GET', `/collectives/${collective.id}/pages`)).pages.find((p) => p.parentId === 0);
	for (const name of cases) {
		const dir = join(root, 'tests', 'acceptance', name, 'collective');
		const files = filesBelow(dir).map((f) => relative(dir, f).split(sep).join('/'));
		const created = new Map([['', landing]]);
		for (const { path, file } of collectivePages(files)) {
			const text = file === null ? '' : readFileSync(join(dir, ...file.split('/')), 'utf8');
			if (path.length === 0) { await put(landing, text); continue; }
			const key = path.join('/');
			const parent = created.get(path.slice(0, -1).join('/'));
			const { page } = await ocs('POST', `/collectives/${collective.id}/pages/${parent.id}`, { title: path[path.length - 1] });
			created.set(key, page);
			if (text !== '') await put(page, text);
		}
	}
	return appPassword;
}

// --- Obsidian ----------------------------------------------------------------------------------------------------

/** The /config folder of the Obsidian container: autostart with the DevTools port, the vault, plugin and settings. */
function prepareObsidianConfig(dir, { cases, serverUrl, secretId }) {
	// The image starts the command in this file after the desktop; labwc (Wayland, default) or openbox (X11).
	const autostart = 'obsidian --remote-debugging-port=9222\n';
	for (const wm of ['labwc', 'openbox']) {
		mkdirSync(join(dir, '.config', wm), { recursive: true });
		writeFileSync(join(dir, '.config', wm, 'autostart'), autostart);
	}
	// Registers the vault as open, so Obsidian starts in it instead of the vault picker.
	mkdirSync(join(dir, '.config', 'obsidian'), { recursive: true });
	const vaultId = randomBytes(8).toString('hex');
	writeFileSync(join(dir, '.config', 'obsidian', 'obsidian.json'), JSON.stringify({ vaults: { [vaultId]: { path: '/config/vault', ts: Date.now(), open: true } } }));

	const vault = join(dir, 'vault');
	// Test cases first, the plugin last: a case may bring settings in .obsidian/, but never replaces the plugin under
	// test, its settings or the list of enabled plugins. Several cases share the vault; a later case (higher number)
	// overwrites files of an earlier one.
	for (const name of cases) {
		const caseDir = join(root, 'tests', 'acceptance', name);
		const vaultFiles = join(caseDir, 'vault');
		for (const file of filesBelow(vaultFiles)) {
			const target = join(vault, relative(vaultFiles, file));
			mkdirSync(dirname(target), { recursive: true });
			cpSync(file, target);
		}
		// Markdown files directly in the vault root are not synced (architecture §6.1), so the guides stay local.
		for (const [lang, label] of [['en', 'EN'], ['de', 'DE']]) {
			const guide = join(caseDir, `guide.${lang}.md`);
			if (!existsSync(guide)) continue;
			assertNoSymlink(guide);
			cpSync(guide, join(vault, `${name.toUpperCase()} guide (${label}).md`));
		}
	}
	const pluginDir = join(vault, '.obsidian', 'plugins', PLUGIN);
	mkdirSync(pluginDir, { recursive: true });
	for (const f of PLUGIN_FILES) cpSync(join(root, f), join(pluginDir, f));
	writeFileSync(join(pluginDir, 'data.json'), JSON.stringify({ serverUrl, username: NC_USER, appPasswordSecretId: secretId }, null, '\t'));
	writeFileSync(join(vault, '.obsidian', 'community-plugins.json'), JSON.stringify([PLUGIN]));
}

function configureObsidian(pr, composeEnv, secretId, appPassword) {
	const container = compose(pr, composeEnv, ['ps', '-q', 'obsidian']).trim();
	runVisible('docker', [
		'run', '--rm', '--network', `container:${container}`, '-v', `${here}:/s:ro`,
		'-e', 'SECRET_ID', '-e', 'APP_PASSWORD', 'node:24-alpine', 'node', '/s/configure-obsidian.mjs',
	], { env: { ...process.env, SECRET_ID: secretId, APP_PASSWORD: appPassword } });
}

// --- Commands ----------------------------------------------------------------------------------------------------

async function deploy() {
	const pr = Number(env('PR'));
	const sha = env('SHA');
	const host = env('PREVIEW_HOST');
	let ports;
	try { ports = previewPorts(pr); } catch {
		// The port scheme has room for PR numbers 1-999 (ADR 0035).
		await upsertComment(pr, `${COMMENT_MARKER}\n### PR preview: not available\n\nPreviews exist for pull requests 1 to 999 only (ports 10000+nr, ADR 0035).`);
		console.log(`No preview for #${pr}: outside 1-999`);
		return;
	}
	const info = { pr, sha, runUrl: env('RUN_URL'), host, repoUrl: env('REPO_URL'), ncUser: NC_USER, ncPassword: credentials.NC_TEST_PASSWORD,
		ncAdminUser: credentials.NC_ADMIN_USER, ncAdminPassword: credentials.NC_ADMIN_PASSWORD, cases: [] };
	await tryComment(pr, renderComment({ ...info, status: 'deploying' }));
	const work = mkdtempSync(join(tmpdir(), `onc-preview-${pr}-`));
	try {
		await waitForCi(sha);
		// Dependencies and build scripts of the pull request run without the API token.
		const buildEnv = { ...process.env };
		delete buildEnv.TOKEN;
		runVisible('npm', ['ci', '--no-audit', '--no-fund'], { cwd: root, env: buildEnv });
		runVisible('npm', ['run', 'build'], { cwd: root, env: buildEnv });
		info.cases = casesOfPullRequest(env('BASE'));
		console.log(`Test cases of this pull request: ${info.cases.join(', ') || 'none'}`);

		const composeEnv = {
			// NC_VERSION comes from the environment if set; the default is in docker-compose.yml only.
			PREVIEW_HOST: host,
			NC_PORT: String(ports.nextcloud), OBSIDIAN_PORT: String(ports.obsidian), FILES_PORT: String(ports.files),
			NC_ADMIN_USER: info.ncAdminUser, NC_ADMIN_PASSWORD: info.ncAdminPassword, NC_TEST_USER: NC_USER, NC_TEST_PASSWORD: info.ncPassword,
		};
		// Every deployment starts from scratch: no data of an earlier push survives.
		removePreview(pr);
		compose(pr, composeEnv, ['create'], true);

		const secretId = `${PLUGIN}-${randomBytes(8).toString('hex')}`;
		const config = join(work, 'config');
		prepareObsidianConfig(config, { cases: info.cases, serverUrl: `http://${host}:${ports.nextcloud}`, secretId });
		compose(pr, composeEnv, ['cp', `${config}/.`, 'obsidian:/config/']);
		const files = join(work, 'files');
		mkdirSync(files);
		for (const f of PLUGIN_FILES) cpSync(join(root, f), join(files, f));
		compose(pr, composeEnv, ['cp', `${files}/.`, 'files:/usr/share/nginx/html/']);

		compose(pr, composeEnv, ['up', '-d', '--wait', '--wait-timeout', '900'], true);
		installApps(pr, composeEnv);
		const appPassword = await seedNextcloud(pr, composeEnv, `http://127.0.0.1:${ports.nextcloud}`, info.cases);
		configureObsidian(pr, composeEnv, secretId, appPassword);
	} catch (e) {
		console.error(e.message);
		// The logs go into the job log before the containers are gone.
		try { runVisible('docker', ['compose', '-p', projectName(pr), 'logs', '--tail', '150']); } catch { /* nothing started */ }
		// A half-started preview is worse than none: it would look usable.
		let error = e.message;
		try { removePreview(pr); } catch (down) {
			error += `\nRemoving the preview failed as well (${down.message}); parts of it may still be running until the next push, the close of the pull request or the nightly cleanup.`;
		}
		await tryComment(pr, renderComment({ ...info, status: 'failed', error }));
		process.exitCode = 1;
		return;
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
	// The preview is healthy; a failing comment does not take it down again, it only fails the job.
	await upsertComment(pr, renderComment({ ...info, status: 'ready' }));
	console.log(`Preview of #${pr} is ready: https://${host}:${ports.obsidian}`);
}

async function teardown() {
	const pr = Number(env('PR'));
	removePreview(pr);
	await upsertComment(pr, renderComment({ status: 'removed', pr, sha: env('SHA'), runUrl: env('RUN_URL') }));
}

async function cleanup() {
	const projects = JSON.parse(run('docker', ['compose', 'ls', '-a', '--format', 'json']) || '[]');
	const previews = projects.map((p) => prFromProjectName(String(p.Name))).filter((n) => n !== null);
	const open = [];
	for (let page = 1; ; page++) {
		const batch = await api('GET', `/pulls?state=open&page=${page}&limit=50`);
		open.push(...batch.map((p) => p.number));
		if (batch.length < 50) break;
	}
	const orphans = orphanedPreviews(previews, open);
	console.log(`Previews: ${previews.join(', ') || 'none'}; without an open pull request: ${orphans.join(', ') || 'none'}`);
	for (const pr of orphans) {
		// Asked again right before deleting: the pull request may have been reopened since the list was read. A pull
		// request that no longer exists (404) has no preview to keep; any other error keeps this preview and goes on with
		// the rest, so one broken lookup does not stop the whole cleanup.
		try {
			const state = await api('GET', `/pulls/${pr}`).then((p) => p.state, (e) => { if (e.status === 404) return 'missing'; throw e; });
			if (state === 'open') continue;
			removePreview(pr);
		} catch (e) {
			console.error(`Preview of #${pr} kept: ${e.message}`);
			process.exitCode = 1;
			continue;
		}
		await tryComment(pr, renderComment({ status: 'removed', pr, sha: '', runUrl: env('RUN_URL') }));
	}
}

const commands = { deploy, teardown, cleanup };
const command = commands[process.argv[2]];
if (!command) {
	console.error('Usage: node scripts/preview/preview.mjs <deploy|teardown|cleanup>');
	process.exit(1);
}
await command();
