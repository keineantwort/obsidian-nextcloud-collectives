import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a release script)
import { decideRelease } from '../../scripts/release-decision.mjs';

type Facts = { event: string; version: string; tag: boolean; forgejoRelease: boolean; githubRelease: boolean; mirror: boolean };
type Decision = { action: string; reason: string };
const decide = decideRelease as (facts: Facts) => Decision;

const VERSION = '1.2.3';
const base: Facts = { event: 'push', version: VERSION, tag: false, forgejoRelease: false, githubRelease: false, mirror: false };
const facts = (overrides: Partial<Facts>): Facts => ({ ...base, ...overrides });

const script = new URL('../../scripts/release-decision.mjs', import.meta.url).pathname;
const cli = (event: string, tag: boolean, forgejoRelease: boolean, githubRelease: boolean, mirror: boolean) =>
	spawnSync(process.execPath, [script, event, VERSION, String(Number(tag)), String(Number(forgejoRelease)), String(Number(githubRelease)), String(Number(mirror))], { encoding: 'utf8' });

const workflow = readFileSync(new URL('../../.forgejo/workflows/release.yml', import.meta.url), 'utf8');

describe('ONC-96 release safety hold', () => {
	it('stops every run before the version bump and either release can be written', () => {
		const hold = workflow.indexOf('      - name: Stop while release safety is unverified');
		const bump = workflow.indexOf('      - name: Bump the version files and push the version commit');
		const forgejo = workflow.indexOf('      - name: Create Forgejo tag and release and upload the files');
		const step = workflow.slice(hold, workflow.indexOf('\n      - name:', hold + 1));
		expect(hold).toBeGreaterThan(-1);
		expect(bump).toBeGreaterThan(hold);
		expect(forgejo).toBeGreaterThan(hold);
		expect(step).not.toMatch(/^\s+if:/m);
		expect(step).toMatch(/exit 1/);
	});

	it('requires the safety hold before either publisher or the lock can write', () => {
		const hold = workflow.indexOf('      - name: Stop while release safety is unverified');
		for (const marker of ['Acquire publisher lock', 'Bump the version files', 'Create Forgejo tag', 'Create GitHub release']) {
			const at = workflow.indexOf(`      - name: ${marker}`);
			expect(at, marker).toBeGreaterThan(hold);
			const body = workflow.slice(at, workflow.indexOf('\n      - name:', at + 1));
			expect(body, marker).not.toMatch(/always\(\)|failure\(\)|continue-on-error/);
		}
	});

	it('pins the checkout before cache, install, notes, build and either publication', () => {
		const checkout = workflow.indexOf('      - name: Check out the version commit');
		const step = workflow.slice(checkout, workflow.indexOf('\n      - uses: actions/cache', checkout));
		expect(checkout).toBeGreaterThan(workflow.indexOf('      - name: Wait for the checks of the version commit'));
		expect(step).toContain('git checkout --detach "${PUBLISH_COMMIT}"');
		for (const marker of ['uses: actions/cache', 'name: Install dependencies', 'name: Prepare the release description',
			'name: Build, lint and test', 'name: Create Forgejo tag', 'name: Create GitHub release']) {
			expect(workflow.indexOf(`      - ${marker}`), marker).toBeGreaterThan(checkout);
		}
	});

	it('leaves uncertain partial publications for investigation instead of deleting them', () => {
		expect(workflow).not.toContain('ROLLBACK_FORGEJO');
		expect(workflow).not.toContain('ROLLBACK_GITHUB');
		expect(workflow).not.toMatch(/curl[^\n]*-X DELETE/);
	});
});

describe('decideRelease: a new version', () => {
	it('releases a version with none of tag, Forgejo release or GitHub release present', () => {
		const result = decide(facts({}));
		expect(result.action).toBe('release');
		expect(result.reason).toContain(VERSION);
		expect(result.reason).toMatch(/not published yet/i);
	});

	it('releases a new version even when a GitHub release exists while mirroring is off', () => {
		const result = decide(facts({ githubRelease: true, mirror: false }));
		expect(result.action).toBe('release');
		expect(result.reason).toMatch(/not published yet/i);
	});
});

describe('decideRelease: a completely published version', () => {
	const published = facts({ tag: true, forgejoRelease: true });

	it('skips a push run without building and explains that an unchanged version is not shipped', () => {
		const result = decide(published);
		expect(result.action).toBe('skip');
		expect(result.reason).toMatch(/published already/i);
		expect(result.reason).toMatch(/without a new version/i);
		expect(result.reason).toMatch(/docs\/release\.md/);
	});

	it('skips a push run with mirroring only when the GitHub release exists too', () => {
		expect(decide(facts({ ...published, mirror: true, githubRelease: true })).action).toBe('skip');
		expect(decide(facts({ ...published, mirror: true })).action).toBe('fail');
	});

	it('fails a manual run and asks the maintainer to investigate', () => {
		const result = decide(facts({ ...published, event: 'workflow_dispatch' }));
		expect(result.action).toBe('fail');
		expect(result.reason).toMatch(/investigate/i);
		expect(result.reason).toContain(VERSION);
	});

	it('treats any event other than push as a manual start', () => {
		expect(decide(facts({ ...published, event: 'schedule' })).action).toBe('fail');
		expect(decide(facts({ ...published, event: '' })).action).toBe('fail');
	});
});

describe('decideRelease: every partial publication state', () => {
	const partials: Array<{ name: string; facts: Facts; existing: string; missing: string }> = [
		{ name: 'only the tag exists (failed rollback)', facts: facts({ tag: true }), existing: 'tag', missing: 'Forgejo release' },
		{ name: 'only the Forgejo release exists', facts: facts({ forgejoRelease: true }), existing: 'Forgejo release', missing: 'tag' },
		{ name: 'tag and Forgejo release, GitHub release missing while mirroring', facts: facts({ tag: true, forgejoRelease: true, mirror: true }), existing: 'tag, Forgejo release', missing: 'GitHub release' },
		{ name: 'tag and GitHub release, Forgejo release missing while mirroring', facts: facts({ tag: true, githubRelease: true, mirror: true }), existing: 'tag, GitHub release', missing: 'Forgejo release' },
		{ name: 'Forgejo and GitHub release, tag missing while mirroring', facts: facts({ forgejoRelease: true, githubRelease: true, mirror: true }), existing: 'Forgejo release, GitHub release', missing: 'tag' },
		{ name: 'only the GitHub release exists while mirroring', facts: facts({ githubRelease: true, mirror: true }), existing: 'GitHub release', missing: 'tag, Forgejo release' },
	];

	for (const event of ['push', 'workflow_dispatch']) {
		for (const partial of partials) {
			it(`fails a ${event} run for ${partial.name} and names the leftovers`, () => {
				const result = decide({ ...partial.facts, event });
				expect(result.action).toBe('fail');
				expect(result.reason).toContain(`existing: ${partial.existing}`);
				expect(result.reason).toContain(`missing: ${partial.missing}`);
				expect(result.reason).toMatch(/investigate the existing objects and their ownership/i);
				expect(result.reason).toMatch(/failed rollback/i);
			});
		}
	}
});

describe('two rapid merges', () => {
	it('skips the second run on the same version after the first one published it', () => {
		const first = decide(facts({}));
		expect(first.action).toBe('release');
		const second = decide(facts({ tag: true, forgejoRelease: true }));
		expect(second.action).toBe('skip');
	});

	it('releases a second, different version after the first one was published', () => {
		const first = decide(facts({}));
		expect(first.action).toBe('release');
		const second = decide(facts({ version: '1.2.4' }));
		expect(second.action).toBe('release');
		expect(second.reason).toContain('1.2.4');
	});

	it('does not let a leftover from a failed rollback turn into a green skip on the next run', () => {
		const afterFailedRollback = decide(facts({ tag: true }));
		expect(afterFailedRollback.action).toBe('fail');
	});
});

describe('release-decision.mjs CLI', () => {
	it('prints the action to stdout and the reason to stderr, exiting 0 for a release and a skip', () => {
		const release = cli('push', false, false, false, false);
		expect(release.status).toBe(0);
		expect(release.stdout.trim()).toBe('release');
		expect(release.stderr).toContain(VERSION);

		const skip = cli('push', true, true, false, false);
		expect(skip.status).toBe(0);
		expect(skip.stdout.trim()).toBe('skip');
		expect(skip.stderr).toMatch(/published already/i);
	});

	it('exits 1 and prints the reason for a manual run on a published version', () => {
		const result = cli('workflow_dispatch', true, true, false, false);
		expect(result.status).toBe(1);
		expect(result.stdout.trim()).toBe('fail');
		expect(result.stderr).toMatch(/investigate/i);
	});

	it('exits 1 and names the leftovers for a partial publication', () => {
		const result = cli('push', true, true, false, true);
		expect(result.status).toBe(1);
		expect(result.stdout.trim()).toBe('fail');
		expect(result.stderr).toContain('missing: GitHub release');
	});
});

describe('release.yml step order for a skipped version', () => {
	it('takes the decision before version consistency, hard checks, cache, npm ci and build', () => {
		const decision = workflow.indexOf('      - name: Decide whether to release this version');
		expect(decision).toBeGreaterThanOrEqual(0);
		for (const marker of [
			'      - name: Check that manifest.json, package.json and versions.json agree',
			'      - name: Wait for the checks of this commit',
			'      - uses: actions/cache@v4',
			'      - name: Install dependencies',
			'      - name: Build, lint and test',
		]) {
			const at = workflow.indexOf(marker);
			expect(at, `${marker} is missing from release.yml`).toBeGreaterThan(decision);
		}
	});

	it('runs cache, install and build only for the release decision', () => {
		for (const marker of ['      - uses: actions/cache@v4', '      - name: Install dependencies', '      - name: Build, lint and test']) {
			const step = workflow.slice(workflow.indexOf(marker));
			expect(step.slice(0, step.indexOf('\n      - '))).toContain("if: steps.decide.outputs.action == 'release'");
		}
	});
});

describe('release.yml: the version bump flow (ONC-83)', () => {
	it('bumps the version only after the checks of the merge commit are green', () => {
		const wait = workflow.indexOf('      - name: Wait for the checks of this commit');
		const bump = workflow.search(/ {6}- name:[^\n]*[Bb]ump/);
		expect(bump, 'release.yml has no step that bumps the version').toBeGreaterThanOrEqual(0);
		expect(bump).toBeGreaterThan(wait);
	});

	it('creates tag and release only after the version commit is pushed', () => {
		const bump = workflow.search(/ {6}- name:[^\n]*[Bb]ump/);
		const tag = workflow.indexOf('      - name: Create Forgejo tag and release and upload the files');
		expect(bump, 'release.yml has no step that bumps the version').toBeGreaterThanOrEqual(0);
		expect(bump).toBeLessThan(tag);
	});

	it('waits also for the checks of the version commit before it publishes', () => {
		const waits = [...workflow.matchAll(/ {6}- name: Wait for the checks/g)].map((m) => m.index ?? -1);
		const tag = workflow.indexOf('      - name: Create Forgejo tag and release and upload the files');
		expect(waits.length, 'the checks of the version commit are never waited for').toBeGreaterThanOrEqual(2);
		expect(waits[waits.length - 1]).toBeLessThan(tag);
	});

	it('describes and tags the version commit, not the commit that triggered the run', () => {
		const at = workflow.indexOf('      - name: Prepare the release description');
		const step = workflow.slice(at, workflow.indexOf('\n      - ', at));
		expect(step).not.toContain('GITHUB_SHA');
		expect(step).toMatch(/rev-parse HEAD|version_commit/);
	});
});

describe('release.yml: the version push authenticates without the API user endpoint (PLA-77)', () => {
	/** The body of the step whose head line contains `marker`, up to the next step. */
	const step = (marker: string): string => {
		const at = workflow.indexOf(marker);
		expect(at, `the step "${marker}" is missing from release.yml`).toBeGreaterThanOrEqual(0);
		const ends = [workflow.indexOf('\n      - ', at), workflow.indexOf('\n      # ', at)].filter((i) => i > at);
		return workflow.slice(at, ends.length === 0 ? workflow.length : Math.min(...ends));
	};

	it('pushes with a fixed basic identity instead of asking GET /api/v1/user for the login', () => {
		const bump = step('Bump the version files and push the version commit');
		expect(bump).toContain("printf 'x-access-token:%s' \"${FORGEJO_TOKEN}\"");
		expect(bump).toContain('http.extraheader=Authorization: Basic ${AUTH}');
		expect(bump, 'the bump step must not call the API at all').not.toMatch(/\bcurl\b|^\s+API:/m);
		expect(workflow, 'no step may look up the login of RELEASE_TOKEN').not.toContain('${API}/user');
	});

	it('keeps the credential masked and out of the URL', () => {
		const bump = step('Bump the version files and push the version commit');
		expect(bump).toContain('echo "::add-mask::${AUTH}"');
		expect(bump, 'a token in a URL would be printed by git on an error').not.toContain('://');
	});

	it('keeps the check order: merge checks, version bump, version commit checks, tag', () => {
		const waits = [...workflow.matchAll(/ {6}- name: Wait for the checks[^\n]*/g)].map((m) => m.index ?? -1);
		const bump = workflow.search(/ {6}- name:[^\n]*[Bb]ump/);
		const tag = workflow.indexOf('      - name: Create Forgejo tag and release and upload the files');
		expect(waits, 'both waits (merge commit and version commit) must exist').toHaveLength(2);
		expect(bump, 'release.yml has no step that bumps the version').toBeGreaterThanOrEqual(0);
		expect(waits[0], 'the bump runs before the checks of the merge commit').toBeLessThan(bump);
		expect(waits[1], 'the checks of the version commit never wait after the bump').toBeGreaterThan(bump);
		expect(waits[1], 'tag and release come before the checks of the version commit').toBeLessThan(tag);
	});
});

describe('release.yml: the labels travel as a JSON array', () => {
	/** The body of the step whose head line contains `marker`, up to the next step. */
	const step = (marker: string): string => {
		const at = workflow.indexOf(marker);
		expect(at, `the step "${marker}" is missing from release.yml`).toBeGreaterThanOrEqual(0);
		// The next head line of a step – or the comment block that introduces the following step (indent 6).
		const ends = [workflow.indexOf('\n      - ', at), workflow.indexOf('\n      # ', at)].filter((i) => i > at);
		return workflow.slice(at, ends.length === 0 ? workflow.length : Math.min(...ends));
	};

	it('passes the JSON array of release-prs.mjs unchanged to decideBump', () => {
		const decide = step('Decide whether to release this version');
		expect(decide).toContain('LABELS_JSON=$(TOKEN="$FORGEJO_TOKEN" node scripts/release-prs.mjs "$LAST_TAG")');
		expect(decide).toContain('node scripts/release-decision.mjs bump "$VERSION" "$LAST_TAG" "$LABELS_JSON"');
	});

	it('never joins or splits the label names on commas (PLA-67 M2)', () => {
		expect(workflow, 'label names must never be joined on commas').not.toContain('join(",")');
		expect(workflow, 'label names must never be split on commas').not.toContain('split(",")');
	});

	it('keeps the workflow token behaviour of the checkout explicit', () => {
		const checkout = step('- uses: actions/checkout@v4');
		expect(checkout).toContain('persist-credentials: false');
		expect(checkout).toContain('fetch-depth: 0');
	});

	it('ends with a newline', () => {
		expect(workflow.endsWith('\n'), 'release.yml must end with a newline').toBe(true);
	});
});

it('skips all downstream release steps and the final unlock after a successful race recovery', () => {
	const steps = workflow.split(/^ {6}- /m);
	for (const marker of [
		'name: Wait for the checks of the version commit',
		'name: Check out the version commit',
		'uses: actions/cache@v4',
		'name: Install dependencies',
		'name: Prepare the release description',
		'name: Build, lint and test',
		'name: Verify release files',
		'name: Create Forgejo tag and release and upload the files',
		'name: Create GitHub release and upload the files',
		'name: Verify published version on both targets',
		'name: Refresh main after publication',
		'name: Release publisher lock',
	]) {
		const step = steps.find((block) => block.startsWith(marker + '\n'));
		expect(step, marker).toMatch(/^ {8}if: .*steps\.bump\.outputs\.retry != 'true'/m);
	}
});

it('does not inject writer credentials into ordinary install, notes or build steps', () => {
	const steps = workflow.split(/^ {6}- /m);
	for (const marker of ['Install dependencies', 'Prepare the release description', 'Build, lint and test']) {
		const step = steps.find((block) => block.startsWith(`name: ${marker}\n`));
		expect(step, marker).toBeDefined();
		expect(step, marker).not.toMatch(/RELEASE_TOKEN|MIRROR_GITHUB_TOKEN|^ {8}env:/m);
	}
});
