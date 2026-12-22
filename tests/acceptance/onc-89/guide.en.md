# ONC-89: Create sub-page – acceptance guide

What this checks: the command **Create sub-page** and the menu entry **Create sub-page…** create a sub-page as an empty
note at the right place and open it. Names that are unusable, reserved for the folder note or already taken refuse with
a message and change nothing. The next sync creates the pages in Collectives below the right parents. The links are in
the "PR preview: ready" comment of the pull request. Nextcloud: the throwaway accounts of
`scripts/dev-nextcloud/.env.example` (`alice`, admin `admin`; the passwords are in that file).

## Starting state

- Vault: the folder `ONC Preview` with `ONC Preview` (landing page), `A`, the folder `B` with the notes `B` and `Alt`
  (all from the server). `Private note` lies in the vault root, outside the sync area; these two guides lie next to it.
- Server: the collective `ONC Preview` of the user `alice` with the landing page, the leaf page `A`, the folder page `B`
  and its sub-page `Alt`, each with the text of `tests/acceptance/onc-89/collective/` (in `Alt` the marker text
  `ALT-CONTENT-ONC-89`).
- The setup has already run one sync: it pulled the four pages into the vault. `Private note` stayed unsynced because
  notes in the vault root are not synced.

Each run of the guide starts from this starting state; a run changes it. For a second run (phone after desktop, or the
other way round) the preview has to be rebuilt with the test data first: push another commit to the pull request, or
close the pull request briefly and reopen it.

## Desktop (Obsidian in the browser)

1. Open the Obsidian link. Accept the certificate warning once (self-signed); there is no login.
   - **Success:** Obsidian shows the vault without a vault picker and without a "trust the author" dialog.
   - **Failure:** a vault picker, restricted mode, or a black screen.
2. Click the sync icon in the status bar ("Sync now") and look at the file list and the notes.
   - **Success:** `ONC Preview` holds `ONC Preview` (landing page), `A`, and the folder `B` with `B` and `Alt`; `A`, `B`
     and `Alt` carry the texts of the test case, `Alt` the marker `ALT-CONTENT-ONC-89`. `Private note` is still in the
     vault root. No conflict copy exists.
   - **Failure:** a page is missing, a text does not match, or a conflict copy is there.
3. Open `A` and run the command **Create sub-page**. Enter `a` and try to create it.
   - **Success:** the dialog says "This name is reserved for the folder note of the page.", **Create** stays disabled,
     and nothing changes in the file list (no `A` folder appears).
   - **Failure:** the dialog accepts the name, or a note or folder appears.
4. In the dialog enter `Kind` and confirm with **Create**.
   - **Success:** the empty note `A/Kind.md` opens; `A` is still there with its text.
   - **Failure:** nothing opens, `A` moved or changed, or the note landed somewhere else.
5. In the file menu of `B` (right-click the folder `B`, or the note `B/B` inside it) choose **Create sub-page…**, enter
   `Neu` and confirm.
   - **Success:** the empty note `B/Neu.md` opens next to `Alt`.
   - **Failure:** nothing opens, or the note landed somewhere else.
6. Again **Create sub-page…** on `B`, this time with the title `Alt`.
   - **Success:** the dialog says "A note or folder with this name already exists.", and `B/Alt.md` keeps its marker
     `ALT-CONTENT-ONC-89` unchanged.
   - **Failure:** the dialog accepts the name or the text of `Alt` changes.
7. Open the landing page `ONC Preview` and open the editor menu ("…" menu of the editor, or right-click in the text).
   Choose **Create sub-page…**, enter `Atelier` and confirm.
   - **Success:** the empty note `ONC Preview/Atelier.md` opens, directly in the collective folder.
   - **Failure:** nothing opens, or the note landed in a wrong place (for example in a folder `Atelier`).
8. Open **Create sub-page…** again in the same way and press **Cancel**.
   - **Success:** no further file appears in the file list.
   - **Failure:** an extra note appears.
9. In the file menu of `Private note` in the vault root.
   - **Success:** the menu shows none of the plugin's entries (and so no **Create sub-page…**).
   - **Failure:** an entry of the plugin appears.
10. Open `Private note` and run the command **Create sub-page**.
   - **Success:** you see "No synced page belongs to this note, so there is no parent page for a sub-page." No dialog
     opens, no file is created.
   - **Failure:** the dialog opens or a file appears.
11. Run **Sync now**. Then check the vault and Nextcloud (Collectives › ONC Preview).
   - **Success:** in the vault `A` is now the folder note `A/A.md` and `A/Kind.md` is there; `B/Neu.md`, `B/Alt.md` and
     `Atelier.md` are there. In Nextcloud `Kind` sits below `A`, `Neu` beside `Alt` below `B`, `Atelier` directly below
     the landing page – each exactly once. The texts of `A`, `B` and `Alt` are unchanged, and there is no conflict copy.
   - **Failure:** a page is missing or appears twice, a conflict copy is there, or a text changed.
   - **Note:** an automatic sync runs a few seconds after the new notes. It may already have moved `A` to `A/A.md` and
     created the pages on the server; the checks above then still have to hold.

## Mobile (phone in the LAN or VPN)

The mobile run starts from the same starting state: use a rebuilt preview (see above) and play the case in again.

12. On the phone, create a new, empty vault. Copy `main.js`, `manifest.json` and `styles.css` from the file links of the
   comment into `<vault>/.obsidian/plugins/nextcloud-collectives/` and activate the plugin.
   - **Success:** the plugin appears under Community plugins and can be activated.
   - **Failure:** the plugin does not load.
13. In the plugin settings enter the Nextcloud link as the server and sign in as `alice`. Run "Sync now", then create
   the note `Private note` in the vault root.
   - **Success:** the folder `ONC Preview` appears with the four pages and the texts of the test case; `Private note`
     stays outside the sync.
   - **Failure:** a page is missing, or `Private note` is pulled as a page.
14. On the open note `A` run the command **Create sub-page**, first with `a`, then with `Kind`.
   - **Success:** `a` is refused with the message about the folder note and changes nothing; `A/Kind.md` opens and `A`
     stays unchanged.
   - **Failure:** `a` is accepted, or `A` moved or changed.
15. In the file menu of `B` (long press) choose **Create sub-page…** and create `Neu`; then try `Alt` in the same menu.
   - **Success:** `B/Neu.md` opens; `Alt` is refused and `B/Alt.md` keeps `ALT-CONTENT-ONC-89`.
   - **Failure:** `Neu` does not open, or `Alt` was created or changed.
16. In the editor menu of the landing page `ONC Preview` choose **Create sub-page…** and create `Atelier`; open the
   dialog again and cancel it.
   - **Success:** `ONC Preview/Atelier.md` opens; after the cancelled dialog no further file appears.
   - **Failure:** wrong place, or a file appears although the dialog was cancelled.
17. On `Private note`: no menu entry of the plugin; the command **Create sub-page** explains that no synced page belongs
   to the note.
   - **Success:** the message about the missing page, no dialog, no file.
   - **Failure:** a dialog opens or a file appears.
18. Run **Sync now** and check as in step 11: `Kind` below `A`, `Neu` beside `Alt` below `B`, `Atelier` at the top level,
   each exactly once; `A` is a folder note (`A/A.md`) in the vault.
   - **Success:** exactly that, and the texts of `A`, `B` and `Alt` unchanged.
   - **Failure:** a page missing or duplicated, a conflict copy, or a changed text.

## Clean-up

Nothing to do: closing or merging the pull request removes the preview and its data.