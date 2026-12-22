// The coverage gate of ONC-38 (docs/architecture.md §13, "Coverage regression gate"): compares the exact line
// counters of the three module groups between the current main (baseline) and the merge state of a pull request,
// and decides pass or block. Pattern: scripts/check-pr-release.mjs – a pure decision module with offline unit
// tests (tests/unit/coverageGate.test.ts), called by .forgejo/workflows/coverage-gate.yml.
//
// Rules (coverage gate of PLA-90, architecture review PLA-96, reviews PLA-94/PLA-95):
// - Group values are the exact counters covered/total lines of coverage-summary.json (json-summary reporter),
//   aggregated over the group's files; only the display rounds.
// - A regression over 0.5 percentage points (unrounded, strictly greater) blocks without an exception.
// - 90 % lines stay mandatory for every group, even with an exception.
// - Every regression – also a permitted one – appears in the verdict comment, so small drops stay visible.
// - An exception is a pull request comment from martin with the marker <!-- coverage-gate:exception --> that is
//   bound to pull request, head commit, the measured baseline, group and a maximum regression in percentage
//   points. A foreign author, an edited comment, another commit or group, a missing field or unreadable comment
//   data all keep the block (fail-closed).
// - Missing or unusable measurements block as well: no summary, no counters, counters that cannot be a
//   measurement (0 > covered > total), a report that is not an image of the tree's src/, one path named twice,
//   a vitest coverage configuration that differs from the baseline's, tooling that differs from the baseline's,
//   a main that moved after the measurement, incomplete commit identity (fail-closed).
//
// Usage:
//   node scripts/ci/coverage-gate.mjs --pr <n> --head <sha> --base <sha> --base-commit <sha> \
//     --current-commit <sha> --current-main <sha> [--tooling-base <s> --tooling-current <s>] \
//     --base-summary <file> --base-root <dir> --current-summary <file> --current-root <dir> \
//     --comments <file> --out-comment <file>
// Exits 1 with the problems on stderr when the gate blocks, exits 0 when it passes.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The three groups of docs/architecture.md §13; the globs are the ones of vitest.config.ts coverage.thresholds. */
export const GROUPS = [
	{ id: 'planner', label: 'Planner family', glob: 'src/sync/{plan*,scopePlan,decide,placement,locate,treeIndex}.ts' },
	{ id: 'mapping', label: 'Mapping', glob: 'src/mapping/**' },
	{ id: 'http', label: 'HTTP error mapping', glob: 'src/api/{http,errorDetail}.ts' },
];

/** A regression over 0.5 percentage points blocks; 90 % lines are mandatory for every group. */
export const TOLERANCE = { numerator: 1, denominator: 200 }; // 0.5 % = 1/200, compared exactly with integers
export const FLOOR_PERCENT = 90;
export const EXCEPTION_AUTHOR = 'martin';
export const EXCEPTION_MARKER = '<!-- coverage-gate:exception -->';
export const COMMENT_MARKER = '<!-- coverage-gate -->';
const EXCEPTION_FIELDS = ['pr', 'head', 'base', 'group', 'max-regression', 'reason'];
const SHA = /^[0-9a-f]{40}$/;

/** Expands `{a,b,c}` alternations (one level, as used by the group globs). */
function expandBraces(pattern) {
	const match = pattern.match(/\{([^{}]*)\}/);
	if (match === null) return [pattern];
	const expanded = [];
	for (const option of match[1].split(',')) {
		expanded.push(...expandBraces(pattern.slice(0, match.index) + option + pattern.slice(match.index + match[0].length)));
	}
	return expanded;
}

/** A matcher for one group glob: `**` spans directories, `*` and `?` stay inside a path segment. */
export function globMatcher(glob) {
	const patterns = expandBraces(glob).map((pattern) => {
		const parts = pattern.split(/(\*\*|\*|\?)/).filter((part) => part !== '');
		let source = '^';
		for (const part of parts) {
			if (part === '**') source += '.*';
			else if (part === '*') source += '[^/]*';
			else if (part === '?') source += '[^/]';
			else source += part.replace(/[.+^${}()|[\]\\]/g, '\\$&');
		}
		return new RegExp(`${source}$`);
	});
	return (path) => patterns.some((pattern) => pattern.test(path));
}

/**
 * Coverage report keys may be absolute; the gate compares paths relative to the project root, so everything in
 * front of the innermost `src/` is dropped (`/work/src/api/http.ts` → `src/api/http.ts`). Report keys that
 * normalize to the same path are a duplicate identity and block (see `aggregate`).
 */
export function reportPath(path) {
	const posix = String(path).replaceAll('\\', '/');
	const at = posix.lastIndexOf('/src/');
	if (at !== -1) return posix.slice(at + 1);
	return posix.startsWith('src/') ? posix : posix.replace(/^\.\//, '');
}

/**
 * Exact line counters of one group from a coverage-summary.json object: `{ covered, total, present, uncounted,
 * duplicates, bad }`, where `present` are the report paths of that group. An entry without a `lines` object is
 * not a measurement (uncounted); impossible counters and one path named twice are findings (bad/duplicates).
 */
export function aggregate(summary, group) {
	const matcher = globMatcher(group.glob);
	const present = new Set();
	const rawKeys = new Map();
	let covered = 0;
	let total = 0;
	let uncounted = 0;
	const bad = [];
	for (const [key, entry] of Object.entries(summary ?? {})) {
		if (key === 'total') continue;
		const path = reportPath(key);
		if (!matcher(path)) continue;
		const keys = rawKeys.get(path) ?? [];
		keys.push(String(key));
		rawKeys.set(path, keys);
		present.add(path);
		const lines = entry?.lines;
		if (lines === undefined || !Number.isFinite(lines.covered) || !Number.isFinite(lines.total)) {
			uncounted += 1;
			continue;
		}
		if (lines.covered < 0 || lines.total < 0 || lines.covered > lines.total) {
			bad.push(`has impossible line counters for ${path} (${lines.covered}/${lines.total})`);
			continue;
		}
		covered += lines.covered;
		total += lines.total;
	}
	const duplicates = [...rawKeys].filter(([, keys]) => keys.length > 1).map(([path]) => path);
	return { covered, total, present, uncounted, duplicates, bad };
}

/** The `src/...` files of a checked-out tree, as report paths (`src/...`). */
export function treeSrcFiles(root) {
	const prefix = String(root ?? '').replace(/\/+$/, '');
	const src = join(prefix, 'src');
	if (!existsSync(src)) return [];
	const files = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) walk(path);
			else files.push(relative(prefix === '' ? '.' : prefix, path).replaceAll('\\', '/'));
		}
	};
	walk(src);
	return files.sort();
}

/** The group's files in a checked-out tree, as `src/...` paths (the tree side of the report completeness check). */
export function treeGroupFiles(root, group) {
	return treeSrcFiles(root).filter(globMatcher(group.glob));
}

/**
 * The whitespace- and comment-normalized `coverage: { ... }` block of a vitest config text, or null when the
 * config carries no readable coverage block. The gate compares the two blocks of baseline and merge state: the
 * reporter, the include list and the provider decide what the summary can even say, so a pull request that
 * redefines them removes the trust basis of the measurement.
 */
export function coverageConfigBlock(text) {
	if (typeof text !== 'string') return null;
	const stripped = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
	const at = stripped.search(/\bcoverage:\s*\{/);
	if (at === -1) return null;
	const open = stripped.indexOf('{', at);
	let depth = 0;
	for (let i = open; i < stripped.length; i += 1) {
		if (stripped[i] === '{') depth += 1;
		else if (stripped[i] === '}') {
			depth -= 1;
			if (depth === 0) {
				return stripped
					.slice(open, i + 1)
					.replace(/\s+/g, ' ')
					.replace(/\s*([{}:,])\s*/g, '$1')
					.replace(/'/g, '"')
					.trim();
			}
		}
	}
	return null;
}

/** Shortens data that comes from comments or file names before it goes into the verdict comment. */
function quoted(value) {
	return String(value).replace(/[\r\n|`]+/g, ' ').slice(0, 120);
}

/**
 * Reads the exception comments of the pull request. A comment counts only with the exact marker; everything
 * required must be there: author martin, no edit after granting, PR, head, base, group, max-regression, reason.
 * Returns `{ accepted, rejected }`, the rejected ones with the reason why they do not count.
 */
export function parseExceptionComments(comments) {
	const accepted = [];
	const rejected = [];
	for (const comment of comments ?? []) {
		const body = typeof comment?.body === 'string' ? comment.body : '';
		if (!body.includes(EXCEPTION_MARKER)) continue; // ordinary comments are never exception requests
		const id = comment?.id ?? null;
		const author = comment?.user?.login ?? null;
		if (author !== EXCEPTION_AUTHOR) {
			rejected.push({ id, reason: `author "${quoted(author)}" is not ${EXCEPTION_AUTHOR}` });
			continue;
		}
		if (comment?.created_at && comment?.updated_at && comment.created_at !== comment.updated_at) {
			rejected.push({ id, reason: 'edited after it was granted' });
			continue;
		}
		const values = {};
		for (const line of body.split(/\r?\n/)) {
			const field = line.match(/^([a-z][a-z-]*):\s*(\S.*?)\s*$/);
			if (field !== null) values[field[1]] = field[2];
		}
		const missing = EXCEPTION_FIELDS.filter((name) => values[name] === undefined || values[name] === '');
		if (missing.length > 0) {
			rejected.push({ id, reason: `missing field(s): ${missing.join(', ')}` });
			continue;
		}
		const maxPp = Number(values['max-regression']);
		if (!Number.isFinite(maxPp) || maxPp <= 0) {
			rejected.push({ id, reason: 'max-regression is not a positive number of percentage points' });
			continue;
		}
		if (!SHA.test(values.head) || !SHA.test(values.base)) {
			rejected.push({ id, reason: 'head and base must be full 40-character commit ids' });
			continue;
		}
		if (!GROUPS.some((group) => group.id === values.group)) {
			rejected.push({ id, reason: `unknown group "${quoted(values.group)}"` });
			continue;
		}
		accepted.push({
			id,
			pr: Number(values.pr),
			head: values.head,
			base: values.base,
			group: values.group,
			maxPp,
			reason: quoted(values.reason),
		});
	}
	return { accepted, rejected };
}

/**
 * The decision. All inputs are already-read data: the two coverage-summary.json objects (or null), the two
 * checked-out trees, the commit ids of the run, the current tip of main, the installed measurement tools and the
 * pull request comments (or null when they could not be read). Returns `{ ok, problems, rows, exceptions,
 * context }`; `problems` non-empty means the gate blocks.
 */
export function evaluate(input) {
	const { pr, headSha, baseSha, baseCommit, currentCommit, currentMain, base, current, baseRoot, currentRoot, baseTool, currentTool, comments } = input;
	const problems = [];

	// Identity of the run: incomplete or inconsistent commit data is not a reliable status source.
	if (!Number.isInteger(pr) || pr < 1) problems.push(`unclear run identity: pull request number "${quoted(pr)}" is not a number`);
	if (!SHA.test(String(headSha))) problems.push(`unclear run identity: head "${quoted(headSha)}" is not a full commit id`);
	if (!SHA.test(String(baseSha))) problems.push(`unclear run identity: base "${quoted(baseSha)}" is not a full commit id`);
	if (!SHA.test(String(baseCommit))) problems.push(`unclear status source: the measured baseline has no commit id ("${quoted(baseCommit)}")`);
	if (!SHA.test(String(currentCommit))) problems.push(`unclear status source: the measured merge state has no commit id ("${quoted(currentCommit)}")`);

	// The baseline is the tip of main measured in this run (PLA-96): a main that moved afterwards is no longer
	// what the verdict talks about, and the run has no trust basis until it is re-poked (fail-closed, M2).
	if (!SHA.test(String(currentMain))) {
		problems.push(`unclear status source: this run has no current tip of main ("${quoted(currentMain)}")`);
	} else if (SHA.test(String(baseCommit)) && currentMain !== baseCommit) {
		problems.push(`the tip of main moved after the measurement (measured ${String(baseCommit).slice(0, 7)}, main is now ${String(currentMain).slice(0, 7)}) - no trust basis for this run`);
	}

	// The measurements themselves: no summary, no tooling, no comment data – all keep the block.
	if (base === null || base === undefined) problems.push('missing measurement: no coverage summary for the current main baseline');
	if (current === null || current === undefined) problems.push('missing measurement: no coverage summary for the merge state');
	if (!baseTool) problems.push('missing measurement: the baseline tree has no vitest coverage tooling (npm ci failed or main has no test:coverage)');
	if (!currentTool) problems.push('missing measurement: the merge state tree has no vitest coverage tooling (npm ci failed)');
	if (baseTool && currentTool && baseTool !== currentTool) {
		problems.push(`the merge state measures with other tooling than the baseline (${quoted(baseTool)} vs ${quoted(currentTool)}) - no trust basis for the comparison`);
	}
	if (comments === null || comments === undefined) {
		problems.push('unclear status source: no pull request comment data, exceptions cannot be verified');
	}

	// The measurement definition comes from the baseline; a merge state that measures with its own vitest
	// coverage block (reporters, include, provider) is not comparable and has no trust basis (M1, W2).
	const baseConfig = coverageConfigBlock(readConfig(baseRoot));
	const currentConfig = coverageConfigBlock(readConfig(currentRoot));
	if (baseConfig === null) problems.push('missing measurement: the baseline tree has no vitest coverage configuration');
	if (currentConfig === null) problems.push('missing measurement: the merge state tree has no vitest coverage configuration');
	if (baseConfig !== null && currentConfig !== null && baseConfig !== currentConfig) {
		problems.push('the vitest coverage configuration of the merge state differs from the baseline - no trust basis for the comparison');
	}

	// Exceptions: bound to this run's measured baseline, otherwise they stay rejected with their reason.
	const parsed = parseExceptionComments(comments);
	const usable = [];
	for (const exception of parsed.accepted) {
		if (exception.pr !== pr) parsed.rejected.push({ id: exception.id, reason: `granted for pull request #${exception.pr}, this run checks #${pr}` });
		else if (exception.head !== headSha) parsed.rejected.push({ id: exception.id, reason: `granted for head ${exception.head.slice(0, 7)}, this run measures ${String(headSha).slice(0, 7)}` });
		else if (exception.base !== baseCommit) parsed.rejected.push({ id: exception.id, reason: `granted for base ${exception.base.slice(0, 7)}, this run measured ${String(baseCommit).slice(0, 7)}` });
		else usable.push(exception);
	}

	const rows = GROUPS.map((group) => {
		const notes = [];
		const baseCounts = base !== null && base !== undefined ? aggregate(base, group) : null;
		const currentCounts = current !== null && current !== undefined ? aggregate(current, group) : null;
		let exception = null;
		let deltaPp = null;

		// Both trees must be fully present in their report – a shortened coverage.include would hide files, one
		// path twice would shift the quotient, impossible counters are no measurement.
		for (const [name, counts, root, summary] of [['baseline', baseCounts, baseRoot, base], ['merge state', currentCounts, currentRoot, current]]) {
			if (counts === null) continue;
			const expected = treeGroupFiles(root, group);
			for (const file of expected) {
				if (!counts.present.has(file)) notes.push(`${name} report has no counters for ${quoted(file)}`);
			}
			for (const file of counts.present) {
				if (!expected.includes(file)) notes.push(`${name} report names ${quoted(file)}, which is not in the tree`);
			}
			if (counts.uncounted > 0) notes.push(`${name} report has ${counts.uncounted} file(s) without line counters`);
			for (const path of counts.duplicates) notes.push(`${name} report names ${quoted(path)} more than once (ambiguous identity)`);
			for (const finding of counts.bad) notes.push(`${name} report ${finding}`);
			const reportPaths = reportSrcPaths(summary);
			const treePaths = treeSrcFiles(root);
			for (const file of treePaths) {
				if (!reportPaths.has(file)) notes.push(`${name} report has no entry for ${quoted(file)}`);
			}
			for (const path of reportPaths) {
				if (!treePaths.includes(path)) notes.push(`${name} report names ${quoted(path)}, which is not in the tree`);
			}
		}

		if (baseCounts !== null && currentCounts !== null) {
			if (baseCounts.total === 0 || currentCounts.total === 0) {
				notes.push('missing measurement: a group without lines is no measurement');
			} else {
				const { covered: baseCovered, total: baseTotal } = baseCounts;
				const { covered: currentCovered, total: currentTotal } = currentCounts;
				deltaPp = ((currentCovered / currentTotal) * 100) - ((baseCovered / baseTotal) * 100);

				// 90 % lines, exact integer comparison; no exception can lower this floor.
				if (currentCovered * 100 < currentTotal * FLOOR_PERCENT) {
					notes.push(`line coverage ${((currentCovered / currentTotal) * 100).toFixed(2)} % is below the mandatory ${FLOOR_PERCENT} %`);
				}

				// A regression over 0.5 pp: difference of the exact fractions compared as integers (0.5 % = 1/200),
				// so the boundary decides without rounding.
				const difference = baseCovered * currentTotal - currentCovered * baseTotal;
				if (difference > 0 && difference * TOLERANCE.denominator > baseTotal * currentTotal * TOLERANCE.numerator) {
					const regressionPp = (difference * 100) / (baseTotal * currentTotal);
					const covering = usable.filter((candidate) => candidate.group === group.id && regressionPp <= candidate.maxPp);
					if (covering.length === 0) {
						const maximum = usable.filter((candidate) => candidate.group === group.id).map((candidate) => candidate.maxPp);
						const detail = maximum.length > 0 ? ` (granted maximum: ${maximum.join(', ')} pp)` : '';
						notes.push(`regression of ${regressionPp.toFixed(2)} pp from the baseline exceeds 0.5 pp without an exception from ${EXCEPTION_AUTHOR}${detail}`);
					} else {
						exception = covering[covering.length - 1];
					}
				}
			}
		} else {
			notes.push('missing measurement: no line counters');
		}
		return { group, baseCounts, currentCounts, deltaPp, exception, notes };
	});

	for (const row of rows) problems.push(...row.notes.map((note) => `${row.group.label}: ${note}`));

	return {
		ok: problems.length === 0,
		problems,
		rows,
		exceptions: { accepted: usable, rejected: parsed.rejected },
		context: { pr, headSha, baseSha, baseCommit, currentCommit, currentMain, baseTool, currentTool },
	};
}

/** The normalized `src/...` paths a coverage report names (the tree side of the report completeness check). */
function reportSrcPaths(summary) {
	const paths = new Set();
	for (const key of Object.keys(summary ?? {})) {
		if (key === 'total') continue;
		const path = reportPath(key);
		if (path.startsWith('src/')) paths.add(path);
	}
	return paths;
}

function readConfig(root) {
	try {
		return readFileSync(join(String(root ?? ''), 'vitest.config.ts'), 'utf8');
	} catch {
		return null;
	}
}

/** The pull request comment: marker first (so the next run finds it), the table, then reasons and provenance. */
export function buildComment(result) {
	const lines = [COMMENT_MARKER, '', '## Coverage gate (ONC-38)', ''];
	lines.push('| Group | main baseline | merge state | Δ pp | Exception |');
	lines.push('|---|---|---|---|---|');
	for (const row of result.rows) {
		const pct = (counts) =>
			counts === null || counts.total === 0 ? 'no measurement' : `${((counts.covered / counts.total) * 100).toFixed(2)} % (${counts.covered}/${counts.total})`;
		const delta = row.deltaPp === null ? '—' : `${row.deltaPp >= 0 ? '+' : ''}${row.deltaPp.toFixed(2)}`;
		const withException = row.exception === null ? '—' : `#${row.exception.id}`;
		lines.push(`| ${row.group.label} | ${pct(row.baseCounts)} | ${pct(row.currentCounts)} | ${delta} | ${withException} |`);
	}
	lines.push('');
	lines.push(`**Verdict: ${result.ok ? 'PASS' : 'BLOCKED'}** with 90 % lines per group and a regression of at most 0.5 pp unrounded (docs/architecture.md §13).`);
	const { pr, headSha, baseSha, baseCommit, currentCommit, currentMain, baseTool, currentTool } = result.context;
	lines.push('');
	lines.push(`Pull request #${quoted(pr)}: head \`${quoted(headSha)}\`, base \`${quoted(baseSha)}\`, measured baseline \`${quoted(baseCommit)}\`, measured merge state \`${quoted(currentCommit)}\` (tip of main was \`${quoted(currentMain)}\`).`);
	lines.push(`Measurement tooling: baseline ${quoted(baseTool)}, merge state ${quoted(currentTool)}.`);
	lines.push(`An exception comment must cite exactly: \`pr: ${quoted(pr)}\`, \`head: ${quoted(headSha)}\`, \`base: ${quoted(baseCommit)}\` (the measured baseline), \`group\`, \`max-regression\` and \`reason\`, and carry the exception marker of docs/architecture.md §13.`);
	lines.push('The exception comment is data, not a trigger: re-evaluate by changing a label on the pull request, re-running this check or reopening the pull request (docs/architecture.md §13).');
	for (const exception of result.exceptions.accepted) {
		lines.push(`- Exception #${exception.id} accepted for group ${exception.group}: maximum ${exception.maxPp} pp — ${exception.reason}`);
	}
	for (const { id, reason } of result.exceptions.rejected) {
		lines.push(`- Exception #${id} not accepted: ${reason}`);
	}
	if (result.problems.length > 0) {
		lines.push('', 'Blocks:');
		for (const problem of result.problems) lines.push(`- ${problem}`);
	}
	lines.push('');
	return `${lines.join('\n')}\n`;
}

/** The installed measurement tooling of a tree; null when that tree cannot measure (fail-closed). */
export function measurementTool(root) {
	try {
		const vitest = JSON.parse(readFileSync(join(root, 'node_modules/vitest/package.json'), 'utf8')).version;
		const coverage = JSON.parse(readFileSync(join(root, 'node_modules/@vitest/coverage-v8/package.json'), 'utf8')).version;
		return `vitest ${vitest} + @vitest/coverage-v8 ${coverage}`;
	} catch {
		return null;
	}
}

function readJson(path) {
	try {
		return JSON.parse(readFileSync(path, 'utf8'));
	} catch {
		return null;
	}
}

function readFlag(argv, name) {
	const at = argv.indexOf(name);
	return at === -1 ? undefined : argv[at + 1];
}

const USAGE =
	'Usage: node scripts/ci/coverage-gate.mjs --pr <n> --head <sha> --base <sha> --base-commit <sha> --current-commit <sha> --current-main <sha> [--tooling-base <s> --tooling-current <s>] --base-summary <file> --base-root <dir> --current-summary <file> --current-root <dir> --comments <file> --out-comment <file>';

function main(argv) {
	const flag = (name) => readFlag(argv, name);
	const required = ['--pr', '--head', '--base', '--base-commit', '--current-commit', '--current-main', '--base-summary', '--base-root', '--current-summary', '--current-root', '--comments', '--out-comment'];
	const missing = required.filter((name) => flag(name) === undefined);
	if (missing.length > 0) {
		console.error(`${USAGE}\nmissing: ${missing.join(', ')}`);
		process.exit(1);
	}
	const result = evaluate({
		pr: Number(flag('--pr')),
		headSha: flag('--head'),
		baseSha: flag('--base'),
		baseCommit: flag('--base-commit'),
		currentCommit: flag('--current-commit'),
		currentMain: flag('--current-main'),
		base: readJson(flag('--base-summary')),
		current: readJson(flag('--current-summary')),
		baseRoot: flag('--base-root'),
		currentRoot: flag('--current-root'),
		baseTool: flag('--tooling-base') || measurementTool(flag('--base-root')),
		currentTool: flag('--tooling-current') || measurementTool(flag('--current-root')),
		comments: readJson(flag('--comments')),
	});
	writeFileSync(flag('--out-comment'), buildComment(result));
	for (const row of result.rows) {
		const delta = row.deltaPp === null ? '' : `, ${row.deltaPp.toFixed(2)} pp`;
		console.log(`${row.group.label}: ${row.baseCounts?.covered ?? '?'}/${row.baseCounts?.total ?? '?'} -> ${row.currentCounts?.covered ?? '?'}/${row.currentCounts?.total ?? '?'} lines${delta}`);
	}
	if (!result.ok) {
		for (const problem of result.problems) console.error(problem);
		process.exit(1);
	}
	console.log('Coverage gate passed: every group at 90 % lines or above, no regression over 0.5 pp.');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main(process.argv.slice(2));
}
