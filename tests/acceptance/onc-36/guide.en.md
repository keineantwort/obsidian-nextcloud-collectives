# ONC-36: Lost answer to "create page" – acceptance guide

What this checks: when the server created a page but the answer never arrived (connection dropped right after the
create request), the next sync does not produce a second page or an empty conflict copy. It links the note to exactly
that empty page and uploads its text – and only there: a page that already holds text, two empty pages with the same
name, and a file an open collision already holds are never adopted and never overwritten. The links are in the "PR
preview: ready" comment of the pull request. Nextcloud: user `alice`, password `local-alice-pw` (admin: `admin` /
`local-admin-pw`), the throwaway accounts of `scripts/dev-nextcloud/.env.example`.

## Starting state

- Vault: only the collective folder `ONC Preview` with its landing page (pulled by the setup), plus these two guides in
  the vault root. No note named `Recovered …` anywhere.
- Server: the collective `ONC Preview` of the user `alice` with exactly its landing page. No page named `Recovered …`.
- The setup has already run one sync.

The steps below build the state right after a lost create answer **by hand**: a note without `nc_page_id` in the vault
and an empty page of the same name on the server. Automatic sync is off while you build it, so the plugin cannot create
its own page for the note before both sides exist.

## Desktop (Obsidian in the browser)

1. Open the Obsidian link. Accept the certificate warning once (self-signed); there is no login.
   - **Success:** Obsidian shows the vault without a vault picker and without a "trust the author" dialog.
   - **Failure:** a vault picker, restricted mode, or a black screen.
2. Open Settings › Nextcloud Collectives Sync and in the section "Automatic sync" turn **off** "Sync on startup",
   "Sync when returning to Obsidian" and "Sync after changes" (set "Sync interval (minutes)" to 0).
   - **Success:** the settings show the switches off; no sync starts by itself from now on.
3. In `ONC Preview`, create the note `Recovered desktop.md` with this text (and nothing else, no properties):

   ```
   This text was written in the vault before the sync (ONC-36 desktop).
   ```

   - **Success:** the file list shows `ONC Preview/Recovered desktop.md`; no sync starts by itself.
   - **Failure:** a sync notice appears and the note shows `nc_page_id` below – automatic sync was not off.
     Turn it off and start over from "Starting state" (see Reset).
4. Open the Nextcloud link, sign in as `alice` / `local-alice-pw`, go to Collectives › ONC Preview and create a new page
   `Recovered desktop` below the landing page. Leave its text **empty** and leave the page (navigate away).
   - **Success:** the page `Recovered desktop` is listed and shows no content of its own.
   - **Failure/Note:** if the editor has written anything into the page (even a space), the recovery in the next step
     correctly refuses to take it over – that is the "page with text" rule. Delete the page and create it again without
     typing in the editor.
5. In Obsidian, run "Sync now" once (command or the ribbon icon).
   - **Success:** one sync notice without errors and without a conflict. `Recovered desktop.md` keeps its text and a
     look at its source (frontmatter) shows `nc_page_id` with the ID of the page in Collectives. In Nextcloud, the page
     `Recovered desktop` now shows the line from the note. Exactly one page named `Recovered desktop` exists in
     Collectives; the vault has no `… (Konflikt …)`/`… (Conflict …)` file and no `Recovered desktop (2).md`.
   - **Failure:** a "Recovered desktop (2)" page, a "Recovered desktop (2).md" note, or a conflict copy next to the
     note – the recovery did not engage. A "Recovered desktop (Konflikt …).md" beside the note means the recovery ran
     but the server page was not empty (step 4).
6. Run "Sync now" again.
   - **Success:** the notice reports the sync as done, nothing is uploaded or downloaded again (0 changed), no second
     page and no conflict copy appear.

## Mobile (phone on the LAN or VPN)

7. In Obsidian on the phone, create a **new, empty vault**. Download `main.js`, `manifest.json` and `styles.css` from the
   links in the comment into `<vault>/.obsidian/plugins/nextcloud-collectives/` and enable the plugin. In the plugin
   settings, enter the Nextcloud link as the server and sign in as `alice` (Login Flow).
   - **Success:** the plugin is enabled and signed in; after "Sync now" the folder `ONC Preview` appears with the
     landing page and the pages `Recovered desktop` (with its text) from the desktop steps.
8. On the phone, turn off the automatic sync settings as in step 2. Create the note `ONC Preview/Recovered mobile.md`
   with this text:

   ```
   This text was written in the vault before the sync (ONC-36 mobile).
   ```

   In Nextcloud (phone browser or desktop), create an **empty** page `Recovered mobile` below the landing page. Then run
   "Sync now" on the phone.
   - **Success:** as in step 5: one page `Recovered mobile`, its text is the line from the note, the note has the
     `nc_page_id` of that page, no `… (2)` and no conflict copy.
   - **Failure:** as in step 5.

## Ambiguous case (two empty pages with the same name)

9. In `ONC Preview`, create the note `Recovered twin.md` with this text:

   ```
   This text was written in the vault before the sync (ONC-36 twin).
   ```

   In Nextcloud, create **two** empty pages, both titled `Recovered twin`, below the landing page (create one after the
   other; the page created first has the lower ID). Then run "Sync now".
   - **Success:** the plugin links **none** of the two pages to the note (`Recovered twin.md` keeps no `nc_page_id`) and
     overwrites neither page (both stay empty in Collectives). One conflict copy `Recovered twin (Konflikt …).md` with
     the empty text of the page with the **lower** ID appears next to the note, and the second page comes into the vault
     as `Recovered twin (2).md`. The decision is left to you.
   - **Failure:** the note was linked to one of the pages although two candidates existed, or a page received the text
     of the note.
10. Optional, to finish cleanly: open the command "Show conflicts" (or click `NC ⚠︎ 1` in the status bar) and choose
    **Keep local** for the collision.
    - **Success:** the note `Recovered twin.md` is linked to the page with the lower ID and the next sync uploads its
      text to that page; the conflict copy goes to the trash. `Recovered twin (2).md` and its page stay for you to
      merge or delete by hand.

## Reset (to run a step again)

- In the vault: delete the `Recovered desktop.md`, `Recovered mobile.md` and `Recovered twin.md` notes, any
  `… (2).md` notes and any conflict copies (`… (Konflikt …)`); also empty the Obsidian trash of those names.
- In Collectives: trash the pages `Recovered desktop`, `Recovered mobile` and **both** `Recovered twin` pages
  (Collectives › ONC Preview › each page › Delete page), so only the landing page remains.
- Then run the starting steps of the section you want to repeat (with automatic sync off).
- Total reset: closing (or merging) the pull request deletes the preview and all its data.

## Clean up

Nothing to do: closing or merging the pull request deletes the preview and its data.