# ONC-69: PR preview – acceptance guide

What this checks: the preview of this pull request works end to end. Obsidian opens in the browser with the plugin of
the PR build already connected to the test Nextcloud, the test case is in place, and sync works in both directions.
The links are in the "PR preview: ready" comment of the pull request. Nextcloud: user `alice`, password
`local-alice-pw` (admin: `admin` / `local-admin-pw`), the throwaway accounts of `scripts/dev-nextcloud/.env.example`.

## Starting state

- Vault: the folder `ONC Preview` with the note `Local note` (from `vault/`), plus these two guides in the vault root.
- Server: the collective `ONC Preview` of the user `alice`, with the landing page and the page `Preview check`
  (from `collective/`).
- The setup has already run one sync. It pulled `Preview check` and uploaded `Local note`.

## Desktop (Obsidian in the browser)

1. Open the Obsidian link. Accept the certificate warning once (self-signed); there is no login.
   - **Success:** Obsidian shows the vault without a vault picker and without a "trust the author" dialog.
   - **Failure:** a vault picker, restricted mode, or a black screen.
2. Open Settings › Community plugins.
   - **Success:** restricted mode is off, "Nextcloud Collectives Sync" is enabled; its settings show the server
     `http://<host>:<11000+nr>`, the user `alice` and a stored app password.
3. Look at the file list.
   - **Success:** `ONC Preview` holds `ONC Preview` (landing page), `Preview check` and `Local note`.
   - **Failure:** `Preview check` is missing (the pull did not run) or there is a conflict copy.
4. Open the Nextcloud link and sign in as `alice` / `local-alice-pw`. Open Collectives › ONC Preview.
   - **Success:** the pages `Preview check` and `Local note` are there, with the texts from the test case.
5. In Obsidian, add a line to `Preview check`, then click the sync icon in the ribbon ("Sync now").
   - **Success:** a sync notice appears without errors; after reloading the page in Nextcloud, the new line is there.
6. In Nextcloud, change the text of `Local note`. In Obsidian, run "Sync now" again.
   - **Success:** the change appears in `Local note` in Obsidian.

## Mobile (phone on the LAN or VPN)

7. Create a new empty vault in Obsidian on the phone. Download `main.js`, `manifest.json` and `styles.css` from the
   links in the comment into `<vault>/.obsidian/plugins/nextcloud-collectives/` and enable the plugin.
   - **Success:** the plugin appears under Community plugins and can be enabled.
8. In the plugin settings, enter the Nextcloud link as the server and sign in as `alice` (Login Flow).
   Then run "Sync now".
   - **Success:** the folder `ONC Preview` appears with all three pages, including the changes from steps 5 and 6.

## Clean up

Nothing to do: closing or merging the pull request deletes the preview and its data.
