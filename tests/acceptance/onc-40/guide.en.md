# ONC-40: Heading anchors – acceptance guide

What this checks: links to headings jump to the right heading after syncing, in Obsidian and in Collectives – also with
spaces and umlauts (`Überblick zur Größe`, `Antrag stellen`) – and another sync without changes reports nothing new and
creates no conflict copy. The links are in the "PR preview: ready" comment of the pull request. Nextcloud: the throwaway
accounts of `scripts/dev-nextcloud/.env.example` (`alice`, admin `admin`; the passwords are in that file).

## Starting state

- Vault: the folder `ONC Preview` with `ONC Preview` (landing page), `Urlaub`, `Quelle` (from the server) and `Local note`
  (from `vault/`), plus these two guides in the vault root.
- Server: the collective `ONC Preview` of the user `alice`, with the landing page, the page `Urlaub` (the headings
  `Überblick zur Größe` and `Antrag stellen`) and the page `Quelle` (two links in the spelling `#h-uberblick-zur-grosse`
  and `#h-antrag-stellen`).
- The setup has already run one sync. It pulled `Urlaub` and `Quelle` and uploaded `Local note`.
- The links of the test data in `Quelle` are relative paths without `fileId`, because the page ids only come into
  existence when the case is seeded; the anchor spelling is the verified one of the Text app.

## Desktop (Obsidian in the browser)

1. Open the Obsidian link. Accept the certificate warning once (self-signed); there is no login.
   - **Success:** Obsidian shows the vault without a vault picker and without a "trust the author" dialog.
   - **Failure:** a vault picker, restricted mode, or a black screen.
2. Look at the file list.
   - **Success:** `ONC Preview` holds `ONC Preview` (landing page), `Urlaub`, `Quelle` and `Local note`; there is no
     conflict copy.
   - **Failure:** one of the four pages is missing, or a conflict copy is already there.
3. Open `Quelle` and click both links.
   - **Success:** the first link jumps to the heading `Überblick zur Größe`, the second to `Antrag stellen` in `Urlaub`.
   - **Failure:** a link only jumps to `Urlaub` without the target heading, to a wrong heading, or not at all.
4. In Nextcloud open the folder `ONC Preview`, open `Local note` and click the transferred link.
   - **Success:** it jumps to the heading `Überblick zur Größe` in `Urlaub`.
   - **Failure:** the link only leads to the page or elsewhere; the page text does not hold the link as a Collectives
     link (with `?fileId=`).
5. In Obsidian, without changes, click the sync icon ("Sync now").
   - **Success:** the notice reports that everything is up to date ("All 4 pages are up to date."); the file list shows no
     new change, and no conflict copy appears. In Nextcloud no text has changed.
   - **Failure:** a note is changed or uploaded again, or `… (Conflict …).md` appears.

## Mobile (phone in the LAN or VPN)

6. In Obsidian on the phone create a new, empty vault. Copy `main.js`, `manifest.json` and `styles.css` from the links in
   the comment into `<Vault>/.obsidian/plugins/nextcloud-collectives/` and activate the plugin.
   - **Success:** the plugin appears under Community plugins and can be activated.
7. In the plugin settings enter the Nextcloud link as the server and sign in as `alice` (Login Flow). Then run
   "Sync now".
   - **Success:** the folder `ONC Preview` appears with all four pages and without a conflict copy.
8. Tap both links in `Quelle`.
   - **Success:** both jump to the right heading (`Überblick zur Größe`, `Antrag stellen`).
   - **Failure:** a link only jumps to the page or to a wrong heading.
9. Create a new note `Mobil` in the folder `ONC Preview`, type `[[Urlaub#Überblick zur Größe]]` in it and sync. In
   Nextcloud open the page `Mobil` and tap the link.
   - **Success:** it jumps to the heading `Überblick zur Größe` in `Urlaub`.
   - **Failure:** the link only leads to the page, or the page text shows an anchor other than `#h-uberblick-zur-grosse`.
10. Run "Sync now" once more without changes.
    - **Success:** no new change, no conflict copy.
    - **Failure:** the page `Mobil` is uploaded again or a conflict copy appears.

## Cleanup

Nothing to do: closing or merging the pull request deletes the preview with its data.