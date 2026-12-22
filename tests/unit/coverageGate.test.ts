import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ES module without types (a CI script)
import { COMMENT_MARKER as RAW_MARKER, EXCEPTION_MARKER as RAW_EXCEPTION_MARKER, GROUPS as RAW_GROUPS, aggregate as RAW_AGGREGATE, buildComment as RAW_BUILD, coverageConfigBlock as RAW_CONFIG, evaluate as RAW_EVALUATE, globMatcher as RAW_MATCHER, measurementTool as RAW_TOOL, parseExceptionComments as RAW_PARSE, reportPath as RAW_PATH, treeGroupFiles as RAW_TREE, treeSrcFiles as RAW_SRC } from '../../scripts/ci/coverage-gate.mjs';

type Group = { id: string; label: string; glob: string };
type Counts = { covered: number; total: number; present: Set<string>; uncounted: number };
type ExceptionRecord = { id: number; pr: number; head: string; base: string; group: string; maxPp: number; reason: string };
type Comment = { id: number; user: { login: string | null } | null; body: string; created_at: string; updated_at: string };
type Input = {
	pr: number;
	headSha: string;
	baseSha: string;
	baseCommit: string;
	currentCommit: string;
	base: Record<string, unknown> | null;
	current: Record<string, unknown> | null;
	baseRoot: string;
	currentRoot: string;
	currentMain: string;
	baseTool: string | null;
	currentTool: string | null;
	comments: Comment[] | null;
};
type Row = { group: Group; baseCounts: Counts | null; currentCounts: Counts | null; deltaPp: number | null; exception: ExceptionRecord | null; notes: string[] };
type Verdict = { ok: boolean; problems: string[]; rows: Row[]; exceptions: { accepted: ExceptionRecord[]; rejected: { id: number | null; reason: string }[] }; context: Record<string, string | number | null> };

const COMMENT_MARKER = RAW_MARKER as string;
const EXCEPTION_MARKER = RAW_EXCEPTION_MARKER as string;
const GROUPS = RAW_GROUPS as Group[];
const aggregate = RAW_AGGREGATE as (summary: Record<string, unknown>, group: Group) => Counts;
const buildComment = RAW_BUILD as (result: Verdict) => string;
const evaluate = RAW_EVALUATE as (input: Input) => Verdict;
const globMatcher = RAW_MATCHER as (glob: string) => (path: string) => boolean;
const measurementTool = RAW_TOOL as (root: string) => string | null;
const parseExceptionComments = RAW_PARSE as (comments: Comment[]) => { accepted: ExceptionRecord[]; rejected: { id: number | null; reason: string }[] };
const reportPath = RAW_PATH as (path: string) => string;
const treeGroupFiles = RAW_TREE as (root: string, group: Group) => string[];
const treeSrcFiles = RAW_SRC as (root: string) => string[];
const coverageConfigBlock = RAW_CONFIG as (text: string) => string | null;

const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const STALE = 'c'.repeat(40);
const MEASURED = 'd'.repeat(40);
const TOOL = 'vitest 4.1.12 + @vitest/coverage-v8 4.1.12';

/** A summary whose group counters are exact; every src file of the tree is listed (report completeness). */
const summary = (totals: Record<string, [number, number]>): Record<string, unknown> => {
	const json: Record<string, unknown> = { total: {} };
	const inGroup = new Set<string>();
	for (const group of GROUPS) {
		const [covered, total] = totals[group.id] ?? [0, 0];
		const files = treeGroupFiles('.', group);
		expect(files.length, `the tree must have files of the group ${group.id}`).toBeGreaterThan(0);
		files.forEach((file, index) => {
			json[file] = { lines: { covered: index === 0 ? covered : 0, total: index === 0 ? total : 0 } };
			inGroup.add(file);
		});
	}
	for (const file of treeSrcFiles('.')) {
		if (!inGroup.has(file)) json[file] = { lines: { covered: 0, total: 0 } };
	}
	return json;
};

const defaults = (): Input => ({
	pr: 87,
	headSha: HEAD,
	baseSha: BASE,
	baseCommit: BASE,
	currentCommit: MEASURED,
	currentMain: BASE,
	base: summary({ planner: [570, 577], mapping: [601, 604], http: [93, 93] }),
	current: summary({ planner: [569, 577], mapping: [601, 604], http: [93, 93] }),
	baseRoot: '.',
	currentRoot: '.',
	baseTool: TOOL,
	currentTool: TOOL,
	comments: [],
});

const verdict = (overrides: Partial<Input> = {}): Verdict => evaluate({ ...defaults(), ...overrides });

const exception = (
	overrides: Partial<Record<'pr' | 'head' | 'base' | 'group', string | number>> & { author?: string; edited?: boolean; omit?: string } = {},
): Comment => {
	const fields = [
		`pr: ${overrides.pr ?? 87}`,
		`head: ${overrides.head ?? HEAD}`,
		`base: ${overrides.base ?? BASE}`,
		`group: ${overrides.group ?? 'planner'}`,
		'max-regression: 1.5',
		overrides.omit === 'reason' ? '' : 'reason: agreed for this pull request',
	].filter((line) => line !== '');
	return {
		id: 42,
		user: { login: overrides.author ?? 'martin' },
		body: `${EXCEPTION_MARKER}\n${fields.join('\n')}`,
		created_at: '2026-12-21T10:00:00Z',
		updated_at: overrides.edited ? '2026-12-21T11:00:00Z' : '2026-12-21T10:00:00Z',
	};
};

describe('the group globs of the gate are the thresholds of vitest.config.ts', () => {
	it('names exactly the three globs of the coverage thresholds', () => {
		const config = readFileSync(new URL('../../vitest.config.ts', import.meta.url), 'utf8');
		const thresholds = [...config.matchAll(/'([^']+)': \{ lines: 90 \}/g)].map((match) => match[1]);
		expect(thresholds).toHaveLength(3);
		expect(GROUPS.map((group) => group.glob).sort()).toEqual([...thresholds].sort());
	});
});

describe('report paths and group globs', () => {
	it('cuts everything in front of src/ so absolute report keys match the tree', () => {
		expect(reportPath('/work/checkout/src/api/http.ts')).toBe('src/api/http.ts');
		expect(reportPath('src/api/http.ts')).toBe('src/api/http.ts');
		expect(reportPath('./src/api/http.ts')).toBe('src/api/http.ts');
	});

	it('spans directories with ** and keeps * inside one segment', () => {
		const mapping = globMatcher('src/mapping/**');
		expect(mapping('src/mapping/links.ts')).toBe(true);
		expect(mapping('src/mapping/nested/deep.ts')).toBe(true);
		expect(mapping('src/mapping.ts')).toBe(false);
		const planner = globMatcher('src/sync/{plan*,scopePlan,decide,placement,locate,treeIndex}.ts');
		expect(planner('src/sync/planner.ts')).toBe(true);
		expect(planner('src/sync/scopePlan.ts')).toBe(true);
		expect(planner('src/sync/executor.ts')).toBe(false);
	});

	it('aggregates only the files of the group', () => {
		const summaryJson = {
			total: {},
			'src/api/http.ts': { lines: { covered: 59, total: 59 } },
			'src/api/errorDetail.ts': { lines: { covered: 34, total: 34 } },
			'src/ui/statusBar.ts': { lines: { covered: 1, total: 100 } },
		};
		const counts = aggregate(summaryJson, GROUPS[2]);
		expect(counts).toMatchObject({ covered: 93, total: 93 });
		expect(counts.present.size).toBe(2);
	});
});

describe('the regression rule: exact counters, 0.5 pp unrounded', () => {
	it('passes a small regression (one line in the planner group)', () => {
		const result = verdict();
		expect(result.ok).toBe(true);
		const planner = result.rows.find((row) => row.group.id === 'planner');
		expect(planner?.deltaPp).toBeCloseTo(-0.17, 2);
	});

	it('passes exactly 0.5 pp and blocks just above it', () => {
		// 570/577 -> 568/577 is 0.35 pp (allowed), 567/577 is 0.52 pp (blocks).
		expect(verdict({ current: summary({ planner: [568, 577], mapping: [601, 604], http: [93, 93] }) }).ok).toBe(true);
		const blocked = verdict({ current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }) });
		expect(blocked.ok).toBe(false);
		expect(blocked.problems.join('\n')).toContain('exceeds 0.5 pp');
		// Exactly 0.5 pp on 1 000 lines (98.5 % -> 98.0 %) passes unrounded; 0.6 pp blocks.
		const same = { mapping: [601, 604], http: [93, 93] };
		expect(verdict({ base: summary({ planner: [985, 1000], ...same }), current: summary({ planner: [980, 1000], ...same }) }).ok).toBe(true);
		const justAbove = verdict({ base: summary({ planner: [985, 1000], ...same }), current: summary({ planner: [979, 1000], ...same }) });
		expect(justAbove.ok).toBe(false);
		expect(justAbove.problems.join('\n')).toContain('exceeds 0.5 pp');
	});

	it('has no tolerance in the small HTTP group: one line of 93 blocks', () => {
		const result = verdict({ current: summary({ planner: [570, 577], mapping: [601, 604], http: [92, 93] }) });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('exceeds 0.5 pp');
	});

	it('allows three of 604 mapping lines (0.50 pp) and blocks four', () => {
		expect(verdict({ current: summary({ planner: [570, 577], mapping: [598, 604], http: [93, 93] }) }).ok).toBe(true);
		const blocked = verdict({ current: summary({ planner: [570, 577], mapping: [597, 604], http: [93, 93] }) });
		expect(blocked.ok).toBe(false);
		expect(blocked.problems.join('\n')).toContain('Mapping');
	});

	it('shows every regression in the comment, also a permitted one', () => {
		const comment = buildComment(verdict());
		expect(comment).toContain(COMMENT_MARKER);
		expect(comment).toContain('| Planner family | 98.79 % (570/577) | 98.61 % (569/577) | -0.17 | — |');
		expect(comment).toContain('Verdict: PASS');
	});
});

describe('90 % lines per group stay mandatory', () => {
	it('blocks a group below 90 % even with an exception for the regression', () => {
		const result = verdict({
			current: summary({ planner: [570, 577], mapping: [543, 604], http: [93, 93] }),
			comments: [exception({ group: 'mapping' })],
		});
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('below the mandatory 90 %');
	});
});

describe('the exception of martin: correct author, commit and group', () => {
	it('accepts a valid exception and passes with it', () => {
		const result = verdict({
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [exception()],
		});
		expect(result.ok).toBe(true);
		expect(result.exceptions.accepted).toHaveLength(1);
		expect(buildComment(result)).toContain('Exception #42 accepted for group planner');
	});

	it('refuses an exception whose maximum regression is not a positive number of percentage points', () => {
		// 1e999 parses as Infinity: without this check a single comment would allow every regression.
		const infinite = { ...exception(), body: exception().body.replace('max-regression: 1.5', 'max-regression: 1e999') };
		const result = verdict({
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [infinite],
		});
		expect(result.ok).toBe(false);
		expect(result.exceptions.rejected[0].reason).toBe('max-regression is not a positive number of percentage points');
	});

	it('refuses an exception whose maximum regression is too small', () => {
		const small = { ...exception(), body: exception().body.replace('max-regression: 1.5', 'max-regression: 0.1') };
		const blocked = verdict({
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [small],
		});
		expect(blocked.ok).toBe(false);
		expect(blocked.problems.join('\n')).toContain('granted maximum: 0.1');
	});

	it('refuses a foreign author', () => {
		const result = verdict({
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [exception({ author: 'agent-farnsworth' })],
		});
		expect(result.ok).toBe(false);
		expect(result.exceptions.rejected[0].reason).toContain('is not martin');
	});

	it('refuses a comment that was edited after it was granted', () => {
		const parsed = parseExceptionComments([exception({ edited: true })]);
		expect(parsed.accepted).toHaveLength(0);
		expect(parsed.rejected[0].reason).toBe('edited after it was granted');
	});

	it('refuses an exception from another commit, base or pull request', () => {
		const staleHead = verdict({
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [exception({ head: STALE })],
		});
		expect(staleHead.ok).toBe(false);
		expect(staleHead.exceptions.rejected[0].reason).toContain('granted for head');

		const otherBase = verdict({
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [exception({ base: STALE })],
		});
		expect(otherBase.ok).toBe(false);
		expect(otherBase.exceptions.rejected[0].reason).toContain('granted for base');

		const otherPr = verdict({
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [exception({ pr: 99 })],
		});
		expect(otherPr.ok).toBe(false);
		expect(otherPr.exceptions.rejected[0].reason).toContain('granted for pull request #99');
	});

	it('refuses an exception that was granted for another group', () => {
		// The exception of one group must not cover the regression of another group.
		const result = verdict({
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [exception({ group: 'mapping' })],
		});
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('exceeds 0.5 pp without an exception from martin');
	});

	it('refuses incomplete or unusable exception comments', () => {
		expect(parseExceptionComments([exception({ omit: 'reason' })])).toMatchObject({
			accepted: [],
			rejected: [{ reason: 'missing field(s): reason' }],
		});
		expect(parseExceptionComments([exception({ group: 'everything' })])).toMatchObject({
			accepted: [],
			rejected: [{ reason: 'unknown group "everything"' }],
		});
		const notSha = { ...exception(), body: exception().body.replace(HEAD, 'a'.repeat(39)) };
		expect(parseExceptionComments([notSha])).toMatchObject({
			accepted: [],
			rejected: [{ reason: 'head and base must be full 40-character commit ids' }],
		});
		// A comment without the marker is not an exception at all.
		expect(parseExceptionComments([{ id: 1, body: 'please let this pass', user: { login: 'martin' }, created_at: '', updated_at: '' }])).toMatchObject({ accepted: [] });
	});
});

describe('fail closed: uncertain measurements keep the block', () => {
	it('blocks without comment data, without a summary and without tooling', () => {
		expect(verdict({ comments: null }).ok).toBe(false);
		expect(verdict({ base: null }).problems.join('\n')).toContain('no coverage summary for the current main baseline');
		expect(verdict({ current: null }).problems.join('\n')).toContain('no coverage summary for the merge state');
		expect(verdict({ baseTool: null }).problems.join('\n')).toContain('baseline tree has no vitest coverage tooling');
		expect(verdict({ currentTool: null }).problems.join('\n')).toContain('merge state tree has no vitest coverage tooling');
	});

	it('blocks unclear identity and a measurement that is not against the current tip of main', () => {
		expect(verdict({ headSha: 'deadbeef' }).ok).toBe(false);
		expect(verdict({ currentCommit: 'not-a-sha' }).problems.join('\n')).toContain('measured merge state has no commit id');
		expect(verdict({ baseCommit: 'e'.repeat(40) }).problems.join('\n')).toContain('tip of main');
		expect(verdict({ currentMain: 'a'.repeat(40) }).problems.join('\n')).toContain('tip of main moved after the measurement');
		expect(verdict({ currentMain: undefined as unknown as string }).problems.join('\n')).toContain('no current tip of main');
		expect(verdict({ pr: Number.NaN }).ok).toBe(false);
	});

	it('blocks a run whose pull request base is not a full commit id', () => {
		const short = 'b'.repeat(39);
		const result = verdict({ baseSha: short });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain(`base "${short}" is not a full commit id`);
	});

	it('blocks a run whose measured baseline has no commit id', () => {
		// The measurement hands the measured commits over in the provenance file; when it failed, the decision
		// has no baseline identity and must not decide (fail-closed).
		const result = verdict({ baseCommit: '' });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('measured baseline has no commit id');
	});

	it('blocks when the report lacks a group file or names a file outside the tree', () => {
		const complete = summary({ planner: [570, 577], mapping: [601, 604], http: [93, 93] });
		const plannerFiles = treeGroupFiles('.', GROUPS[0]);
		const incomplete: Record<string, unknown> = { ...complete };
		delete incomplete[plannerFiles[0]];
		const hidden = verdict({ current: incomplete });
		expect(hidden.ok).toBe(false);
		expect(hidden.problems.join('\n')).toContain('report has no counters for');

		const stray = verdict({ current: { ...complete, 'src/sync/planGone.ts': { lines: { covered: 1, total: 1 } } } });
		expect(stray.ok).toBe(false);
		expect(stray.problems.join('\n')).toContain('not in the tree');
	});

	it('blocks a group file that the report names without line counters', () => {
		// A summary entry without counters is not a measurement: without this check the file would silently
		// drop out of the group totals and the percentages would be computed over a shortened group.
		const broken = summary({ planner: [570, 577], mapping: [601, 604], http: [93, 93] });
		const rest = treeGroupFiles('.', GROUPS[0]).slice(1);
		expect(rest.length, 'the planner group needs a second file for this test').toBeGreaterThan(0);
		broken[rest[rest.length - 1]] = {};
		const result = verdict({ current: broken });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('merge state report has 1 file(s) without line counters');
	});

	it('blocks a report that is not an image of the whole src tree', () => {
		// A summary that silently drops a file outside the three groups is not the measured tree: the gate
		// checks the structure of the report, not only the group counters (PLA-94 W2, PLA-95).
		const image = summary({ planner: [570, 577], mapping: [601, 604], http: [93, 93] });
		const outside = treeSrcFiles('.').find((file) => !GROUPS.some((group) => globMatcher(group.glob)(file)));
		expect(outside, 'the tree needs a src file outside the groups for this test').toBeDefined();
		delete image[outside as string];
		const result = verdict({ current: image });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('has no entry for');
	});

	it('blocks a group without lines', () => {
		const empty = summary({ planner: [570, 577], mapping: [601, 604], http: [93, 93] });
		for (const file of treeGroupFiles('.', GROUPS[2])) {
			empty[file] = { lines: { covered: 0, total: 0 } };
		}
		const result = verdict({ current: empty });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('a group without lines is no measurement');
	});
});

describe('the trust basis of the measurement (PLA-94 W2, PLA-95 M1/M2)', () => {
	it('blocks a report that names one group path twice (ambiguous identity)', () => {
		// src/src/sync/planner.ts normalizes onto the same group path as the real file: the counters of both
		// entries would add up and shift the quotient (PLA-94 W2).
		const doubled = summary({ planner: [570, 577], mapping: [601, 604], http: [93, 93] });
		doubled['src/src/sync/planner.ts'] = { lines: { covered: 5, total: 5 } };
		const result = verdict({ current: doubled });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('more than once (ambiguous identity)');
	});

	it('blocks impossible line counters', () => {
		const inflated = summary({ planner: [570, 577], mapping: [601, 604], http: [93, 93] });
		const file = treeGroupFiles('.', GROUPS[0])[0];
		inflated[file] = { lines: { covered: 9, total: 3 } };
		const result = verdict({ current: inflated });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('impossible line counters');
	});

	it('blocks a merge state that measures with another vitest coverage configuration', () => {
		// The reporter, the include list and the provider decide what the summary can even say (PLA-95 M1).
		const result = verdict({ currentRoot: 'tests/fixtures/gate-config-changed' });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('vitest coverage configuration of the merge state differs');
	});

	it('blocks a merge state that measures with other tooling than the baseline', () => {
		const result = verdict({ currentTool: 'vitest 5 + @vitest/coverage-v8 5' });
		expect(result.ok).toBe(false);
		expect(result.problems.join('\n')).toContain('other tooling than the baseline');
	});

	it('binds the exception to the measured baseline, not to the event base', () => {
		// Martin copies the measured baseline out of the verdict comment; a moved base discards the exception.
		const moved = 'e'.repeat(40);
		const result = verdict({
			baseCommit: moved,
			currentMain: moved,
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [exception({ base: BASE })],
		});
		expect(result.ok).toBe(false);
		expect(result.exceptions.rejected[0].reason).toContain('this run measured');
	});

	it('reads the vitest coverage block of a config and ignores comments and spacing', () => {
		const block = coverageConfigBlock('export default { test: { coverage: { provider: "v8", include: ["src/**"] } } };');
		expect(block).toBe('{provider:"v8",include:["src/**"]}');
		expect(coverageConfigBlock('export default { test: { include: [] } };')).toBeNull();
		expect(coverageConfigBlock('test: {\n\t\tcoverage: { provider: "v8" }, // the reporter\n\t}')).toBe(
			coverageConfigBlock('test: { coverage: {provider:\'v8\'} }'),
		);
	});
});

describe('the comment is the protocol', () => {
	it('carries the marker, the identity and never the exception marker', () => {
		const comment = buildComment(verdict());
		expect(comment.startsWith(COMMENT_MARKER)).toBe(true);
		expect(comment).toContain('head `' + HEAD + '`');
		expect(comment).toContain('Measurement tooling: baseline vitest 4.1.12');
		expect(comment).not.toContain(EXCEPTION_MARKER);
	});

	it('names blocked verdicts with their problems', () => {
		const comment = buildComment(verdict({ current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }) }));
		expect(comment).toContain('**Verdict: BLOCKED**');
		expect(comment).toContain('Blocks:');
	});

	it('names every rejected exception with its reason', () => {
		// A rejected exception (foreign author, edited, stale) must explain itself in the comment: the
		// rejection reason appears nowhere else, but the comment is the protocol of the gate.
		const comment = buildComment(verdict({
			current: summary({ planner: [567, 577], mapping: [601, 604], http: [93, 93] }),
			comments: [exception({ author: 'agent-farnsworth' })],
		}));
		expect(comment).toContain('Exception #42 not accepted: author "agent-farnsworth" is not martin');
	});

	it('names the measured baseline an exception comment must cite as its base', () => {
		// Martin copies the base field out of the verdict comment: if the comment cited the event base
		// instead of the measured baseline, every exception after a base movement would be silently rejected.
		const moved = 'f'.repeat(40);
		const comment = buildComment(verdict({ baseSha: moved }));
		expect(comment).toContain('base: ' + BASE);
		expect(comment).toContain('(the measured baseline)');
		expect(comment).not.toContain('base: ' + moved);
	});

	it('explains that an exception comment alone does not re-run the gate', () => {
		// The exception comment is data: without the poke instruction a granted exception could never be
		// applied, because nothing would re-evaluate the pull request.
		const comment = buildComment(verdict());
		expect(comment).toContain('data, not a trigger');
		expect(comment).toContain('re-evaluate');
	});
});

describe('the installed tooling of a tree', () => {
	it('is measured from the node_modules of that tree', () => {
		expect(measurementTool('.')).toBe(TOOL);
		expect(measurementTool('/does/not/exist')).toBeNull();
	});
});