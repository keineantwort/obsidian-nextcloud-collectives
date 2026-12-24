# 0043 – Skip build and preview for documentation-only pull requests

- Status: proposed
- Date: 2026-12-24
- Related: [0029](0029-skip-integration-tests-for-documentation-on-main.md), [0035](0035-pr-preview-with-manual-acceptance.md), [0039](0039-release-version-from-pr-labels.md), [0042](0042-pull-requests-from-the-factory-fork.md), issue ONC-95

## Context

Documentation-only pull requests do not need a plugin build or a running preview, but both consume runner time. The required build check must still report a result, and a preview from an earlier push must not remain available as if it represented the current pull request. The decision must cover the entire pull request, including changes before the latest push, and must fall back to the full run when the comparison is uncertain.

## Decision

- **Conservative classification:** `scripts/ci/docs-only.mjs` accepts only regular root-level `*.md` files and regular Markdown or PNG, JPEG, GIF, SVG, WebP or AVIF files below `docs/`. Other paths, including `tests/acceptance/`, configuration and scripts, require the full run. Renames are examined as deletion and addition; symlinks, type or mode changes, empty diffs and unrecognised changes require the full run.
- **Complete, verified diff:** the helper reads the event base and head commits, requires complete history, both commit objects, a unique merge base and a non-empty parseable diff from that merge base to the event head. In `head` mode the checkout must equal the event head. In `merge` mode the checkout must have the event base and head as its two parents, and its diff against the base must also qualify. Missing or inconsistent evidence, Git errors or inability to start the helper lead to the full run. Its output is `docs` or `full`; callers skip only on successful execution and `docs`.
- **Required CI check:** on a confirmed documentation-only pull request, `ci.yml` keeps the `build-and-test` job and reports the reason in the log and summary, while skipping cache, dependency installation, build, lint and unit tests. Pushes to `main` still run the full job and preserve the mirror and release paths. This changes the pull-request CI choice in [0029](0029-skip-integration-tests-for-documentation-on-main.md); its integration and nightly rules remain separate and unchanged. The label and release rules of [0039](0039-release-version-from-pr-labels.md) remain in force.
- **Preview:** `preview.yml` checks out the event head with full history, fetches the base and classifies in `head` mode before deployment. For confirmed documentation-only changes it skips CI waiting, npm, build and container startup; for PR numbers 1–999 it invokes the existing teardown and reports removal only after success. Outside that range it skips removal with a reason; real teardown errors fail the job. Fetch or classification uncertainty uses the normal deploy path, whose acceptance-case comparison uses the event base commit. Close and scheduled cleanup remain unchanged. This narrows the deployment rule in [0035](0035-pr-preview-with-manual-acceptance.md) for documentation-only pull requests.
- **Factory fork:** the allowed fork and `pull_request` trust boundary of [0042](0042-pull-requests-from-the-factory-fork.md) remain unchanged. Its preview removal uses `PREVIEW_COMMENT=false` and writes the status to the log and summary; internal pull requests keep their preview comment. Fork jobs gain no secrets or write permissions.

## Alternatives considered

- **Always run build and preview** – preserves the earlier behaviour but wastes resources on changes that cannot affect the plugin or acceptance data.
- **Skip by workflow path filters or inspect only the latest push** – can omit the required check or miss earlier changes in the pull request.
- **Treat every file below `docs/` as documentation** – unknown formats or file types could bypass checks; the explicit allowlist makes uncertainty visible as a full run.
- **Leave an existing preview running** – it would display an older PR state and mislead reviewers.

## Consequences

- positive: confirmed documentation-only pull requests keep a successful required check without allocating build and preview resources, and obsolete previews are removed.
- negative / cost: unusual documentation file types and uncertain history trigger the full run; the allowlist and classifier need tests and maintenance as documentation formats evolve.
- negative / cost: preview removal depends on the existing Docker teardown; a real failure remains visible instead of claiming success.
- follow-up work: review the decision with ONC-95 and verify the resulting workflows and tests in CI.
