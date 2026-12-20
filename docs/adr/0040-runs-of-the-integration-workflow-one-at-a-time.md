# 0040 – The runs of the integration workflow execute one at a time

- Status: accepted
- Date: 2026-12-19
- Related: [0024](0024-integration-tests-split-pr-and-nightly.md), [0026](0026-required-checks-and-retried-app-install.md), [0029](0029-skip-integration-tests-for-documentation-on-main.md), [docs/ci-runner.md](../ci-runner.md), issue ONC-83

## Context

Every run of `integration.yml` starts a test server under the Compose project `nc-test-<version>` on the port of the version (Nextcloud 35: `nc-test-35`, port 8135) and first runs `docker compose down -v --remove-orphans` there, so that the leftovers of an aborted run do not stay in use (docs/ci-runner.md, "Cleanup"). The concurrency group was tied to the branch (`integration-${{ github.ref }}` with `cancel-in-progress: true`): a newer push to the same branch replaced the run that was going, but runs for different refs executed at the same time.

Two runs of different refs do exactly what the ports and project names exist to prevent: they share them. On 2026-12-19 (run 348, merge commit `acddee0`) the run for a pull request and the run for the push to `main` landed together on the runner `host-runner1`:

- The `down -v` in the "Start Nextcloud" step of the newer run deleted the healthy server the older run was testing against, 17 seconds after it started. Its integration tests died in the middle (14 failed, 13 passed, 67 skipped) with "Testserver läuft nicht".
- The `docker compose down -v` of the older run (the cleanup step) then stopped the fresh container of the newer run; after the 10-second stop grace period Compose reported it as `exited (137)`, and the step "Start Nextcloud with Collectives" failed after 20 seconds without a single finished test.
- `Release / release (push)` turned red afterwards because it waits for the required check "Nextcloud 35".

## Decision

- **`integration.yml` gets one concurrency group for all branches:** `group: integration` with `cancel-in-progress: false`. Forgejo executes the runs of a group one after the other, instead of letting runs for different branches race for the same test server.
- **No run is cancelled by a newer push any more.** A run that has started finishes; the newer run follows it.
- **Unchanged:** project and port per version, the `down -v` before the start (cleaning up after aborted runs), and the matrix jobs of one run (`35` and `latest`) still run in parallel – they use different projects (`nc-test-35`, `nc-test-latest`) and ports (8135, 8199).
- `nightly.yml` keeps its own group `nightly`. Its projects and ports (33, 34 on 8133/8134; performance on `nc-perf-*`/82xx) never coincide with those of `integration.yml`.

## Alternatives considered

- **`cancel-in-progress: true` in the shared group** – every new run would cancel a running run of another pull request; that check would end as cancelled and the pull request could not merge until someone restarted it.
- **Make every run self-contained (Compose project and port per run id)** – removes the collision by isolation and keeps runs parallel, but then no later run cleans up after an aborted run any more (today the next run of the same version does that), the port scheme would need run-derived numbers in the 81xx band, and neither can be tested without a Docker host in the PR.
- **Hold a lock on the host from start to cleanup (`flock`)** – the lock has to survive across the separate steps of the job; the runner offers no such primitive, and a shell trick around it is fragile.
- **One job at a time per runner (runner configuration)** – outside the repository, and it would also slow down the matrix jobs and the preview for nothing.

## Consequences

- positive: Two runs of `integration.yml` can no longer delete or stop each other's test server by name and port, so the required check "Nextcloud 35" fails again only for reasons inside the change or the tests, not for a second run that happens to start (the failure of run 348, 2026-12-19).
- negative / cost: Pull request runs queue behind each other instead of running in parallel, and rapid pushes to one branch run their tests once per push instead of only for the newest one (a few extra runner minutes). A run started by hand can be delayed behind a queued run.
- negative / cost (residual): Forgejo promises the sequence of a group only best-effort ("in exceptional circumstances" a second run may be dispatched). A later overlap of two integration runs would again show as `port is already allocated` or an unexplained `exited (137)`; should that happen, the runs must get their own Compose project and port as well.
- follow-up work: none.