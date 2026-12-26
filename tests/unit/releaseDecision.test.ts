import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a release script)
import { decideRelease } from '../../scripts/release-decision.mjs';

type Facts = { event: string; version: string; tag: boolean; forgejoRelease: boolean; githubRelease: boolean; mirror: boolean };
type Decision = { action: string; reason: string };
const decide = decideRelease as (facts: Facts) => Decision;
const unpublished: Facts = { event: 'push', version: '1.2.3', tag: false, forgejoRelease: false, githubRelease: false, mirror: false };
const onForgejo: Facts = { ...unpublished, tag: true, forgejoRelease: true };
const published: Facts = { ...onForgejo, githubRelease: true, mirror: true };

describe('decideRelease', () => {
	it('releases a version that is not published yet, started by push or by hand', () => {
		expect(decide(unpublished).action).toBe('release');
		expect(decide({ ...unpublished, event: 'workflow_dispatch' }).action).toBe('release');
	});

	it('ends a push successfully for a completely published version and says that unchanged versions do not ship', () => {
		const result = decide(onForgejo);
		expect(result.action).toBe('skip');
		expect(result.reason).toContain('1.2.3');
		expect(result.reason).toMatch(/without a new version/i);
	});

	it('fails a completely published version when started by hand', () => {
		const result = decide({ ...onForgejo, event: 'workflow_dispatch' });
		expect(result.action).toBe('fail');
		expect(result.reason).toMatch(/investigate/i);
		expect(result.reason).toContain('1.2.3');
	});

	it('counts the GitHub release as published only while mirroring is on', () => {
		expect(decide(published).action).toBe('skip');
		expect(decide({ ...published, event: 'workflow_dispatch' }).action).toBe('fail');
		expect(decide({ ...onForgejo, githubRelease: true }).action).toBe('skip');
		expect(decide({ ...unpublished, githubRelease: true }).action).toBe('release');
	});

	it('fails a partial publication in both start modes and requires investigation', () => {
		for (const event of ['push', 'workflow_dispatch']) {
			const withoutGithub = decide({ ...onForgejo, event, mirror: true });
			expect(withoutGithub.action).toBe('fail');
			expect(withoutGithub.reason).toMatch(/missing: GitHub release/);
			const onlyTag = decide({ ...unpublished, event, tag: true });
			expect(onlyTag.action).toBe('fail');
			expect(onlyTag.reason).toMatch(/missing: Forgejo release/);
			const onlyGithub = decide({ ...unpublished, event, mirror: true, githubRelease: true });
			expect(onlyGithub.action).toBe('fail');
			expect(onlyGithub.reason).toMatch(/existing: GitHub release/);
			expect(withoutGithub.reason).toMatch(/investigate the existing objects and their ownership/i);
		}
	});
});
