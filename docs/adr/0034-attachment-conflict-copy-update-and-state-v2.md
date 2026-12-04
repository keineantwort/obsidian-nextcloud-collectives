# 0034 – Update attachment conflict copies in place, sync state schema version 2

- Status: accepted
- Date: 2026-12-04
- Related: architecture §6.3, §8, §9.4, [ADR 0021](0021-attachments-embeds-index-and-reconciliation.md), [ADR 0027](0027-update-existing-conflict-copy.md), issue ONC-44

## Context

[ADR 0027](0027-update-existing-conflict-copy.md) makes the plugin update the existing conflict copy of a page when the server changes again while the conflict is open, and names attachment conflict copies as follow-up work. For an attachment changed locally every further server change until now created one more copy (`name (Conflict …).png`), because the attachment sync state recorded no path of the copy (`executorAttachments.ts`). The state therefore cannot tell an untouched copy from one the user edited, which is the condition ADR 0027 uses before it writes into a copy.

## Decision

- `AttachmentState` gains `conflictPath: string | null`: the path of the attachment's current conflict copy, or null. While it is set, `hash` is the sha256 of the server bytes **last stored in that copy** (the value every conflict copy already writes into `hash`), so the copy itself can be checked against it. No second field is needed ([ADR 0016](0016-pull-text-based-frontmatter-and-sync-state.md) documents the same pair for pages: `conflictPath` next to the hash of the held server version).
- The state file gets `schemaVersion: 2`. A valid version-1 state is widened on load by giving every attachment `conflictPath: null`; all other data is kept and the state is used as before — never "starting without state". Copies found in the vault are neither looked for (`isConflictFileName` is not used for this) nor deleted.
- If a locally changed attachment's server file changes again, the recorded copy is written **into** (same path, the name keeps its first timestamp) only if it still lies in the uploadable area (`isUploadable`) and still holds exactly the last stored server bytes. The check is one read and one hash, with the mtime of the file held across it; if the file is gone, was edited, changed during the check, lies outside the area, or the read fails, nothing is written there and a new copy is created as before (`writeConflictCopy`). An error therefore never overwrites user data (AGENTS rule 4).
- Regular adoption (the vault file now holds the new server bytes, or it equals the base and takes them), a fresh download or upload of the file, and deletions drop or reset `conflictPath`. Old copies stay where they are.
- The run counts every such event as a conflict (`result.conflicts`) and logs "Attachment conflict copy created" or "Attachment conflict copy updated", like pages in ADR 0027. Unchanged server versions still transfer nothing (ETag compared), so an open copy does not multiply runs.

## Alternatives considered

- **One conflict object `conflictPath: { path, hash }` per attachment** – the copy's server hash would be stored twice (`hash` already holds it in a conflict) and the field name would not match its content. Rejected: the state holds the path and the hash, as it does for pages.
- **Always a new copy, as before** – no schema change, but a page edited often in the browser collects one copy per sync and only the newest is ever resolved.
- **Always overwrite the copy** – simpler, but an edit the user made in the copy (for example while merging by hand) would be lost without asking.
- **Delete the old copy when a new one is written, or guess copies by name** – removes or adopts files the plugin cannot vouch for ("do not infer or delete old conflict copies").
- **Rename the copy to the time of the latest server version** – as in ADR 0027 rejected: it renames a file the user may have linked.

## Consequences

- positive: one conflict copy per attachment, however often the server changes; the copy always shows the current server version; the first timestamp in the name stays.
- negative / cost: one extra read and hash of the copy per conflict run. Timestamps of pages' copies are not comparable: the name shows the time of the first conflict. A copy the user edited stays, and only the newest copy is recorded, so an older one has to be deleted by hand. Binary files have no atomic read-modify-write in the vault API (`vault.process` is text only), unlike the text copies of pages in ADR 0027; the check of hash and mtime immediately before the write protects against every change but one in the very same moment.
- follow-up work: none for this issue; the migrated state is written back in version 2 at the next change of the state file.
