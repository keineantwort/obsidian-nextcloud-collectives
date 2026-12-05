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
await page.run(`app.commands.executeCommandById(plugin + ':sync-now'); return true;`, { plugin: PLUGIN });
await sleep(1500);
// The vault is not empty (test case files, guides), so the plugin asks before the first sync: confirm it.
await page.run(`document.querySelector('.modal.nc-initial-sync button.mod-cta')?.click(); return true;`);
await sleep(1000);
await waitFor('first sync finished', () => page.run(`return !app.plugins.plugins[plugin].sync.running;`, { plugin: PLUGIN }));
const files = await page.run(`return app.vault.getMarkdownFiles().map((f) => f.path).sort();`);
page.close();
console.log(`Obsidian is set up; the vault holds ${files.length} notes:`);
for (const f of files) console.log(`  ${f}`);
