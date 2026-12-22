# 0035 – PR preview with manual acceptance: Obsidian in the browser, test Nextcloud and test case per pull request

- Status: accepted
- Date: 2026-12-05
- Related: architecture §13, `docs/ci-runner.md`, `AGENTS.md` section "Manual acceptance", issue ONC-69; points 4 and 5 (forks, comment) extended by [0042](0042-pull-requests-from-the-factory-fork.md)

## Context

Pull requests come from the Paperclip factory and from local development. The owner accepts them, often on the phone and without a local checkout. Until now, accepting a change with a visible effect meant installing the PR build, setting up a server and working out what to test. That costs more time than the review itself, so manual checks were skipped or done unevenly.

Constraints: the HomeLab has a Docker host on the LAN (`192.168.6.138`) that can run a Forgejo runner with the label `dev-docker`. Previews contain only throwaway data. They are reachable on the LAN and VPN only, never on the internet.

## Decision

1. **One preview per pull request**, deployed by `.forgejo/workflows/preview.yml` on the runner `dev-docker` with `scripts/preview/preview.mjs`. A Compose project `onc-preview-<nr>` (`scripts/preview/docker-compose.yml`) holds:
   - Obsidian in the browser (`lscr.io/linuxserver/obsidian`, Selkies) with the PR build of the plugin, enabled and connected,
   - a test Nextcloud with Collectives (same image and hook as the integration test server),
   - an nginx serving `main.js`, `manifest.json` and `styles.css` for installing the build on a phone.
2. **Ports follow from the PR number**: Obsidian `10000+nr`, Nextcloud `11000+nr`, files `12000+nr` (PR numbers 1–999). The links are known when the PR is opened; two PRs never share a port, a volume or a vault.
3. **Obsidian over HTTPS** on port 3001 of the image, with its self-signed certificate. The image needs a secure context (WebCodecs); its HTTP port is only meant behind a proxy. The browser warns once per port. No login: the data is disposable, and the image's GUI includes a terminal with passwordless sudo anyway.
4. **Trigger**: `opened`, `reopened` and `synchronize` deploy; the job first waits for the check `CI / build-and-test (pull_request)` of the head commit, so only a green build is deployed. Every deployment starts from scratch (`down -v`). `closed` deletes the preview. A nightly job deletes every preview without an open pull request. Pull requests from forks get no preview.
5. **One comment per pull request**, found by the marker `<!-- onc-preview -->` and updated on every run: links, the Nextcloud accounts, build files, guides of the test cases, commit SHA. On a red build or an environment that does not get healthy, nothing stays deployed and the comment names the error with a link to the run. The workflow is not a required check, so it never blocks a merge.
6. **Test cases as data** in `tests/acceptance/onc-<issue>/` (issue number; the ports use the PR number): `vault/` is copied into the test vault, `collective/` becomes pages of the collective `ONC Preview` (`Readme.md` = landing page, `A.md` = page, `A/B.md` = subpage), `guide.en.md` and `guide.de.md` land as notes in the vault root (not synced, architecture §6.1). The preview seeds the cases the pull request adds or changes (`git diff <base>...HEAD`). Case files go into the vault before the plugin, so a case never replaces the plugin under test or its settings; symlinks in a case stop the deployment.
7. **Setup without files where files are not enough**: Obsidian keeps restricted mode in its local storage and the app password in its secret storage. Both are set over the Chrome DevTools Protocol (`scripts/preview/configure-obsidian.mjs`), started with `--remote-debugging-port` through the image's autostart file. The DevTools port listens on the container's localhost only; the script runs in a throwaway `node:24-alpine` container that shares the Obsidian container's network. The script then runs the first sync and requires its result (`status().lastRun`) to be a success; only then the comment says "ready".
8. **Fixed throwaway accounts**: the preview Nextcloud uses the accounts of the local test server from `scripts/dev-nextcloud/.env.example` (`alice` and `admin`). They are known before a preview exists, so the PR template and the pull request can name them. Only the app password the plugin uses is created per deployment.
9. **Project rule**: `AGENTS.md` section "Manual acceptance" makes the test case and guide binding for every change with a visible effect; `CLAUDE.md` carries the line the `implement-issue` skill checks for; `.forgejo/pull_request_template.md` has a section for the links.

## Alternatives considered

- **Preview as a job in `ci.yml`** (after `build-and-test`) – simpler wait for the green build, but a red preview would turn the CI workflow red, and the build-failure comment needs a second job anyway. A separate workflow keeps the required check `CI / build-and-test` untouched.
- **Build files as workflow artifacts** – need a Forgejo login and come as a zip; useless for installing on a phone.
- **App password in `data.json` or a plugin setting for tests** – the plugin deliberately keeps the password only in secret storage (ADR 0011); a test-only path in the plugin would weaken that for every user.
- **Obsidian over HTTP on port 3000** – the image does not support it without a reverse proxy; a reverse proxy with real TLS is out of scope.
- **One shared preview environment** – PRs would overwrite each other's vault and server state.
- **Bind-mounting the Nextcloud hook from the checkout** – the checkout of the job is gone when the host restarts the container (`restart: unless-stopped`); the hook is copied in and run once instead.

## Consequences

- positive: every pull request with a visible effect comes with a ready environment and a guide; the owner tests on desktop and phone without a local setup and without planning the test.
- positive: the test case is reviewable data in the pull request and documents the expected behaviour.
- negative / cost: up to 3 GB RAM per running preview on the runner host (about 550 MB measured idle); the first deployment pulls the Obsidian image (about 3.4 GB unpacked).
- negative / cost: the preview depends on the linuxserver image (autostart file, ports, `/config`); an image update can break the setup. The comment then shows the error, and the merge is not blocked.
- negative / cost: the DevTools port is open inside each Obsidian container. Anyone who reaches the GUI controls the container anyway; no real data is in it.
- negative / accepted risk: the code of a pull request (`npm ci` lifecycle scripts, the build, `preview.mjs` itself) runs on a host runner that controls Docker, as for `integration.yml` on `docker-host`; the preview then stays up for days on the LAN. Mitigation: only pull requests from this repository (owner, Paperclip factory), no forks; `npm ci` and the build run without the API token.
- negative / accepted risk: the Obsidian desktop has no login, and the build files for the phone are served over plain HTTP on the LAN. Anyone on the LAN or VPN can use a preview while it runs, including the Nextcloud accounts, whose passwords are public in the repository; the guides tell testers to use a new, empty vault on the phone.
- negative / cost: the setup relies on undocumented Obsidian internals (`app.plugins.setEnable`, `app.secretStorage`, `app.internalPlugins`, the CSS class of the trust dialog) and on the plugin's `sync.status()`; an Obsidian update can break it. The image runs on the tag `latest` (`OBSIDIAN_TAG`), so the preview follows current Obsidian; pinning a tag is a follow-up if updates break it too often.
- negative / cost: previews exist for PR numbers 1–999 only; a higher number gets a comment saying so. A preview that failed because CI was red is not redeployed when CI is re-run: re-run the Preview workflow run (or push).
- follow-up work: the runner `dev-docker` in the HomeLab (requirements in `docs/ci-runner.md`); the wording of the rule in Leela's instructions and in the `implement-issue` skill (skills repository).
