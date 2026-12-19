# 0037 – The release workflow runs on every push to main

- Status: accepted, the source of the version and the bump decision superseded by [0039](0039-release-version-from-pr-labels.md); the rollback and partial-publication rules stay
- Date: 2026-12-11
- Related: [0032](0032-release-workflow-sets-the-tag.md) (the manual start is superseded here), [0039](0039-release-version-from-pr-labels.md) (the version source and the bump decision are superseded here), [0023](0023-release-version-check-log-and-ci.md), [docs/release.md](../release.md), issue ONC-76

## Context

ADR 0032 made the release a click on "Run workflow", so that no tag could land on a wrong commit and no release was built while the checks of the merge were still running. That keeps a human in the loop at exactly the right moment: until the maintainer starts the run, BRAT and the community directory see no new version even though the merge on `main` is done. ONC-76 asks for the release without delay after every merge, so that users get a merged change without depending on the maintainer's calendar.

Three states of a version must stay distinguishable: not published yet (release it), published completely (do not release it twice), and published partly (a failed rollback left a tag or a release behind, ADR 0032). The last one must stay visible: a green skip would silence every following push although the version never reached BRAT.

## Decision

- `release.yml` runs on **every push to `main`** – merges of pull requests and direct pushes alike – and still on `workflow_dispatch` (branch `main`). A run on another branch is stopped.
- The job order: check for `main`, read the version from `manifest.json`, the **publication decision** (`scripts/release-decision.mjs`), the version consistency (`scripts/check-release.mjs`), wait for the hard checks of the commit (`scripts/ci/wait-for-checks.mjs`), then cache and `npm ci`, then build, lint and test. Decision, consistency and waiting run before anything is installed or built, so a skip costs neither.
- The decision is the exported pure function `decideRelease(event, version, tag, Forgejo release, GitHub release, mirroring) → release | skip | fail` with a reason. `tests/unit/releaseDecision.test.ts` covers the matrix:
  - **Nothing of the version is published** (no tag, no releases) → `release` as in ADR 0032: wait for the checks of the commit, build, lint and test, then tag and Forgejo release, plus the GitHub release while mirroring is on.
  - **Tag and Forgejo release exist, plus the GitHub release while mirroring is on** (published completely) → `skip` on a push: the run ends successfully before cache, install and build with a log message; changes without a new version in `manifest.json` are not shipped. Started by hand, the same state is `fail` as before: raise the version, or delete the leftovers of a failed attempt.
  - **Any partial state** (only some of tag, Forgejo release, GitHub release) → `fail` in both start modes, naming what exists and what is missing. Those remain from an interrupted publication and must be deleted by hand before the next run; also a partial state is never released automatically, because parts of two different attempts must not be combined.
- Concurrency group `release` (`cancel-in-progress: false`) and the rollback stay as decided in ADR 0032. The rollback flags for a run are set only after the decision to release, so the rollback removes only what the run itself created and never a pre-existing publication.

## Alternatives considered

- **Trigger on the tag** – rejected in ADR 0023/0032: the tag exists before the checks run, and a failing check leaves a tag behind.
- **Keep the manual start and add a reminder** – one manual step remains and releases ship late, which is what ONC-76 wants to avoid.
- **Skip whenever a tag or any release of the version exists** – would turn a failed rollback into silent green runs: the version never reaches BRAT, and nobody looks at a green log.
- **Warn on a partial state and continue** – parts of two attempts could be combined into one release.

## Consequences

- positive: Merges ship without a click; an unchanged version costs neither install nor build and ends green with an explanation; an interrupted publication raises red runs with a note instead of silence; the decision matrix is unit-tested like `check-release.mjs` and `wait-for-checks.mjs`.
- negative / cost: Every push to `main` starts a run, documentation-only merges included; until the skip it holds the concurrency queue `release`. With mirroring on, the skip also requires the GitHub release to exist there, so a version released while mirroring was off (or without the mirror secret) must have its leftovers deleted by hand. The runtime behaviour of the concurrency queue on the Forgejo runner is only observable on real runs.
- follow-up work: Watch the first runs on `main` after the merge of this change (the merge of an unchanged, fully published version ends as a green skip).