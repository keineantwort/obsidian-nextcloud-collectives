# ONC-72: Push behind a proxy – acceptance guide

What this checks: an edited note reaches the server without a spurious "412" and without a conflict copy — also in a vault
whose stored version numbers (ETags) came back weakened (`W/"…"`) from a compressing proxy — while a real concurrent
change still keeps both versions. The preview has no compressing proxy, so it cannot prove the weak-ETag reproduction by
itself: the automated tests cover that input, and the affected-vault check (step 5) is the real-world confirmation. The
links are in the "PR preview: ready" comment of the pull request. Nextcloud: user `alice`, password
`local-alice-pw` (admin: `admin` / `local-admin-pw`), the throwaway accounts of `scripts/dev-nextcloud/.env.example`.

## Starting state

- Vault: the folder `ONC Preview` with the note `Local note` (from `vault/`), plus these two guides in the vault root.
- Server: the collective `ONC Preview` of the user `alice`, with the landing page and the page `Remote note`
  (from `collective/`).
- The setup has already run one sync. It pulled `Remote note` and uploaded `Local note`.

## Desktop (Obsidian in the browser)

1. Open the Obsidian link. Accept the certificate warning once (self-signed); there is no login.
   - **Success:** Obsidian shows the vault without a vault picker and without a "trust the author" dialog.
   - **Failure:** a vault picker, restricted mode, or a black screen.
2. Look at the file list.
   - **Success:** `ONC Preview` holds `ONC Preview` (landing page), `Remote note` and `Local note`; there is no conflict copy.
   - **Failure:** `Remote note` is missing (the pull did not run) or a conflict copy is already there.
3. Open the pulled `Remote note`, add a line, then click the sync icon in the ribbon ("Sync now").
   - **Success:** a sync notice appears without errors and without a conflict copy; after reloading the page in
     Nextcloud the new line is there.
   - **Failure:** `Remote note (Conflict …).md` appears, or the sync reports a failed page or "412".
4. In Nextcloud, change the text of `Remote note`. In Obsidian, run "Sync now" (this pulls the change), then edit
   `Remote note` again in Obsidian and run "Sync now" once more — the second push.
   - **Success:** the server now holds the local edit on top of the earlier server change; no conflict copy, no "412".
   - **Failure:** a conflict copy appears although only one person edited, or the server text lacks the local edit.
5. On the affected vault (the one behind the compressing proxy, with a store `remoteEtag` of the form `W/"…"` in its
   `sync-state.json` and an unchanged server copy), repeat the second push of step 4: edit the synced note and run
   "Sync now".
   - **Success:** the recurring "412" is gone, the upload goes through, and the remote content matches the local edit.
   - **Failure:** the push is rejected again or another conflict copy appears.
   - If you do not have such a vault, state this step as unverified in the pull request. Never copy private data of
     that vault into fixtures, logs or the repository.
6. Intentional concurrent change (the fix must not swallow real conflicts): in Nextcloud change the text of
   `Remote note`, and without syncing change it in Obsidian too, then run "Sync now".
   - **Success:** the local file stays, `Remote note (Conflict …).md` holds the server text, and both versions are kept.
   - **Failure:** one of the versions is overwritten or no conflict copy appears.

## Mobile (phone on the LAN or VPN)

7. Create a new empty vault in Obsidian on the phone. Download `main.js`, `manifest.json` and `styles.css` from the
   links in the comment into `<vault>/.obsidian/plugins/nextcloud-collectives/` and enable the plugin.
   - **Success:** the plugin appears under Community plugins and can be enabled.
8. In the plugin settings, enter the Nextcloud link as the server and sign in as `alice` (Login Flow).
   Then run "Sync now".
   - **Success:** the folder `ONC Preview` appears with all three pages and no conflict copy.
9. Edit `Remote note` on the phone and run "Sync now".
   - **Success:** the edit reaches Nextcloud; no conflict copy appears.
   - **Failure:** a conflict copy appears or the edit is missing on the server.

## Clean up

Nothing to do: closing or merging the pull request deletes the preview and its data.