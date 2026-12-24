// ONC-95: classify the complete PR diff conservatively. Never print paths or Git output.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 });
const line = (...args) => git(...args).toString('ascii').trim();
const oid = value => typeof value === 'string' && /^[0-9a-f]{40,64}$/.test(value);
const docsPath = path => /^[^/]+\.md$/.test(path) || /^docs\/[\s\S]+\.(?:md|png|jpe?g|gif|svg|webp|avif)$/i.test(path);

function docsDiff(base, head) {
  const data = git('diff', '--raw', '-z', '--no-renames', '--no-abbrev', base, head, '--');
  if (!data.length || data[data.length - 1] !== 0) return false;
  const parts = data.subarray(0, -1).toString('utf8').split('\0');
  if (parts.length % 2 !== 0) return false;
  for (let i = 0; i < parts.length; i += 2) {
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([ADM])$/.exec(parts[i]);
    const path = parts[i + 1];
    if (!match || !path || path.includes('\ufffd') || !docsPath(path)) return false;
    const [, oldMode, newMode, , , status] = match;
    if ((status === 'A' && (oldMode !== '000000' || newMode !== '100644' && newMode !== '100755')) ||
        (status === 'D' && (newMode !== '000000' || oldMode !== '100644' && oldMode !== '100755')) ||
        (status === 'M' && (oldMode !== newMode || !['100644', '100755'].includes(oldMode)))) return false;
  }
  return true;
}

function classify() {
  const mode = process.argv[2];
  if (!['merge', 'head'].includes(mode) || process.argv.length !== 3) return false;
  if (line('rev-parse', '--is-shallow-repository') !== 'false') return false;
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const base = event.pull_request?.base?.sha;
  const head = event.pull_request?.head?.sha;
  if (!oid(base) || !oid(head)) return false;
  if (line('rev-parse', '--verify', `${base}^{commit}`) !== base || line('rev-parse', '--verify', `${head}^{commit}`) !== head) return false;
  const checkout = line('rev-parse', 'HEAD');
  if (mode === 'head') {
    if (checkout !== head) return false;
  } else {
    const parents = line('rev-list', '--parents', '-n', '1', 'HEAD').split(' ');
    if (parents.length !== 3 || parents[1] !== base || parents[2] !== head || !docsDiff(base, checkout)) return false;
  }
  const ancestors = line('merge-base', '--all', base, head).split('\n');
  return ancestors.length === 1 && oid(ancestors[0]) && docsDiff(ancestors[0], head);
}

let onlyDocs = false;
try { onlyDocs = classify(); } catch { /* Missing or inconsistent evidence requires the full run. */ }
process.stdout.write(onlyDocs ? 'docs\n' : 'full\n');
