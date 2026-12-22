# 0042 – Pull requests from the factory fork: release label check and preview run, no preview comment

- Status: accepted
- Date: 2026-12-22
- Related: extends points 4 and 5 of [0035](0035-pr-preview-with-manual-acceptance.md); [0039](0039-release-version-from-pr-labels.md), `docs/ci-runner.md`, `AGENTS.md` section "Manual acceptance"

## Context

The Paperclip factory pushes its branches to the fork `planet-express/nextcloud-collectives` and opens pull requests against this repository. Jobs of a pull request from a fork get no repository secrets, and their workflow token is read-only.

Two workflows only ran for pull requests from this repository. The required check `PR release label / check` would be skipped for the fork, and there would be no preview for the manual acceptance (ADR 0035). The preview also needs two things a fork does not offer: a head commit on a branch of this repository, and a token that may comment.

## Decision

1. **Exactly one fork is allowed.** `pr-release-label.yml` and `preview.yml` run when the head repository is this repository or `planet-express/nextcloud-collectives`. Every other fork stays excluded, as before.
2. **The trigger stays `pull_request`**, never `pull_request_target`: jobs that run code of a pull request get no secrets and no token with write access.
3. **The release label check is otherwise unchanged.** The checker still comes from the base revision, and the read-only token is enough to read the labels.
4. **The preview checks out `refs/pull/<nr>/head`** of this repository and then the head commit of the run. This works for branches here and in the fork.
5. **No preview comment for the fork.** The workflow sets `PREVIEW_COMMENT=false`; `preview.mjs` then writes the same text to the job log and the job summary. Deploy and teardown stay green. Pull requests from this repository keep their comment. The nightly cleanup runs in this repository and may still comment on any pull request whose preview it removes.

`ci.yml` and `integration.yml` need no change: they use no secrets on pull requests, check out the pull request ref and fetch the base branch from this repository.

## Alternatives considered

- **`pull_request_target` for the comment** – runs with secrets and a write token next to code of the pull request; one mistake in the workflow is enough to mix them.
- **A separate workflow or bot account that comments** – another token to look after for one comment; the ports follow from the PR number anyway.
- **Allow all forks** – the preview runs code of the pull request on a host runner; that stays limited to known authors.

## Consequences

- positive: the factory needs no write access to this repository, and its pull requests get the same checks and the same preview.
- negative / cost: for pull requests from the fork, the links are one click further away, in the Preview run instead of a comment.
- negative / accepted risk: as in ADR 0035, the code of a pull request runs on the host runner, now also for this one fork.
- negative / cost: the name of the fork is in both workflows; renaming the fork means changing both.
