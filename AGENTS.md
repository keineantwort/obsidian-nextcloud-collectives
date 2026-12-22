# AGENTS.md – Notes for coding agents

Project: Obsidian plugin that syncs Nextcloud Collectives bidirectionally with a vault.
**Authoritative description: [`docs/architecture.md`](docs/architecture.md).** Read it before any work. If code and architecture disagree, the architecture wins; deviate only after asking, and then update the document in the same PR.

## Way of working

- One issue (Forgejo, prefix `ONC-`) or one coherent topic per branch and PR. Branch name: short kebab-case, e.g. `onc-12-conflict-copy-update` or `docs-install-brat`.
- Split the work into meaningful commits; one PR, several commits.
- Unclear requirements: ask instead of guessing.
- Architecture decisions live in `docs/adr/`. Read the relevant ADR before deviating; record new or changed decisions as a new ADR in the same PR (template `docs/adr/template.md`).
- Before building your own solution for auth, WebDAV conflicts or mobile triggers, look at the reference projects in architecture §15. Code taken over only with a compatible licence and attribution.
- When done: update `docs/architecture.md` if behaviour or structure changed, record API findings in `docs/api-notes.md`, and update the README and the user manual (`docs/user/en/`, `docs/user/de/`) for user-visible changes (ADR 0025).

## Commands

```bash
npm install
npm run dev          # esbuild watch, writes main.js (and copies it into dev-vault/ if present)
npm run build        # type check + production build
npm run lint         # ESLint incl. eslint-plugin-obsidianmd
npm test             # Vitest (unit)
npm run test:int     # integration tests, needs the running test server
npm run test:perf    # performance test (500 pages, several minutes), needs the running test server
npm run nc:up        # start the Docker test server (scripts/dev-nextcloud)
npm run nc:down
```

## Hard rules

1. The plugin must run on mobile: no Node modules (`fs`, `path`, `crypto` from Node, `http`), no Electron, no `fetch`. HTTP only through `requestUrl` from `obsidian`, hashing through `crypto.subtle`, XML through `DOMParser`.
2. File access only through the vault API (`app.vault.process`, `app.fileManager.processFrontMatter`, `app.fileManager.renameFile`). No direct adapter access to notes.
3. `src/sync/planner.ts` and everything in `src/mapping/` stay free of Obsidian and network imports and are fully unit-tested.
4. Never overwrite or delete user data without asking. When in doubt, create a conflict file.
5. No credentials in logs, fixtures, tests or commits. Anonymize fixtures.
6. Integration tests only against the local Docker test server, never against production servers.
7. TypeScript `strict`; no `any` without a comment giving the reason.
8. New dependencies only if they run without Node and are small; justify them in the PR.

## Definition of done

- The issue's acceptance criteria are met.
- Every pull request against `main` carries exactly one of `release:major`, `release:minor`, `release:fix`, `release:none`, chosen from what users notice (the maintainer sets the label; see `docs/release.md`). User-visible changes have a new entry under `## Unreleased` in `CHANGELOG.md`; `release:major`/`minor`/`fix` require it. The version files (`manifest.json`, `package.json`, `package-lock.json`, `versions.json`) are never edited by hand – the release workflow raises them (ADR 0039).
- `npm run build`, `npm run lint`, `npm test` and `npm run test:int` are green.
- New logic has tests; planner cases are tested individually.
- Docs updated: architecture, ADR, API notes as needed; README and user manual in English **and** German for user-visible changes, settings reference (`docs/user/*/settings.md`) for every added or changed setting.
- PR description: what was implemented, what was tested manually (desktop/mobile), open points.

## Manual acceptance

Binding for every change with a visible or operable effect in Obsidian (UI, notices, settings, sync results a user sees). The owner accepts such a change in the PR preview ([ADR 0035](docs/adr/0035-pr-preview-with-manual-acceptance.md)): Obsidian in the browser with the PR build, a test Nextcloud and the test case of the PR, linked in a comment on the PR.

- **Planning:** the plan contains a test case with the starting state (vault content, server state), the steps on desktop and mobile, and the expected result of each step.
- **Implementation:** the test case ships as data in `tests/acceptance/onc-<issue>/` (the number of the issue, e.g. `onc-69` for ONC-69): `vault/` (files for the test vault; the plugin itself and its settings are always those of the PR build), `collective/` (pages for the test collective `ONC Preview`; `Readme.md` is its landing page, `A.md` a page, `A/B.md` a subpage – a format for writing cases by hand, not the folder-note layout of the vault), and the guide as `guide.en.md` and `guide.de.md`. Example: [`tests/acceptance/onc-69/`](tests/acceptance/onc-69/). The preview seeds the cases the PR adds or changes. Several cases in one PR share the vault and the collective; on overlapping files the case with the higher number wins, so keep one case per PR where possible.
- **Guide:** in English and German; it says what is checked, in which order, and how to tell success from failure.
- **PR:** the description links the preview and the guide (section "Manual acceptance" of the [PR template](.forgejo/pull_request_template.md)). Ports follow from the PR number `<pr>` (not the issue number), so the links are known when the PR is opened: Obsidian `https://192.168.6.138:<10000+pr>`, Nextcloud `http://192.168.6.138:<11000+pr>` with the throwaway accounts of `scripts/dev-nextcloud/.env.example` (`alice`, admin `admin`). The preview comment on the PR is authoritative. A PR from the factory fork `planet-express/nextcloud-collectives` gets no preview comment ([ADR 0042](docs/adr/0042-pull-requests-from-the-factory-fork.md)): there the links are in the PR description and in the log and summary of the Preview run, which is authoritative.
- **Review:** a missing test case or guide for a change with a visible effect is a blocker.
- **Exception:** changes without a visible effect (internals, CI, documentation) need no test case; the PR says so in one sentence.

## Code style

- Files and modules as in architecture §5.
- Small, pure functions; side effects bundled in the `executor` and in `main.ts`.
- User texts (notices, settings, modals) only through `src/i18n/` in English (`en.ts`) and German (`de.ts`), see ADR 0013.
- Code, comments, test names and documentation in English (ADR 0025).
- Errors through the classes in `src/util/errors.ts`, not raw strings.
