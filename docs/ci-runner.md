# Runners for the Forgejo Actions workflows

For the workflows in `.forgejo/workflows/` of this repo. Status: feedback from the HomeLab project (2026-10-20); the requirements below are thereby met.

## Which workflow runs where

| Workflow | Trigger | `runs-on` | Needs |
|---|---|---|---|
| `ci.yml` | every PR, push to `main` | `ubuntu-latest` | job container `node:24-bookworm`, the runner's cache server (see below); about 1–2 minutes |
| `pr-release-label.yml` | every pull request against `main` (`opened`, `synchronize`, `reopened`, `labeled`, `unlabeled`) | `ubuntu-latest` | job container `node:24-bookworm` (ships `curl`); pull requests from this repository and the factory fork `planet-express/nextcloud-collectives` only ([ADR 0042](adr/0042-pull-requests-from-the-factory-fork.md)); the current labels come from the API in a step of their own (automatic workflow token, no repository secrets), and the checker comes from the base revision (the base changelog likewise), with a fallback to the copy in the checkout only while the base does not have the checker yet – the bootstrap of the first pull request – still in that token-less step |
| `release.yml` | every push to `main` and "Run workflow" (raises the version from the release labels of the merged pull requests and sets the tag `x.y.z`, [ADR 0039](adr/0039-release-version-from-pr-labels.md); a published version is skipped on a push, [ADR 0037](adr/0037-release-on-every-push-to-main.md)) | `ubuntu-latest` | job container `node:24-bookworm` (ships `curl` and `git`), cache server; secret `RELEASE_TOKEN`, which needs push access to `main` for the version commit |
| `integration.yml` | every pull request and push to `main` (the test steps only on changes to `src/`, `tests/`, `scripts/dev-nextcloud/`, `scripts/ci/`, `vitest.*.config.ts`, `package*.json` or the test workflows, `scripts/ci/affects-tests.sh`), manual | **`docker-host`** | Docker with Compose, see below |
| `nightly.yml` | daily 01:00 UTC, but only if `main` changed since the night before in something the tests depend on (as `integration.yml`); the night from Wednesday to Thursday always; manual | `ubuntu-latest` (check) and **`docker-host`** | as `integration.yml` |
| `preview.yml` | pull request opened, reopened, pushed (deploy) or closed (remove); nightly 02:30 UTC and manual (orphaned previews) | **`dev-docker`** | see [below](#dev-docker-pr-preview-host) |
| `factory-go.yml` | label `factory:go` set on an issue by the owner ([ADR 0033](adr/0033-factory-go-label-triggers-paperclip.md)) | `ubuntu-latest` | job container `node:24-bookworm`; secrets `PAPERCLIP_GO_URL` and `PAPERCLIP_GO_TOKEN`; the runner must reach `factory.home.msc.wtf` |

## Documentation-only pull requests

The required `CI / build-and-test` check always runs. For a pull request, `scripts/ci/docs-only.mjs merge` compares the event base and head after checking both parents of the checked-out merge commit. It also checks the merge tree against its first parent. A unique merge base and a non-empty, complete diff are required. Only regular Markdown files at the root and regular Markdown or PNG, JPEG, GIF, SVG, WebP or AVIF files under `docs/` qualify. Deletions and both sides of renames count; symlinks, type or mode changes, other paths and formats require the full run. On a confirmed documentation-only change the job reports its reason in the log and summary and skips cache, installation, build, lint and unit tests. Pushes to `main` always run them. If history cannot be fetched or validated, the full run is used.

The shared helper takes one argument, `merge` (CI's checked-out merge commit) or `head` (a checked-out PR head), and reads the event from `GITHUB_EVENT_PATH`. It writes exactly `docs` or `full` to standard output and exits successfully. Invalid arguments, missing data or objects, shallow history, multiple merge bases, empty or unparseable diffs, and Git errors produce `full`. The caller must likewise fall back to `full` if the helper cannot run. The `head` mode verifies the checkout against the event head and uses the same merge-base-to-head comparison; it does not fetch history itself. The preview job uses this mode after fetching the base: confirmed documentation-only changes remove any existing preview and skip deployment, with the reason in the log and summary. Otherwise the normal deployment uses the event base commit to select acceptance cases. Integration workflows are unchanged.

## `ubuntu-latest` (job container)

- `ci.yml`, `pr-release-label.yml` and `release.yml` run in the image `node:24-bookworm`; Node is not downloaded on every run. `jq` is missing from the image; JSON is read with `node -p`.
- `actions/cache` stores `~/.npm` (key: hash of `package-lock.json`). For this, the cache server must be enabled in act_runner (`cache.enabled`, `host` reachable from the job containers, not `localhost`). Without it the step only warns and `npm ci` downloads everything again.
- `container.force_pull: false` in the runner, so that the image is not pulled again for every job.
- Implemented in the HomeLab (2026-10-20, act_runner v13.2): `cicd-runner1` and `cicd-runner2` each have their own cache server on `172.17.0.1:8088` (reachable only from the Docker bridge in the LXC), data under `/srv/act-runner/actcache`. For each runner there is a first run without a hit for every new hash of `package-lock.json`. The runner cleans up by itself: unused entries after 7 days, all of them after 30 days at the latest.

## `docker-host` (host runner on the Docker LXCs)

- The runner has **no job container image**; the job uses what is on the LXC: Node 24, `curl`, `jq`, `git`, Docker with Compose v5.1.4. Hence no `actions/setup-node` in `integration.yml` and `nightly.yml`. Neither `sudo` nor `apt-get` is available to the runner user: **the workflow must not install anything**, only `npm ci` in the working directory.
- The job runs in the host's network; `http://localhost:<port>` reaches the published port of the test server.
- Forgejo distributes the matrix jobs across both LXCs: integration against Nextcloud 35 and `latest` (`integration.yml`) as well as 33 and 34 (`nightly.yml`) with Compose project `nc-test-<version>` and port 81xx (8133, 8134, 8135, 8199), performance against 33, 34, 35 and `latest` (`nightly.yml`) with `nc-perf-<version>` and port 82xx (8233, 8234, 8235, 8299). They do not collide, even when several jobs run on the same host, because each job has its own port and project name. That holds per version, however: two runs of `integration.yml` would share project `nc-test-35` and port 8135, and the pre-start `docker compose down -v` of one would delete the server of the other (run 348 of 2026-12-19, ADR 0040). The workflow therefore executes its runs one after the other in the concurrency group `integration`; `nightly.yml` has its own group `nightly`. Forgejo sequences a group best-effort ("in exceptional circumstances" it can dispatch a second run – the Actions documentation), so an interrupted overlap still shows as `port is already allocated` or an unexplained `exited (137)`.
- The test server binds only to `127.0.0.1`; credentials are throwaway values from `scripts/dev-nextcloud/.env.example`; at the end `docker compose down -v` runs (also on errors).

## `dev-docker` (PR preview host)

For `preview.yml` ([ADR 0035](adr/0035-pr-preview-with-manual-acceptance.md)). Status: **not set up yet** (HomeLab); until then the preview jobs wait for a runner, and nothing else depends on them.

- Host runner with the label `dev-docker` on `192.168.6.138` (LAN/VPN only), **no job container**: the job uses Node 24, `git` and Docker with Compose v2 of the host, like `docker-host`. The workflow installs nothing; `npm ci` runs in the working directory, `node:24-alpine` is pulled for the Obsidian setup.
- The address is the repository variable `PREVIEW_HOST` (default `192.168.6.138`); the links in the PR comment point there. The ports must be reachable from the LAN and VPN: `10001–10999` (Obsidian, HTTPS with a self-signed certificate), `11001–11999` (Nextcloud), `12001–12999` (build files), each `<base>+<PR number>`.
- The automatic token of the job (`github.token`) writes the PR comment; it needs write access to issues of this repository (the default for pull requests from the repository itself). For pull requests from the factory fork the token is read-only: the job writes no comment, the links are in its log and summary ([ADR 0042](adr/0042-pull-requests-from-the-factory-fork.md)).
- Per running preview: plan with up to 3 GB RAM (Obsidian with `shm_size: 1gb`, Nextcloud; measured idle without a browser attached: about 550 MB), 1–2 CPU cores while starting and while streaming the desktop. Images once: about 3.4 GB (`lscr.io/linuxserver/obsidian`, unpacked) and 2.1 GB (`nextcloud:35-apache`), plus the volumes of each preview. Previews stay up until their pull request is closed (`restart: unless-stopped`).
- Outbound: Docker Hub and `lscr.io` (images), `apps.nextcloud.com` (Collectives, Circles), npm registry.
- Cleanup: closing a pull request deletes its project `onc-preview-<nr>` with all volumes; the nightly job deletes every project `onc-preview-*` without an open pull request. By hand: `docker compose -p onc-preview-<nr> down -v`.

## Requirements per Nextcloud job

- about 1–2 CPU cores, 2 GB RAM, image about 1.2 GB per version plus data volume; at least 10 GB free on the Docker host.
- Runtime: startup about 2–5 minutes, integration tests about 5–15 minutes (timeout 45 minutes), performance test up to 20 minutes (timeout 60 minutes). Runs of `integration.yml` wait for each other instead of cancelling one another (`concurrency` group `integration`, `cancel-in-progress: false`, ADR 0040): one run of the workflow at a time, so two runs never occupy the LXCs with the same port and project; a newer push no longer replaces a run that has already started, it follows it. Rapid pushes to one branch therefore run their tests once per push instead of only for the newest one.
- Outbound: Docker Hub (`nextcloud`, plus `hub.docker.com/v2` for the digest comparison of the `latest` jobs), `apps.nextcloud.com` (Collectives, Circles), npm registry.

## Cleanup

Aborted jobs (timeout, runner restart) can leave behind containers and volumes `nc-test-*` or `nc-perf-*`. The next run of the same job and the same version cleans them up itself before starting (`docker compose down -v` in the "Start Nextcloud" step). Otherwise it would keep using the old server with all pages of the aborted run. Targeted: `docker compose -p nc-test-<version> down -v` (or `nc-perf-<version>`) on the affected LXC; when in doubt, `docker system prune`.
