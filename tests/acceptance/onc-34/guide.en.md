# ONC-34: Sync current page and runs for few pages – acceptance guide

What this checks: the command **Sync current page** and the automatic sync after pure text edits write only the changed
pages, while everything else stays exactly as it is. A full run (**Sync now**, startup, interval, returning to the app)
keeps covering the whole vault. Any structural change — a page that needs a rename, a move or a deletion decision —
makes the plugin drop the narrow run and sync the whole vault instead ("This page needs a full sync. Syncing the whole
vault now."). The links are in the "PR preview: ready" comment of the pull request. Nextcloud: the throwaway accounts of
`scripts/dev-nextcloud/.env.example` (`alice`, admin `admin`; the passwords are in that file).

## Starting state

- Vault: the folder `ONC Preview` with the notes `A` and `B` and the blue attachment image
  `ONC Preview/_attachments/A/image.png` (from `vault/`, exactly the texts recorded below), plus the landing page
  `ONC Preview` that came from the server (`collective/Readme.md`). The two guides lie in the vault root.
- Server: the collective `ONC Preview` of the user `alice` with its landing page; `A` and `B` were uploaded by the
  setup's first sync.
- Exact seeded texts:

  ```
  # A

  Page A of the ONC-34 test case with the unique text "onc34-a-unique".

  It links to page B: [[B]]

  ![[ONC Preview/_attachments/A/image.png]]
  ```

  ```
  # B

  Page B of the ONC-34 test case with the unique text "onc34-b-unique".
  ```

- Controlled settings for the first steps (plugin settings → Automatic sync): **Sync interval (minutes)** `0`,
  **Sync on startup** off, **Sync when returning to Obsidian** off, **Sync after changes** off. Turn
  **Sync after changes** on again in step 9. Do not use the ribbon icon or the status bar in these steps — every click
  there is a full sync; the steps name the command on purpose.
- In Nextcloud, texts are checked under "Files" › `.Collectives` › `ONC Preview` (enable "Show hidden files" in the
  Files settings). The uploaded content of `A` is the file `A.md`; the attachment lies in
  `.attachments.<pageId>/image.png` next to it. Text pages are easiest to open with the "Edit" action (plain text view).

## Desktop (Obsidian in the browser)

1. Open the Obsidian link. Accept the certificate warning once (self-signed); there is no login.
   - **Success:** Obsidian shows the vault without a vault picker and without a "trust the author" dialog.
   - **Failure:** a vault picker, restricted mode, or a black screen.
2. Settle the links of the setup, so later steps can compare formats: run **Sync now** once. If the page `A` on the
   server still shows a raw `[[B]]`, append one space to `A` in the vault and run **Sync now** again.
   - **Success:** `A.md` on the server shows the link to `B` as a Markdown link with `?fileId=` (for example
     `[B](B.md?fileId=…)`) and the embed as `![…](.attachments.<pageId>/image.png)`; no `[[` is left. The summary says
     everything is up to date after the last run.
   - **Failure:** `[[B]]` stays on the server, or the summary reports a failed page.
3. Command, local change: open `A`, replace `onc34-a-unique` with `onc34-a-cmd1`, and invoke **Sync current page**
   (command palette; the ribbon icon would run everything).
   - **Success:** a normal summary (for example "Sync complete. Uploaded: 1"); `A.md` on the server now contains
     `onc34-a-cmd1` and no longer `onc34-a-unique`; its link and embed have exactly the format of step 2; `B` is
     unchanged on the server (still `onc34-b-unique`, no other text) and in the vault.
   - **Failure:** `B` was written too, `A` was not uploaded, or the server text of `A` contains `[[`.
4. Command, pending local change of another page: open `B`, replace `onc34-b-unique` with `onc34-b-local`, then open
   `A` and invoke **Sync current page** without changing `A`.
   - **Success:** the summary says that the page is up to date (or uploads nothing); the vault `B` keeps
     `onc34-b-local`, and `B.md` on the server is still `onc34-b-unique` — the command did not carry `B` along.
   - **Failure:** `B` reaches the server, the vault `B` loses its change, or the command reports an error.
5. Full run resolves the pending change: run **Sync now**.
   - **Success:** `B.md` on the server now contains `onc34-b-local`; `A` is unchanged; a normal summary.
   - **Failure:** `B` is still `onc34-b-unique` on the server, or the local change is gone.
6. Cross-collective link: in Nextcloud create a second collective `Other` (Collectives app → "Create new collective")
   with a page `Target` whose text contains `onc34-target-in-other`. Then in Obsidian run **Sync now** once
   (the folder `Other` appears). Open `A` and append the line `See [[Target]].` after the `B` line. Invoke
   **Sync current page**.
   - **Success:** `A.md` on the server contains `See […]` with a link starting with `/apps/collectives/other-` (the
     page `Target` of the collective `Other`), the link to `B` keeps its `?fileId=` format, and no `[[` is left.
   - **Failure:** `[[Target]]` arrives on the server unchanged, the link misses the `/apps/collectives/other-` form,
     or the whole vault was synced without being asked (the run should be limited to `A`).
7. Command, pending remote change of another page: in Nextcloud edit `B` (append the line
   `B on the server: onc34-b-remote`), then in Obsidian replace `onc34-a-cmd1` with `onc34-a-cmd2` in `A` and invoke
   **Sync current page**.
   - **Success:** `A.md` on the server contains `onc34-a-cmd2`; the vault `B` does not contain `onc34-b-remote` yet;
     `B.md` on the server keeps the remote line.
   - **Failure:** the remote `B` change was pulled although nobody asked for `B`, or `A` was not uploaded.
8. Full run brings the remote change: run **Sync now**.
   - **Success:** the vault `B` now contains `onc34-b-remote`; `A` is unchanged; a normal summary.
   - **Failure:** the remote line is still missing in the vault, or one of the two changes of `B` is gone.
9. Automatic runs after text edits: enable **Sync after changes** and set **Wait after the last change (seconds)** to
   `5`. (Leave interval, startup and foreground off.)
   1. Edit `A` (replace `onc34-a-cmd2` with `onc34-auto1`) and stop typing. Do not use any command.
      - **Success:** after about 5 seconds `A.md` on the server contains `onc34-auto1`; no dialog, and (unless
        something needs attention) no summary — the run is quiet. `B` is untouched.
      - **Failure:** `A` does not arrive, a dialog opens, or `B` is written.
   2. Two changes in one window: edit `A` (replace `onc34-auto1` with `onc34-auto2a`) and, within the wait time, edit
      `B` (append the line `B: onc34-auto2b`). Then wait.
      - **Success:** after the wait both lines are on the server (`A.md` has `onc34-auto2a`, `B.md` has
        `onc34-auto2b`) without a dialog.
      - **Failure:** only one of the two arrives.
   3. Structure change triggers the whole vault: create a new note `C` in `ONC Preview` with the text
      `Note C: onc34-auto3.` and wait.
      - **Success:** the note `C` becomes a page of `ONC Preview` on the server (full-run behaviour: the local note
        gets its `nc_page_id`, the text arrives unchanged). The sync is not limited to `A` or `B`.
      - **Failure:** `C` is not created on the server although it is a note inside `ONC Preview`, or the run fails.
10. Conflict on the page of the command: in Nextcloud replace `onc34-auto2a` in `A` with `onc34-a-remote`; in the vault
    replace `onc34-auto2a` with `onc34-a-local` and invoke **Sync current page**.
    - **Success:** no silent overwrite: the vault `A` keeps `onc34-a-local`, and next to it lies the conflict copy
      `A (Conflict …)` with `onc34-a-remote` (mode "Keep both": create conflict copies; change the conflict setting
      before if you want to see a dialog). The summary names the conflict.
    - **Failure:** one of the two changes is gone without a trace, or no conflict copy and no dialog appear.
11. Command on a conflict page: with the conflict still open, invoke **Sync current page** again on `A`.
    - **Success:** "This page has an open conflict. Use the command “Show conflicts” to decide which version to keep."
      and nothing is written. **Show conflicts** opens the dialog with `A`.
    - **Failure:** the command runs anyway, or the notice is missing.
12. Full run stays intact: resolve the conflict in **Show conflicts** (keep either side), then append `B: onc34-full1.`
    to `B` in the vault and run **Sync now**.
    - **Success:** the full runs behave as always: the summary lists what happened, and afterwards vault and server
      agree (including `A`, `B`, `C` and `Other`) with no errors.
    - **Failure:** an error appears, pages are lost, or the full run does not propagate the change.
13. Context menus, the clicked note: the entry **Sync current page** syncs the note you click, even when another
    note is open.
    1. File list menu with another open note: append the line `Menu: onc34-menu1.` at the end of `A`, then open `B`
       and leave it active (do not change `B`). In the file list, right-click `A` and choose **Sync current page**.
       - **Success:** `A.md` on the server contains `Menu: onc34-menu1.`; `B` is unchanged in the vault and on the
         server, and the summary lists only the one page (for example "Sync complete. Uploaded: 1"). `B` was the
         open note, but the clicked note `A` was synced.
       - **Failure:** `A` does not arrive, `B` is written, or the summary reports more.
    2. Editor menu: open `A`, append the line `Menu: onc34-menu2.`, right-click in the text and choose
       **Sync current page**.
       - **Success:** `A.md` on the server contains `Menu: onc34-menu2.`; the other pages are unchanged.
       - **Failure:** the entry is missing in the editor menu, or `A` does not arrive.
    3. Folder menu: open the landing page (the note `ONC Preview` inside the folder `ONC Preview`), append the line
       `Menu: onc34-menu3.`, then close it. Right-click the folder `ONC Preview` in the file list and choose
       **Sync current page**.
       - **Success:** the landing page on the server (`Readme.md` in `.Collectives` › `ONC Preview`) contains
         `Menu: onc34-menu3.`; `A` and `B` are unchanged.
       - **Failure:** the folder does not sync its note, or another note is synced.

## Mobile (phone on the LAN or VPN)

The mobile sequence stands on its own: a fresh vault on the phone only shows what the server holds. The plugin files
come from the links of the comment (`main.js`, `manifest.json`, `styles.css`).

14. Create a new empty vault in Obsidian on the phone, copy the plugin files into
    `<vault>/.obsidian/plugins/nextcloud-collectives/`, enable the plugin, sign in as `alice` (Login Flow) and run
    **Sync now**.
    - **Success:** `ONC Preview` appears with `A`, `B`, and — from the desktop steps — `C` and `Other`; the texts match
      the server exactly.
    - **Failure:** a sync error, or notes are missing.
15. Command on the phone: edit `A` — replace the text of its unique line (the one still holding `onc34-a-remote` or
    `onc34-a-local`, whichever you kept in step 12) with `onc34-mobile1` — and invoke **Sync current page** from the
    command palette (tap, no hover needed).
    - **Success:** `A.md` on the server contains `onc34-mobile1`, `B`, `C` and `Other` are untouched, and the summary
      is the same as on the desktop.
    - **Failure:** nothing arrives, or other pages are written.
16. Context menu on the phone: open `A`, append the line `Menu: onc34-menu4.`, then open `B` and leave it active.
    Long-press `A` in the file list and choose **Sync current page** (the same entry as on the desktop).
    - **Success:** `A.md` on the server contains `Menu: onc34-menu4.`; `B` is untouched, and the summary is the same
      as on the desktop.
    - **Failure:** the entry is missing in the long-press menu, nothing arrives, or other pages are written.
17. Automatic edit on the phone: enable **Sync after changes** (5 s) and edit `B` (append `B: onc34-mobile2`). Leave
    the app and come back only if the wait does not fire in the foreground.
    - **Success:** `B.md` on the server contains `onc34-mobile2`; the plugin does not get in the way.
    - **Failure:** the change does not arrive, or the app crashes/hangs.
18. No eligible note: create a note `Roh` in the vault root (not inside a collective folder) and invoke
    **Sync current page** there.
    - **Success:** "This note is not linked to a synced page yet. Run “Sync now” to sync it." and nothing is written to
      the server.
    - **Failure:** the command runs, or the notice is missing.

## Clean up

Nothing to do: closing or merging the pull request deletes the preview and its data. The desktop vault keeps the
conflict copy only locally; delete it by hand if it bothers you.