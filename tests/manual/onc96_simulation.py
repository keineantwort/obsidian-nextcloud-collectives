#!/usr/bin/env python3
"""Offline ONC-96 simulation. Uses extracted workflow steps and local fake targets only."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def run(args: list[str], cwd: Path, env: dict[str, str], *, capture: bool = False) -> str:
    result = subprocess.run(args, cwd=cwd, env=env, check=True, text=True, stdout=subprocess.PIPE if capture else None)
    return result.stdout.strip() if capture else ''


def step(workflow: str, name: str) -> str:
    data = (ROOT / '.forgejo' / 'workflows' / workflow).read_text()
    block = next(b for b in re.split(r'^ {6}- ', data, flags=re.M) if b.startswith(f'name: {name}\n'))
    found = re.search(r'^ {8}run: \|\n((?:^ {10}.*\n|^\n)*)', block, re.M)
    if not found:
        raise RuntimeError(f'missing workflow step {name}')
    return re.sub(r'^ {10}', '', found.group(1), flags=re.M)


def require_complete_history(events: list[tuple[str, str, str]], version: str) -> None:
    for job in ('build-and-test', 'Nextcloud 35'):
        states = [state for name, state, commit in events if name == job and commit == version]
        if states != ['created', 'success']:
            raise PermissionError(f'unverified simulated history for {job}')


def require_unchanged_history(events: list[tuple[str, str, str]], checked: tuple[tuple[str, str, str], ...]) -> None:
    if tuple(events) != checked:
        raise PermissionError('simulated mandatory job history changed during publication')


def expect_model_refusal(check: Callable[[], None], reason: str) -> None:
    try:
        check()
    except PermissionError as error:
        assert reason in str(error), str(error)
    else:
        raise AssertionError(f'model accepted: {reason}')


def run_step(name: str, work: Path, env: dict[str, str], *, expected_error: str | None = None) -> None:
    args = ['bash', '-euo', 'pipefail', '-c', step('release.yml', name)]
    if expected_error is None:
        run(args, work, env)
        return
    result = subprocess.run(args, cwd=work, env=env, text=True, capture_output=True)
    assert result.returncode == 1 and expected_error in result.stderr, result.stderr


def main() -> None:
    with tempfile.TemporaryDirectory(prefix='.onc96-simulation-', dir=ROOT) as temp:
        base = Path(temp)
        work, store, tools = base / 'work', base / 'targets', base / 'bin'
        work.mkdir(); store.mkdir(); tools.mkdir()
        env = {'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_ALLOW_PROTOCOL': 'file',
               'GIT_AUTHOR_NAME': 'Simulation', 'GIT_COMMITTER_NAME': 'Simulation',
               'GIT_AUTHOR_EMAIL': 'fixture@example.invalid', 'GIT_COMMITTER_EMAIL': 'fixture@example.invalid',
               'TMPDIR': temp, 'SIM_ROOT': str(store), 'SIM_LOCK': 'owner', 'PATH': f'{tools}:{os.environ["PATH"]}',
               'npm_config_cache': str(base / 'npm-cache'), 'npm_config_offline': 'true',
               'npm_config_userconfig': '/dev/null', 'npm_config_update_notifier': 'false'}
        archive = subprocess.Popen(['git', 'archive', 'HEAD'], cwd=ROOT, env=env, stdout=subprocess.PIPE)
        assert archive.stdout is not None
        subprocess.run(['tar', '-xf', '-', '-C', str(work)], stdin=archive.stdout, check=True, env=env)
        archive.stdout.close()
        if archive.wait() != 0:
            raise RuntimeError('git archive failed')
        (work / 'node_modules').symlink_to(ROOT / 'node_modules', target_is_directory=True)
        run(['git', 'init', '-q', '-b', 'main'], work, env)
        run(['git', 'add', '.'], work, env)
        run(['git', 'commit', '-qm', 'Initial fixture'], work, env)
        run(['git', 'tag', '0.5.0'], work, env)
        changelog = work / 'CHANGELOG.md'
        changelog.write_text(changelog.read_text().replace('## 0.6.0 – 2026-12-22', '## 0.6.0 – 2026-12-22\n\n- Simulated version V.'))
        run(['git', 'add', 'CHANGELOG.md'], work, env)
        run(['git', 'commit', '-qm', 'Release 0.6.0'], work, env)
        version_commit = run(['git', 'rev-parse', 'HEAD'], work, env, capture=True)
        event_log: list[tuple[str, str, str]] = []
        def record(job: str, state: str, actor: str) -> None:
            if actor != 'owner':
                raise PermissionError('simulated competing job modification refused')
            event_log.append((job, state, version_commit))
        for job in ('build-and-test', 'Nextcloud 35'):
            record(job, 'created', 'owner')
        expect_model_refusal(
            lambda: record('build-and-test', 'cancelled', 'rival'),
            'simulated competing job modification refused',
        )
        env.update({'PUBLISH_COMMIT': version_commit, 'VERSION': '0.6.0', 'FORGEJO_TOKEN': 'fixture', 'TOKEN': 'fixture',
                    'API': 'https://forgejo.home.msc.wtf/api/v1/repos/keineantwort.de/nextcloud-collectives',
                    'REPO': 'fixture/mirror', 'SIM_WORK': str(work)})
        # All outbound curl requests are intercepted; git permits the file protocol only.
        git_wrapper = tools / 'git'
        git_wrapper.write_text('''#!/bin/sh
for arg in "$@"; do
  case "$arg" in push|update-ref) [ "$SIM_LOCK" = owner ] || exit 71;; esac
done
exec /usr/bin/git "$@"
''')
        git_wrapper.chmod(0o755)
        curl = tools / 'curl'
        curl.write_text('''#!/usr/bin/env python3
import json, os, pathlib, shutil, subprocess, sys
args=sys.argv[1:]; root=pathlib.Path(os.environ['SIM_ROOT']); url=args[-1]
if os.environ.get('SIM_LOCK') != 'owner': sys.exit(71)
if url == os.environ['API']+'/releases': target='forgejo'
elif url == 'https://api.github.com/repos/fixture/mirror/releases': target='github'
elif url.startswith(os.environ['API']+'/releases/1/assets?name='): target='forgejo'
elif url.startswith('https://uploads.github.com/repos/fixture/mirror/releases/1/assets?name='): target='github'
else: sys.exit(72)
dir=root/target; dir.mkdir(exist_ok=True)
if url.endswith('/releases'):
    dest=dir/'release.json'
    if dest.exists(): sys.exit(73)
    shutil.copyfile('release.json',dest)
    if target=='forgejo': subprocess.run(['git','--git-dir',str(root/'forgejo.git'),'update-ref','refs/tags/'+os.environ['VERSION'],os.environ['PUBLISH_COMMIT']],check=True)
    print('{"id":1}')
else:
    name=url.split('name=')[1]
    if name not in ('main.js','manifest.json','styles.css'): sys.exit(74)
    if target=='forgejo': src=next(x for x in args if x.startswith('attachment=@')).split('@',1)[1].split(';',1)[0]
    else: src=args[args.index('--data-binary')+1][1:]
    shutil.copyfile(src,dir/name)
with (root/'writes.jsonl').open('a') as log:
    print(json.dumps([target, 'release' if url.endswith('/releases') else name]), file=log)
''')
        curl.chmod(0o755)
        for target in ('forgejo.git', 'github.git'):
            run(['git', 'init', '--bare', '-q', str(store / target)], work, env)
        run(['git', 'push', '-q', str(store / 'forgejo.git'), version_commit + ':refs/heads/main'], work, env)
        run(['git', 'config', f'url.{store / "github.git"}.insteadOf', 'https://github.com/fixture/mirror.git'], work, env)
        run(['git', 'config', f'url.{store / "forgejo.git"}.insteadOf', 'https://forgejo.home.msc.wtf/keineantwort.de/nextcloud-collectives.git'], work, env)
        env.update({'RUNNER_TEMP': temp, 'GITHUB_ENV': str(base / 'github-env')})
        run(['git', 'switch', '-qc', 'simulated-pr'], work, env)
        changelog.write_text(changelog.read_text().replace('## 0.6.0', '## Unreleased\n\n- Simulated merge M.\n\n## 0.6.0', 1))
        css = work / 'styles.css'
        css.write_text(css.read_text() + '\n/* Simulated merge M only. */\n')
        run(['git', 'add', 'CHANGELOG.md', 'styles.css'], work, env)
        run(['git', 'commit', '-qm', 'Simulated change M'], work, env)
        run(['git', 'switch', '-q', 'main'], work, env)
        run(['git', 'merge', '-q', '--no-ff', 'simulated-pr', '-m', "Merge pull request 'M' (#1) from simulated-pr into main"], work, env)
        merge_commit = run(['git', 'rev-parse', 'HEAD'], work, env, capture=True)
        env['SIM_MERGE'] = merge_commit
        run(['git', 'remote', 'add', 'origin', str(store / 'forgejo.git')], work, env)
        run(['git', 'push', '-q', 'origin', merge_commit + ':refs/heads/main'], work, env)
        # The merge lands while both simulated checks are pending. Their evidence stays bound to V.
        assert [state for _, state, _ in event_log] == ['created', 'created']
        for job in ('build-and-test', 'Nextcloud 35'):
            record(job, 'success', 'owner')
        checked_history = tuple(event_log)
        # Within this single modeled attempt the latest snapshot hides an earlier cancellation.
        hidden_cancel = event_log.copy()
        hidden_cancel.insert(2, ('build-and-test', 'cancelled', version_commit))
        assert hidden_cancel[-2:] == event_log[-2:]
        expect_model_refusal(lambda: require_complete_history(hidden_cancel, version_commit), 'build-and-test')
        expect_model_refusal(lambda: require_complete_history(event_log[1:], version_commit), 'build-and-test')
        require_complete_history(event_log, version_commit)

        # The real workflow stops here. Only the isolated fixture exercises individual downstream steps.
        run_step('Stop while release safety is unverified', work, env, expected_error='Release blocked:')
        assert not list(store.glob('*/release.json')) and not (store / 'writes.jsonl').exists()
        for target in ('forgejo.git', 'github.git'):
            assert not run(['git', '--git-dir', str(store / target), 'for-each-ref',
                            'refs/tags', 'refs/heads/onc-release-lock'], work, env, capture=True)
        run(['bash', '-euo', 'pipefail', '-c', step('release.yml', 'Acquire publisher lock')], work, env)
        lock_line = (base / 'github-env').read_text().strip()
        assert lock_line.startswith('LOCK_OWNER=')
        env['LOCK_OWNER'] = lock_line.split('=', 1)[1]
        decision = json.loads(run(['node', 'scripts/release-decision.mjs', 'bump', '0.6.0', '0.5.0', '["release:minor"]'], work, env, capture=True))
        assert decision['action'] == 'publish' and decision['versionCommit'] == version_commit
        rival_git = subprocess.run(['git', 'push', 'origin', version_commit + ':refs/heads/rival'], cwd=work, env=env | {'SIM_LOCK': 'rival'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        assert rival_git.returncode == 71
        neutral_env = env.copy()
        for key in ('FORGEJO_TOKEN', 'TOKEN', 'MIRROR_TOKEN'):
            neutral_env.pop(key, None)
        run(['bash', '-euo', 'pipefail', '-c', step('release.yml', 'Check out the version commit')], work, neutral_env)
        run(['bash', '-euo', 'pipefail', '-c', step('release.yml', 'Prepare the release description')], work, neutral_env)
        no_network = base / 'no-network.mjs'
        no_network.write_text("globalThis.fetch = async () => { throw Error('network forbidden in simulation'); };\n")
        # Unit-test Git subprocesses use their own environment and local repositories.
        build_env = neutral_env | {'PATH': os.environ['PATH'], 'NODE_OPTIONS': '--import=' + no_network.as_uri()}
        run(['bash', '-euo', 'pipefail', '-c', step('release.yml', 'Build, lint and test')], work, build_env)
        run(['bash', '-euo', 'pipefail', '-c', step('release.yml', 'Verify release files')], work, env)
        notes = json.loads((work / 'release.json').read_text())
        assert notes['target_commitish'] == version_commit and 'Simulated version V.' in notes['body'] and 'Simulated merge M.' not in notes['body']
        # Simulated competitor is refused by the local endpoint before any writes.
        rival_env = env | {'SIM_LOCK': 'rival'}
        rival = subprocess.run(['curl', '-X', 'POST', env['API'] + '/releases'], cwd=work, env=rival_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        assert rival.returncode == 71 and not (store / 'forgejo' / 'release.json').exists()
        preload = base / 'fake-fetch.mjs'
        preload.write_text(r'''import { existsSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const root = process.env.SIM_ROOT;
const files = ['main.js', 'manifest.json', 'styles.css'];
globalThis.fetch = async (input) => {
  const u = new URL(String(input));
  const github = u.hostname === 'api.github.com';
  const forgejo = u.hostname === 'forgejo.home.msc.wtf';
  if (!github && !forgejo) throw Error('network forbidden');
  const target = github ? 'github' : 'forgejo';
  const dir = join(root, target);
  if (forgejo && u.pathname.endsWith('/pulls')) return Response.json([{ number: 1, merged: true, merge_commit_sha: process.env.SIM_MERGE, labels: [{ name: 'release:minor' }] }]);
  if (u.pathname.includes('/git/ref/tags/') || u.pathname.includes('/git/refs/tags/')) {
    if (!existsSync(join(dir, 'release.json'))) return new Response(null, { status: 404 });
    const sha = execFileSync('git', ['--git-dir', join(root, `${target}.git`), 'rev-parse', 'refs/tags/0.6.0'], { encoding: 'utf8' }).trim();
    return Response.json({ object: { type: 'commit', sha } });
  }
  if (u.pathname.includes('/releases/tags/')) {
    if (!existsSync(join(dir, 'release.json'))) return new Response(null, { status: 404 });
    const release = JSON.parse(readFileSync(join(dir, 'release.json'), 'utf8'));
    release.draft = false; release.prerelease = false;
    release.assets = files.map((name, i) => ({ id: i + 1, name, size: statSync(join(dir, name)).size, browser_download_url: `https://forgejo.home.msc.wtf/attachments/${name}` }));
    return Response.json(release);
  }
  let name;
  if (forgejo && u.pathname.startsWith('/attachments/')) name = u.pathname.slice('/attachments/'.length);
  if (github && u.pathname.includes('/releases/assets/')) name = files[Number(u.pathname.split('/').pop()) - 1];
  if (!files.includes(name)) throw Error('unexpected simulated endpoint');
  return new Response(readFileSync(join(dir, name)));
};
''')
        shutil.copyfile(ROOT / 'scripts/ci/check-publication.mjs', base / 'check-publication.mjs')
        verify_env = env | {'NODE_OPTIONS': '--import=' + preload.as_uri(), 'RUNNER_TEMP': temp,
                            'MIRROR_REPO': 'fixture/mirror', 'MIRROR_TOKEN': 'fixture'}
        writes = store / 'writes.jsonl'
        run_step('Create Forgejo tag and release and upload the files', work, env)
        first_target_writes = writes.read_bytes()

        expect_model_refusal(
            lambda: record('Nextcloud 35', 'restarted', 'rival'),
            'simulated competing job modification refused',
        )
        restarted = event_log + [('Nextcloud 35', 'restarted', version_commit),
                                 ('Nextcloud 35', 'success', version_commit)]
        expect_model_refusal(
            lambda: require_unchanged_history(restarted, checked_history),
            'history changed during publication',
        )
        for url in (env['API'] + '/releases', 'https://api.github.com/repos/fixture/mirror/releases'):
            result = subprocess.run(['curl', '-X', 'POST', url], cwd=work, env=rival_env, capture_output=True)
            assert result.returncode == 71
        assert writes.read_bytes() == first_target_writes

        # A fresh decision sees V on Forgejo and no corresponding publication on GitHub.
        partial_env = verify_env | {'GITHUB_EVENT_NAME': 'schedule', 'GITHUB_OUTPUT': str(base / 'partial-output')}
        run_step('Decide whether to release this version', work, partial_env,
                 expected_error='Publication differs between Forgejo and GitHub')
        assert not any(line.startswith('action=') for line in (base / 'partial-output').read_text().splitlines())
        assert not (store / 'github' / 'release.json').exists()
        assert writes.read_bytes() == first_target_writes
        remote_lock = run(['git', '--git-dir', str(store / 'forgejo.git'), 'rev-parse',
                           'refs/heads/onc-release-lock'], work, env, capture=True)
        assert remote_lock == env['LOCK_OWNER']

        require_unchanged_history(event_log, checked_history)
        run_step('Create GitHub release and upload the files', work, env)
        expected_writes = [[target, item] for target in ('forgejo', 'github')
                           for item in ('release', 'main.js', 'manifest.json', 'styles.css')]
        assert [json.loads(line) for line in writes.read_text().splitlines()] == expected_writes
        for target in ('forgejo', 'github'):
            assert json.loads((store / target / 'release.json').read_text()) == notes
            assert run(['git', '--git-dir', str(store / (target + '.git')), 'rev-parse',
                        'refs/tags/0.6.0'], work, env, capture=True) == version_commit
            for filename in ('main.js', 'manifest.json', 'styles.css'):
                assert (store / target / filename).read_bytes() == (work / filename).read_bytes()
        run(['bash', '-euo', 'pipefail', '-c', step('release.yml', 'Verify published version on both targets')], work, verify_env)
        run(['bash', '-euo', 'pipefail', '-c', step('release.yml', 'Refresh main after publication')], work, env)
        assert tuple(event_log) == checked_history
        run(['bash', '-euo', 'pipefail', '-c', step('release.yml', 'Release publisher lock')], work, env)
        refs = run(['git', '--git-dir', str(store / 'forgejo.git'), 'for-each-ref', '--format=%(refname)', 'refs/heads/onc-release-lock'], work, env, capture=True)
        assert not refs
        run(['git', 'checkout', '-q', '--detach', merge_commit], work, env)
        assert all((store / target / 'styles.css').read_bytes() != (work / 'styles.css').read_bytes() for target in ('forgejo', 'github'))
        assert run(['git', 'rev-parse', 'refs/tags/0.6.0'], work, env, capture=True) == version_commit
        duplicate = run(['node', 'scripts/release-decision.mjs', 'push', '0.6.0', '1', '1', '1', '1'], work, env, capture=True)
        assert duplicate == 'skip'
        labels = run(['node', 'scripts/release-prs.mjs', '0.6.0'], work, verify_env, capture=True)
        assert json.loads(labels) == ['release:minor']
        following = json.loads(run(['node', 'scripts/release-decision.mjs', 'bump', '0.6.0', '0.6.0', labels], work, env, capture=True))
        assert following['action'] == 'bump' and following['version'] == '0.7.0'
        print('PASS: V uploaded once per local target, V tags/notes/files match, and M selects 0.7.0.')
        print('PASS: workflow safety hold stops before writes; a partial publication blocks a fresh decision.')
        print('MODEL ONLY: hidden cancellation, missing history, job restart and competing writes are refused.')


if __name__ == '__main__':
    main()
