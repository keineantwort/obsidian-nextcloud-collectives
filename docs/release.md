# Release

A release is a Git tag `x.y.z` (without `v`) that exactly matches the `version` in `manifest.json` (ADR 0023). The release workflow sets the tag itself (ADR 0032) and runs on every push to `main` ([ADR 0037](adr/0037-release-on-every-push-to-main.md)). The version itself is raised by the workflow from the release labels of the merged pull requests ([ADR 0039](adr/0039-release-version-from-pr-labels.md)).

## Procedure

1. **Every pull request against `main` carries exactly one release label**: `release:major`, `release:minor`, `release:fix` or `release:none`. Other labels (for example `factory:do-not-merge`) do not count. The required check `PR release label / check (pull_request)` (`.forgejo/workflows/pr-release-label.yml`) runs on every pull request event including `labeled` and `unlabeled`, so a label change while the pull request is open is re-evaluated. Label and changelog rules ([ADR 0039](adr/0039-release-version-from-pr-labels.md)):
   - `release:major` / `release:minor` / `release:fix`: the pull request adds a **new entry under `## Unreleased`** in `CHANGELOG.md` with the changes users notice (it becomes the description of the release on Forgejo and GitHub, `scripts/release-notes.mjs`). The check accepts a section the base branch does not have yet and fails without a new entry.
   - `release:none`: no changelog entry; the merge does not change the version.
   - **Do not touch the version files by hand** – `manifest.json`, `package.json`, `package-lock.json` and `versions.json` stay on the released version until the release workflow raises them.
2. Pull request to `main`; CI (`.forgejo/workflows/ci.yml`) builds, lints and tests.
3. The merge into `main` starts the release by itself: every push to `main` runs `.forgejo/workflows/release.yml`, direct pushes included ("Run workflow" stays possible, [ADR 0037](adr/0037-release-on-every-push-to-main.md)). Before cache, install and build the run collects its facts (version in `manifest.json`, last pure `x.y.z` tag of `main`, the merge commits and pull request labels since that tag, the publication state) and decides (`scripts/release-decision.mjs`):
   - **Version == last tag**: the highest `release:major` / `release:minor` / `release:fix` of the pull requests merged since the tag sets the new version (Semver, `0.x` included: major leaves `0.x` as `1.0.0`). Without such a label (`release:none`, unknown labels, direct pushes) the run ends green without a version change.
   - **Version != last tag, a commit `Release <version>` exists**: a version commit that was pushed but not published yet (a retry after a failure behind the push, or the second run started by the push itself). It is published unchanged, without a second bump; pull requests merged in between stay out of that version and raise the next one.
   - **Version != last tag without such a commit**: the run fails with a clear message; the same goes for a repository without any `x.y.z` tag.
   - **The version to be published is published partially** (only some of tag, Forgejo release, GitHub release – usually a failed rollback): the run fails and names the leftovers; they have to be deleted by hand before the next run. A complete publication is never released twice.
   The label names travel between the scripts as a JSON array (`scripts/release-prs.mjs` prints one; `scripts/check-pr-release.mjs` and `scripts/release-decision.mjs` take it as their `<labels-json>` argument), never as comma-separated text – a label name may contain a comma and is then one unknown label, never two release labels.
   Then the release chain: wait for the checks of the merge commit (CI, integration tests, mirror; up to 60 minutes, `scripts/ci/wait-for-checks.mjs`), raise the four version fields (`manifest.json`, `package.json`, both `package-lock.json` fields, `versions.json`) and rename `## Unreleased` into `## <version> – <date>` with the date in UTC (`scripts/bump-version.mjs`), check consistency (`npm run release:check`), commit and push the commit with the subject `Release <version>` to `main` (no `[skip ci]`, so its checks really run). A rejected push ends the run without tag and release. After that the run waits for the checks of the version commit as well, builds, lints and tests, and only then sets the tag on the **version commit** (by creating the Forgejo release; `git rev-parse HEAD` in the bump path, the found `Release <version>` commit in the publish path). If a step fails after the tag was set (or the run is cancelled), the last step removes tag and release on Forgejo and GitHub again – only what this run created. If that fails, the log says what to delete by hand (`RELEASE_TOKEN` needs write access to the repository for deleting the tag).
4. `.forgejo/workflows/release.yml` creates the Forgejo release with `main.js`, `manifest.json` and `styles.css`, plus the same tag and release on GitHub ([keineantwort/obsidian-nextcloud-collectives](https://github.com/keineantwort/obsidian-nextcloud-collectives/releases)). BRAT and the community directory read only GitHub. The directory checks for new releases periodically and reviews each one automatically; to check at once, open the entry on [community.obsidian.md](https://community.obsidian.md) and choose "…" › "Check for new releases". Prerequisite: Actions secret `RELEASE_TOKEN` (Forgejo token with write access to releases **and push access to `main`** for the version commit); for GitHub the variable `MIRROR_GITHUB_REPO` and the secret `MIRROR_GITHUB_TOKEN`.
   The release files carry no GitHub artifact attestations: they need an OIDC token of GitHub Actions, which a build on Forgejo cannot get ([ADR 0030](adr/0030-no-github-artifact-attestations.md)).
5. **Before the merge of a pull request with `release:major`, `release:minor` or `release:fix`**: run the checklist `docs/manual-test.md` on iOS and Android – the merge starts the publication without further delay. The version commit pushed in step 3 starts another run of the workflow (concurrency group `release`): it either ends green (the version is published already) or publishes that hanging version state without a second bump (step 3).

## Integration tests across several Nextcloud versions

Each job starts a fresh test server of the respective version (ADR 0024). Runner requirements: [ci-runner.md](ci-runner.md).

| Workflow | What | Versions | When |
|---|---|---|---|
| `integration.yml` | `npm run test:int` | the newest from `TESTED_NEXTCLOUD_MAJORS` (currently 35) and `latest` | every pull request and every push to `main` (each skips its steps if neither source code, tests, test server scripts, dependencies nor the test workflows are affected, `scripts/ci/affects-tests.sh`), "Run workflow" |
| `nightly.yml` | `npm run test:int` | the two before it (currently 33, 34) | nightly on `main` if a merge since the night before affected the tests (not for documentation only, `scripts/ci/affects-tests.sh`); the night from Wednesday to Thursday always; "Run workflow" |
| `nightly.yml` | `npm run test:perf` (500 pages) | all from `TESTED_NEXTCLOUD_MAJORS` and `latest` | as above |

A release does not start integration tests: the tagged state on `main` passed them at the pull request and at the merge. Before a release it is worth looking at the latest run of `nightly.yml`; when in doubt, use "Run workflow" there. The `latest` jobs may be red; they do not block a merge. As long as `nextcloud:apache` is the same image as the current version, they skip their steps (`scripts/dev-nextcloud/latest-is-current.sh`).

**Merging only with green checks**: the branch protection rule for `main` (Repository › Settings › Branches) has "Enable status check" switched on with these required checks:

```
CI / build-and-test (pull_request)
Integration (Nextcloud versions) / Nextcloud 35 (pull_request)
```

With ONC-83 the required check of the release labels joins these (`PR release label / check (pull_request)` of `.forgejo/workflows/pr-release-label.yml`; added to the branch protection **after** the merge of ONC-83, because the check appears on `main` only then).

Not required: the `latest` job (may be red), `CI / mirror-github` (runs only after the merge and stays "pending" on a pull request) and the PR preview (`preview.yml`, [ADR 0035](adr/0035-pr-preview-with-manual-acceptance.md)), which must never block a merge. Because the check is required, `integration.yml` has no paths filter; it reports on every pull request.

- The Nextcloud and app versions (Collectives, Circles, Text) appear in the "Versions under test" step and in the job summary.
- New major version: if the `latest` run shows a new Nextcloud version as green, add the number to `TESTED_NEXTCLOUD_MAJORS` (`src/api/versionCheck.ts`) **and** to the matrices: in `integration.yml` the new version replaces the previous one; the previous one moves to the `integration` job of `nightly.yml` (the oldest drops out there if it is no longer tested), and to the `performance` job of `nightly.yml`. Otherwise `tests/unit/testedVersions.test.ts` fails. Also raise the default `NC_VERSION` of the PR preview in `scripts/preview/docker-compose.yml` ([ADR 0035](adr/0035-pr-preview-with-manual-acceptance.md)). Then replace the required check `Nextcloud <old>` with `Nextcloud <new>` in the branch protection rule, or no pull request can be merged.
- Locally against a second version: `NC_VERSION=35 NC_PORT=8135 docker compose -p nc-test-35 up -d --wait` in the folder `scripts/dev-nextcloud`, then `NC_PORT=8135 NC_VERSION=35 npm run test:int` (performance: `npm run test:perf`); `sh scripts/dev-nextcloud/versions.sh nc-test-35` shows the versions.

## Outside the repo (for the maintainer to do)

These items from ONC-11 and ONC-83 cannot be done through code in the repo (completed ones stay checked off for tracking):

- [ ] **ONC-83 release labels and the required check**: create the four labels `release:major`, `release:minor`, `release:fix` and `release:none` before the merge of the ONC-83 pull request (it carries `release:minor`); merge, then add the required check `PR release label / check (pull_request)` to the branch protection of `main` and check that the `RELEASE_TOKEN` user may push the version commit to `main` (allow-list). The first real release run after the merge is the smoke test for the branch protection.

- [x] **Create the GitHub repository** (description and MIT license see below) and enable mirroring: in Forgejo under Repository › Settings › Actions › Variables create `MIRROR_GITHUB_REPO` (`owner/name`) and under Secrets `MIRROR_GITHUB_TOKEN` (GitHub token, fine-grained, only this repo, permission "Contents: Read and write"). After that `ci.yml` pushes every successful build on `main` to GitHub (without `--force`), and `release.yml` creates the GitHub tag and release with the three files when the release is started. Codeberg is dropped (no code that was predominantly created with AI).
- [x] **BRAT**: works since 0.2.0 (first GitHub release): in BRAT "Add beta plugin" with `keineantwort/obsidian-nextcloud-collectives`. User instructions: README › Installation.
- [x] **Publication in the Obsidian community directory** (ONC-31): listed since 0.3.2 at [community.obsidian.md/plugins/nextcloud-collectives](https://community.obsidian.md/plugins/nextcloud-collectives). Submissions no longer go through a pull request against `obsidianmd/obsidian-releases` (pull requests are disabled there) but through [community.obsidian.md](https://community.obsidian.md): sign in with the Obsidian account, connect the GitHub account, add the repository, agree to the [developer policies](https://docs.obsidian.md/Developer+policies). The directory mirrors its entries about every hour into `community-plugins.json` of `obsidianmd/obsidian-releases`, which the search in the app reads. The README must keep the disclosures the policies require (section "Network use and privacy").
- [x] **Screenshots** (settings, conflict dialog, deletion prompt, file list with emoji, log) for the README, the Obsidian detail page and the community page; without real server names or credentials (ONC-32). In `docs/images/en/` and `docs/images/de/`, taken against the Docker test server; to retake them after UI changes see [scripts/screenshots/README.md](../scripts/screenshots/README.md). The community page takes them over once it is published (ONC-31).
- [ ] **Listing in the community directory**: icon, long description, categories and screenshots (from `docs/images/en/`) under "Edit listing" on the entry's management page at [community.obsidian.md](https://community.obsidian.md); the public page is [community.obsidian.md/plugins/nextcloud-collectives](https://community.obsidian.md/plugins/nextcloud-collectives).

## GitHub repository

- **Description** ("About" field, at most 350 characters): *Obsidian plugin that syncs all Nextcloud Collectives of a server with your vault in both directions – pages, hierarchy, tags, emoji, links and attachments. Conflicts become copies instead of overwrites. Works on desktop and mobile.*
- **Topics**: `obsidian-plugin`, `obsidian-md`, `nextcloud`, `nextcloud-collectives`, `sync`, `markdown`, `webdav`
- **License**: MIT (the `LICENSE` file is in the repo; when creating the repository, add no template and no README/`.gitignore`, so that the first push works without a conflict)
- **Visibility**: public (for BRAT and the store); default branch `main`
- Optionally turn off issues there if feedback should keep going through Forgejo.
