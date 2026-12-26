import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = new URL('../../scripts/ci/release-lock.sh', import.meta.url).pathname;
const target = 'https://forgejo.home.msc.wtf/keineantwort.de/nextcloud-collectives.git';

describe('release publisher lock', () => {
	it('only acquires an absent lock and only releases the matching owner', () => {
		const dir = mkdtempSync(join(tmpdir(), 'onc-lock-'));
		const run = (command: string, args: string[], cwd = dir) => spawnSync(command, args, {
			cwd, encoding: 'utf8', env: {
				PATH: process.env.PATH,
				GIT_CONFIG_NOSYSTEM: '1',
				GIT_CONFIG_GLOBAL: '/dev/null',
				GIT_ALLOW_PROTOCOL: 'file',
			},
		});
		try {
			expect(run('git', ['init', '--bare', '-q', 'remote.git']).status).toBe(0);
			expect(run('git', ['init', '-q', 'work']).status).toBe(0);
			const work = join(dir, 'work');
			expect(run('git', ['config', `url.file://${join(dir, 'remote.git')}.insteadOf`, target], work).status).toBe(0);
			const lock = (...args: string[]) => run('bash', [script, ...args], work);
			const ref = 'refs/heads/onc-release-lock';
			const ownerOnRemote = () => run('git', ['--git-dir', 'remote.git', 'rev-parse', '--verify', ref]);
			const first = lock('acquire');
			expect(first.status).toBe(0);
			const owner = first.stdout.trim();
			expect(owner).toMatch(/^[a-f0-9]{40}$/);
			expect(lock('acquire').status).not.toBe(0);
			expect(lock('release', '0'.repeat(40)).status).not.toBe(0);
			expect(ownerOnRemote().stdout.trim()).toBe(owner);
			expect(lock('release', owner).status).toBe(0);
			const second = lock('acquire');
			expect(second.status).toBe(0);
			expect(second.stdout.trim()).not.toBe(owner);
			expect(lock('release', owner).status).not.toBe(0);
			expect(ownerOnRemote().stdout.trim()).toBe(second.stdout.trim());
			expect(lock('release', second.stdout.trim()).status).toBe(0);
			expect(ownerOnRemote().status).not.toBe(0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
