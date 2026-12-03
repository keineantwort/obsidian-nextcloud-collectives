# 0033 – The label `factory:go` hands an issue to the Paperclip factory

- Status: accepted
- Date: 2026-12-03
- Related: [docs/ci-runner.md](../ci-runner.md), workflow `.forgejo/workflows/factory-go.yml`

## Context

During the pilot of the Paperclip software factory "Planet Express", this repo is worked on by AI agents. An issue
must only be implemented once the owner has explicitly released it; a half-finished story must not start a run.
Forgejo cannot restrict who sets a particular label: everyone with write access, including the factory's bot account,
can set any label.

## Decision

- The go is the label `factory:go` on an issue, set by the owner.
- The workflow `factory-go.yml` runs on `issues: labeled`. Only if the label is `factory:go` and the sender is the owner,
  it posts repo, issue number, title and URL to the webhook of the Paperclip routine of this project. The routine
  creates a task for the coordinator.
- URL and bearer token of the routine are the repo secrets `PAPERCLIP_GO_URL` and `PAPERCLIP_GO_TOKEN`.

## Alternatives considered

- **Repository webhook straight to Paperclip** – keeps the secret out of the repo, but every label change in the repo
  would start a paid agent run that has to discard it.
- **Agents poll for the label** – regular paid runs without work, and the go arrives late.

## Consequences

- positive: other labels, other users and labels on pull requests start nothing.
- negative / cost: the secrets are available to workflows of this repo, so a workflow on a branch of the bot could read
  them and fire the routine without the owner's go. The damage is limited to unwanted work: merging stays with the
  owner (branch protection). A second check (the coordinator reads the issue timeline before starting) follows with the
  factory's Forgejo skill.
- follow-up work: none in the plugin code.
