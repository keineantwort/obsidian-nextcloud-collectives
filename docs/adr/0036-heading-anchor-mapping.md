# 0036 – Links: heading anchors mapped over the target's headings

- Status: accepted
- Date: 2026-12-05
- Related: architecture §9.2–9.3, [0020](0020-links-index-anchors-and-hash.md), [0008](0008-link-format-on-push.md), issue ONC-40

## Context

Since ADR 0020 the anchor of a page link is adopted unchanged (URL-encoded in the remote format), without slug↔heading
mapping. Links to headings with umlauts or spaces therefore do not jump to the right heading in Obsidian or in
Collectives. The rule the server uses is now verified (`docs/api-notes.md` §13): Collectives renders pages with
the Text app, whose `extractHeadings` gives every heading `h-` + `slug(text)` (`slug` 11.0.1/12.0.1) and appends
`--1`, `--2` for later headings with the same slug base on the same page. How Obsidian resolves a heading link that two
heading texts could claim (`A B` and `A-B`, or a later identical heading) is not established.

## Decision

- `src/mapping/links.ts` (pure) maps anchors in both directions over the **heading texts of the target page** in document
  order (`LinkTarget.headings`; `undefined` = not known). `slug` (the npm package Text bundles) builds the server
  anchors; the texts are invisible code (no Obsidian, no network).
- Remote → local: a server anchor that belongs to a heading becomes `[[Page#heading text]]`; the anchor stays as it is
  where no heading generates it, where a wikilink spelling could address a different heading first (later identical
  duplicates, and pairs like `A B` and `A-B`), or where the heading text cannot be written as a wikilink (a `|`
  separates the alias, brackets and newlines break the link).
- Local → remote: a heading link becomes the server anchor of the heading it names, looking it up exactly **and**
  separator- and case-insensitively (spaces and hyphens folded, the case ignored). Only where both readings give the
  same heading is a destination established; otherwise the fragment stays (URL-encoded) as it is. That keeps the anchors
  of a different heading text with the same slug base (such as `A B` and `A-B`) unchanged instead of guessing.
- A pass supplies the heading texts on demand (`src/sync/headings.ts`): those of the page whose text is read, and of the
  pages its anchor links point to, from the note if there is one, else from the server text. Links to pages without a
  local file are never converted and their texts are not read. Every text that is hashed or converted is mapped with the
  same knowledge, conflict resolutions included; unknown headings degrade to the unchanged anchor.
- Hashing stays over the remote format with this context (ADR 0020). Server-form anchors round-trip identically with or
  without heading knowledge, so base and hash values stay stable across repeated sync once both sides hold the same text.

## Alternatives considered

- **Keep the anchors unchanged (ADR 0020)** – leaves ONC-40 open: links to headings with spaces or umlauts do not jump.
- **Map every slug collision by document order** – would decide the `A B`/`A-B` case by guess; the destination in Obsidian
  is not established for that pair.
- **Fetching all page texts at the start of every pass** – correct but one WebDAV GET per page and pass; the on-demand
  supply costs requests only where anchor links actually exist.

## Consequences

- Links to headings jump to the intended heading in Obsidian and in Collectives, including texts with umlauts, spaces
  and punctuation.
- Where the destination cannot be established (unknown headings, later identical duplicates, `A B`/`A-B`-style pairs,
  headings a wikilink cannot spell) the anchor is kept; the link to the page still works.
- Risk: the line-based extractor mirrors Text's `extractHeadings`, but Text parses the Markdown AST. Where the two
  disagree (headings in list items, nested `details` regions and the like), the `--N` counters of a page can shift and an
  anchor can be mapped to the wrong heading text instead of staying unchanged; see `docs/api-notes.md` §13.
- If a linked heading is renamed or removed, the anchor of the linking pages follows on their next conversion (a one-time
  upload, like the link text after a page rename, ADR 0020).
- The heading texts of a run come from the notes and server texts it reads; a target page whose text cannot be read gets
  no mapping (anchors unchanged) and no extra write.