# 0039 – Page sync: content-only scoped runs with full context

- Status: proposed
- Date: 2026-12-16
- Related: architecture §5, §7.1, §7.2, §11; issue ONC-34; supersedes the scoped-run deferral in [ADR 0022](0022-automation-mutex-login-flow-and-throttled-saving.md)

## Context

ADR 0022 chose a full run after a local change and deferred “Sync current page”. ONC-34 adds that command and a sync limited to the pages changed in a debounce window. A page still needs global context: links can point into other collectives, parent folders determine placement, and name collisions only appear in the complete listing. Automatic runs must preserve existing conflict and deletion safeguards and must not silently start an initial sync.

## Decision

- A scoped run is content-only. Local and remote page listings remain complete, providing the same link index, path and parent context, and collision checks as a full run. Remote-change comparison and trash search are skipped. The run takes one pass and asks no questions.
- `planSync` remains unchanged. A pure filter keeps only `push`, `update`, `updateMeta`, and `attachments` operations for target pages. Operations and proposals for unrelated pages remain for a later full run. If a target page needs a structure operation or a decision, the scoped plan executes nothing and a full run follows. Manual runs keep their confirmations; automatic runs remain quiet.
- The dirty queue consumes only target keys through `DirtyQueue.take`. An automatic change window targets all changed, known pages; an unresolved changed note turns the same request into a full run. Create, rename, and delete events request full runs. Concurrent requests merge with manual priority over automatic and full priority over scoped; scoped page sets combine. A scoped request received during a full run causes a subsequent full run.
- “Sync current page” targets the active, already linked page. It is offered in the command palette and the page's file and editor context menus. An ineligible note receives a localised explanation; a page with an open conflict points to conflict resolution. No new setting is added.

## Alternatives considered

- **Scan only the page or its collective:** rejected because links, placement, and collisions need context from all collectives.
- **Put scope inside the planner:** rejected because it would change the pure planner and each planning path.
- **Keep every change as a full run:** rejected because it performs content and attachment work on unrelated pages and does not provide the requested page command.

## Consequences

- Unrelated pages are not transferred or modified by a scoped run; ETag and conflict safeguards remain in force for targets. Structure work and unresolved decisions retain full-run semantics.
- Page listings are still fetched for every collective, so this decision does not promise a cheaper listing. A future ETag or delta approach can be considered separately.
- This decision supersedes ADR 0022's deferral of “Sync current page” and its rule that a debounced edit starts a full run. The user manual, architecture, and acceptance guide describe the new behavior.