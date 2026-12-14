# 0038 – A lost `POST /pages` response is recognised by title, parent and empty remote

- Status: accepted
- Date: 2026-12-14
- Related: architecture §7.4, [0018](0018-structure-multiple-passes-confirmations-and-placement.md), [0017](0017-push-etag-confirmation-and-conflict-resolution.md), issue ONC-36

## Context

`POST …/pages` creates the page on the server before the plugin records its id. If the response is lost (network, crash), the note still has no `nc_page_id`, the state has no entry, and the next sync sees an unknown remote page. Typically the note sits at the target path of that page: the planner treated it as a colliding user file, left it unlinked, never uploaded its text and wrote a conflict copy of the empty remote text instead. When the note had moved away from the target path, the run pulled the empty page and created a second page for the note (`Title (2)`). No journal before the `POST` exists; the state is written only after the response, so the window cannot be closed from the write side alone.

The fix must link the page to the note and upload its text, without a second page and without a conflict copy, and must never adopt an unrelated or ambiguous page or overwrite remote content (rule 4: never overwrite user data).

## Decision

In the case "unknown remote page whose target path holds a user file without `nc_page_id`" (architecture §7.4, formerly always a conflict copy) the page is **linked to that file** instead, but only when **all** of these hold ([ADR 0018](0018-structure-multiple-passes-confirmations-and-placement.md) keeps the planner pure, the check uses only the listing and the local scan):

1. **Exactly one** unknown page of the same collective has the same `parentId` and the same `pathKey(sanitizeName(title))`. The count runs over all unknown pages of the collective, not over the planned target paths, so same-title siblings never match.
2. `parentId !== 0` – landing pages keep their collective logic (`planFolders`).
3. `page.size === 0` from the page list – only a lost create response guarantees an empty page. A server version that omits `size` or reports it differently falls back silently to the old path (no regression risk).
4. The file path is not the `localPath` of a state entry with status `collision` – the file of an unresolved collision stays its own (architecture §7.4).

The file must also sit where its parent's folder puts it (same collective, same parent, `pathKey` of its stem equal to the sanitized title): a note the user renamed or moved is not claimed.

The executor runs the new operation `recover` (`src/sync/executorContent.ts`) with a GET before every write:

- **Remote empty** – the file receives its `nc_*` fields and the state is saved **before** the upload (like `linkNewPage`), then the note's text is uploaded with `If-Match` of the fetched ETag. A failing upload can therefore never create the page twice. Emoji and tags already in the note become the page's (like for a page just created).
- **Remote equal to the note** – only the link (the upload happened before the lost response).
- **Remote holds other content** – the remote stays untouched, the note keeps its text and is linked; the difference settles in a conflict copy (status `conflict`), nothing is overwritten.
- **412 on the upload** – another client was faster: the state was saved already, so from here on the normal update and conflict procedure of a linked page decides (architecture §7.3). The text the other client wrote is never overwritten.

Ambiguous candidates and all excluded cases keep the previous collision path (conflict copy of the remote text next to the user file, dialog for the resolution).

## Alternatives considered

- **Intent journal before the `POST`** – records exactly which page belongs to which note, but needs a new state schema, a life cycle for entries the server never materialised and cleanup after crashes. Rejected for this change: the recovery rule below covers the window without a schema change, and its worst case (adopting a stray empty page at the same spot) replaces only empty content – exactly what "Keep local" of the conflict dialog produces today.
- **Match by title alone, wherever the file sits** – would link a renamed or moved note to an unrelated page and is an unsafe widening; rejected.
- **Keep the collision path and improve only the dialog** – leaves the note unlinked and its text unuploaded, so the duplicate `(2)` and the silent empty conflict copy stay.

## Consequences

- positive: the window between `POST` and the first state write is fully covered for the common case; the note keeps its text and is linked, the server gets the text, no second page and no empty conflict copy.
- negative / cost: a stray empty page with the same collective, parent and title adopts a user file at its target (only empty content is replaced; afterwards it behaves like any linked page). Pages with foreign content, ambiguous candidates, landing pages, unreachable parents and files of an existing collision are not matched and stay on the old path.
- follow-up work: the same response window exists for `POST /collectives` (`createCollective`) – own issue. A note that was moved away from the target path can still produce the `(2)` duplicate; closing that needs an intent journal, treated as its own follow-up. A crash after the content upload, before the state write, leaves one transient conflict copy of the then-equal text (P3 of the review); accepted for now.