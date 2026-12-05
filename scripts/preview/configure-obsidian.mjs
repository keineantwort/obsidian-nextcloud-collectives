#!/usr/bin/env node
// PR preview (ONC-69, ADR 0035): finishes the setup of the preview vault in the running Obsidian of the preview
// container, over the Chrome DevTools Protocol. Runs in a throwaway node container that shares the network of the
// Obsidian container (the DevTools port listens on its localhost only and is never published).
//
// Two things cannot be prepared as files: restricted mode (Obsidian keeps it in its local storage) and the app
// password (Obsidian's secret storage). Both are set here; then the plugin is reloaded and has to reach the server.
//
// Environment: SECRET_ID (the ID data.json names), APP_PASSWORD, PLUGIN_ID (default nextcloud-collectives),
// CDP_PORT (default 9222), TIMEOUT_S (default 180).

const PORT = Number(process.env.CDP_PORT ?? 9222);
const PLUGIN = process.env.PLUGIN_ID ?? 'nextcloud-collectives';
const { SECRET_ID, APP_PASSWORD } = process.env;
const TIMEOUT_MS = Number(process.env.TIMEOUT_S ?? 180) * 1000;
if (!SECRET_ID || !APP_PASSWORD) throw new Error('SECRET_ID and APP_PASSWORD are required');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const deadline = Date.now() + TIMEOUT_MS;
// Hard stop: a request that never gets an answer must not keep the deployment waiting past the deadline.
setTimeout(() => { console.error(`Setting up Obsidian took longer than ${TIMEOUT_MS / 1000} s`); process.exit(1); }, TIMEOUT_MS + 10_000).unref();

async function waitFor(desc, fn) {
	for (;;) {
		const value = await fn().catch(() => undefined);
		if (value) return value;
		if (Date.now() > deadline) throw new Error(`Timeout: ${desc}`);
		await sleep(500);
	}
}

/** Minimal CDP session over the WebSocket of one target (same as scripts/screenshots/capture.mjs). */
async function connect(wsUrl) {
	const ws = new WebSocket(wsUrl);
	await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
	let next = 1;
	const pending = new Map();
	// A closed socket fails every request still waiting for its answer.
	ws.onclose = () => {
		for (const p of pending.values()) p.fail(new Error('DevTools connection closed'));
		pending.clear();
	};
	ws.onmessage = (ev) => {
		const msg = JSON.parse(ev.data);
		const p = pending.get(msg.id);
		if (!p) return;
		pending.delete(msg.id);
		if (msg.error) p.fail(new Error(msg.error.message)); else p.ok(msg.result);
	};
	const send = (method, params = {}) => new Promise((ok, fail) => {
		const id = next++;
		pending.set(id, { ok, fail });
		ws.send(JSON.stringify({ id, method, params }));
	});
	const run = async (body, args = {}) => {
		const prelude = Object.entries(args).map(([k, v]) => `const ${k} = ${JSON.stringify(v)};`).join('\n');
		const res = await send('Runtime.evaluate', { expression: `(async () => { ${prelude}\n${body} })()`, awaitPromise: true, returnByValue: true });
		if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
		return res.result.value;
	};
	return { send, run, close: () => ws.close() };
}

const target = await waitFor('Obsidian vault window', async () => {
	const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
	return (await res.json()).find((t) => t.type === 'page' && t.url.startsWith('app://obsidian.md/'));
});
const page = await connect(target.webSocketDebuggerUrl);
await waitFor('workspace ready', () => page.run(`return !!(window.app && app.workspace.layoutReady);`));

// A new vault starts in restricted mode; switching it off here also skips the trust dialog.
await page.run(`if (!app.plugins.isEnabled()) await app.plugins.setEnable(true); return true;`);
await sleep(1000);
// The trust dialog may still be open (it has no close button): Escape, as a user would.
for (let i = 0; i < 5 && await page.run(`return !!document.querySelector('.modal.mod-trust-folder');`); i++) {
	for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
	await sleep(400);
}
await page.run(`await app.internalPlugins.getPluginById('sync')?.disable(true); return true;`);

await page.run(
	`app.secretStorage.setSecret(secretId, password);
	await app.plugins.disablePlugin(plugin);
	await app.plugins.enablePlugin(plugin);
	return true;`,
	{ secretId: SECRET_ID, password: APP_PASSWORD, plugin: PLUGIN },
);
await waitFor('plugin loaded', () => page.run(`return !!app.plugins.plugins[plugin];`, { plugin: PLUGIN }));

// First sync: proves that the plugin reaches the server with the stored password and pulls the test collective.
const started = Date.now();
const accepted = await page.run(`return app.commands.executeCommandById(plugin + ':sync-now');`, { plugin: PLUGIN });
if (!accepted) throw new Error('The command "Sync now" of the plugin is not available');
// The vault is not empty (test case files, guides), so the plugin asks before the first sync: confirm the dialog when
// it opens. Done when a run has finished after the start (`status()` is the public state of the SyncController).
const lastRun = await waitFor('first sync finished', () => page.run(
	`document.querySelector('.modal.nc-initial-sync button.mod-cta')?.click();
	const { running, lastRun } = app.plugins.plugins[plugin].sync.status();
	return !running && lastRun && lastRun.at >= started ? lastRun : null;`,
	{ plugin: PLUGIN, started },
));
if (lastRun.kind !== 'success') throw new Error(`The first sync did not succeed (${lastRun.kind}); see the plugin log in the preview`);
const files = await page.run(`return app.vault.getMarkdownFiles().map((f) => f.path).sort();`);
page.close();
console.log(`Obsidian is set up; the first sync succeeded and the vault holds ${files.length} notes:`);
for (const f of files) console.log(`  ${f}`);
