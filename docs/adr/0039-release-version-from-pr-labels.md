# 0039 – The version comes from the PR labels; the release workflow pushes the version commit

- Status: accepted, supersedes the release decision of [0032](0032-release-workflow-sets-the-tag.md) and [0037](0037-release-on-every-push-to-main.md) in the points named below
- Date: 2026-12-18
- Related: [0023](0023-release-version-check-log-and-ci.md), [0026](0026-required-checks-and-retried-app-install.md), [0029](0029-skip-integration-tests-for-documentation-on-main.md), [docs/release.md](../release.md), issue ONC-83

## Context

Since ONC-76 (ADR 0037) the release workflow runs after every push to `main`, but it only ships a version that someone has raised in `manifest.json` before the merge. Since 0.3.4 no version has been raised that way, so nothing has been released although merged changes are waiting. ONC-83 asks for the version to be increased automatically from a statement every pull request makes about its release impact.

The Forgejo instance has no usable `GET /repos/{owner}/{repo}/commits/{sha}/pulls` (404); `pulls?state=all` does carry `merged`, `merge_commit_sha` and `labels` per pull request. A run that publishes after a pushed version commit must not ship a second, different version when it is retried or when that push triggers the workflow again.

## Decision

- **One release label per pull request is mandatory.** Every pull request against `main` carries exactly one of `release:major`, `release:minor`, `release:fix`, `release:none`; other labels (e.g. `factory:do-not-merge`) do not count. `check-pr-release.mjs` enforces this as a required check on every pull request event (`opened`, `synchronize`, `reopened`, `labeled`, `unlabeled`, no paths filter, so that a label change is re-evaluated while the pull request is open). For the first three labels the pull request adds a new entry under `## Unreleased` in `CHANGELOG.md` (a line missing from the base branch's section; `release:none` needs none).
- **The decision anchor is the last pure `x.y.z` tag on `main`** (`git describe`, no `v` prefix). `scripts/release-decision.mjs` exports `decideBump` with the facts `version` (manifest), `lastTag`, the labels of the merged pull requests since that tag and whether a commit `Release <version>` already exists:
  - `manifest.version == lastTag`, nothing published: the highest of the applied `release:major` / `release:minor` / `release:fix` wins. `0.x` follows Semver: major → `1.0.0`, minor → next `0.x.0`, fix → next `0.x.y`; above `0.x` Semver as usual. Without such a label (no label, `release:none`, unknown labels, direct pushes) the run ends green without a bump.
  - `manifest.version != lastTag` with a unique commit `Release <version>` on the history: an already pushed, unpublished version commit. It is published unchanged, **without a second bump** – on a retry after a failure behind the push and on the push trigger of the run that pushed it. Pull requests merged in between are not taken into this version; the following run raises a new version for them.
  - `manifest.version != lastTag` without such a commit (not found or not unique): the run fails with a clear message. A repository without any `x.y.z` tag fails the same way.
- **Pull request collection** over `pulls?state=all`, paginated (`limit`, `Link: rel="next"`), only `merged: true` and only when the `merge_commit_sha` is reachable in `git rev-list <last-tag>..HEAD`. Fallback for the existing merge style: the number `(#N)` in the merge commit subject. Unassignable commits and direct pushes contribute no labels (`scripts/release-prs.mjs`, exported `mergedReleaseLabels`).
- **After the green checks of the merge commit** (CI, integration tests, mirror): the run changes the four version fields (`manifest.json`, `package.json`, both `package-lock.json` fields and `versions.json`) and renames the `## Unreleased` section of `CHANGELOG.md` to `## <version> – <date>` with the date in **UTC** (`scripts/bump-version.mjs`), re-checks consistency including both lockfile fields (`scripts/check-release.mjs`), commits **without `[skip ci]`** and pushes the commit with the subject `Release <version>` to `main`. A rejected push ends the run without tag and release.
- **Tag and releases point at the version commit**, never at the commit that triggered the run: in the bump path the commit the run just pushed (`git rev-parse HEAD`), in the publish path the found `Release <version>` commit. Before the publication the run waits for the checks of that commit as well, so that only a checked state is shipped. `scripts/release-notes.mjs` takes the commit as `target_commitish`.
- **Publication states of the version to be published** stay as in ADR 0037: a partial publication (only some of tag, Forgejo release, GitHub release) fails in every case and names the leftovers to delete by hand; a complete publication is never released twice. The rollback rules stay.
- The workflow shell only collects facts (event, versions, tag/release existence, commit history); the decisions are the pure functions in the release scripts (`decideRelease`, `decideBump`, `findVersionCommit`), unit-tested in `tests/unit/`.

## Alternatives considered

- **Keep raising the version by hand** (ADR 0032/0037) – after ONC-76 it rarely happened; nothing reached users since 0.3.4.
- **Derive the bump from commit messages** (Conventional Commits) – the history does not follow that style; error-prone parsing instead of an explicit, enforceable statement.
- **`commits/{sha}/pulls` for the PR assignment** – does not exist on this Forgejo instance (404, live-checked); promising but the pagination of `pulls?state=all` is small and sufficient.
- **Tag the triggering commit** – after a bump the tag would name a state without the new version files; after a retry it is only accidentally right.

## Consequences

- positive: Every merge ships without a human step beyond the label; the release impact is an explicit, reviewable statement on the pull request; a retried run publishes exactly the version that was decided first; a partial publication stays loud.
- negative / cost: The maintainer creates the four labels and keeps the required check and the label habit; the `RELEASE_TOKEN` user needs push rights on `main` and must be allow-listed at the branch protection so that the version commit is accepted. The version commit is built twice (release run and `ci.yml`), deliberately: the release waits for its checks and uses no `[skip ci]`. Without any `x.y.z` tag the run fails instead of releasing from an unanchored state.
- follow-up work: Owner – the four labels before the merge of ONC-83, the required PR check in the branch protection after it, the push allow-list of `RELEASE_TOKEN`, and watching the first real release run (the branch protection may still reject the version push). `AGENTS.md`, `CONTRIBUTING.md` and `docs/release.md` describe the label and changelog rules for authors.