# ONC-74: Attachment conflict copy – acceptance guide

What this checks: when you change an attachment locally and the file on the server changes too, your file stays and the
server bytes are saved next to it as **one** conflict copy. When the server file changes again, that same copy is
updated in place (the name keeps the time of the first conflict), and further syncs do not pile up more copies. The
unit regression additionally proves that a created or updated copy is recorded as taken in the run's path bookkeeping
(`occupied`) — that bookkeeping is not visible in the UI, so it is not part of this manual case. The links are in the
"PR preview: ready" comment of the pull request. Nextcloud: the throwaway accounts of
`scripts/dev-nextcloud/.env.example` (`alice`, admin `admin`; the passwords are in that file).

## Starting state

- Vault: the folder `ONC Preview` with the note `Attachment note` and its blue attachment image
  `ONC Preview/_attachments/Attachment note/image.png` (from `vault/`). The folder `Replacement images` holds the green
  `local.png` that the desktop steps copy over `image.png` to change the local bytes; that folder holds no notes and is
  never synced. Plus these two guides in the vault root.
- Server: the collective `ONC Preview` of the user `alice`, with the landing page (from `collective/`).
- The setup has already run one sync. It uploaded `Attachment note` and its attachment; only the landing page came from
  the server. In Nextcloud the attachment keeps its name on every replacement: `image.png` in the hidden folder
  `.attachments.<pageId>` next to `Attachment note.md` (enable "Show hidden files" in the Files settings to see
  `.Collectives` and `.attachments.<pageId>`).
- For the server changes use any two images of your device (photo, screenshot), always uploaded as `image.png` with
  **Replace**. The conflict copy looks like `image (Conflict YYYY-MM-DD HHmm).png` (`image (Konflikt …)` with Obsidian
  in German) and is never synced.

## Desktop (Obsidian in the browser)

1. Open the Obsidian link. Accept the certificate warning once (self-signed); there is no login.
   - **Success:** Obsidian shows the vault without a vault picker and without a "trust the author" dialog.
   - **Failure:** a vault picker, restricted mode, or a black screen.
2. Look at the file list and open the image `ONC Preview/_attachments/Attachment note/image.png`.
   - **Success:** `ONC Preview` holds `ONC Preview` (landing page), `Attachment note` and its attachment; the image is a
     blue square and no conflict copy is there.
   - **Failure:** the image is missing (the setup sync did not upload it), a conflict copy is already there, or the
     plugin settings show an error.
3. Change the local bytes while the embed stays intact: open the terminal on the desktop (GUI menu; passwordless sudo)
   and run

   ```
   sudo cp '/config/vault/Replacement images/local.png' '/config/vault/ONC Preview/_attachments/Attachment note/image.png'
   ```

   Then reopen `image.png` in Obsidian.
   - **Success:** `image.png` now shows a green square; the text of `Attachment note` is unchanged and still embeds the
     image.
   - **Failure:** the image is still blue, gone, or the note text changed.
4. In Nextcloud replace the server bytes under the same name: sign in as `alice`, open Files with "Show hidden files",
   go to `.Collectives` › `ONC Preview` › `.attachments.<pageId>`, and upload any image of your device as `image.png`;
   choose **Replace**.
   - **Success:** the folder holds exactly one `image.png`, now with your uploaded image; no second file appeared.
   - **Failure:** "Keep both" was chosen and `image (1).png` lies next to it (delete it and repeat) or the name is no
     longer `image.png`.
5. In Obsidian run "Sync now" (creates the conflict copy).
   - **Success:** the sync reports one conflict ("Attachment conflict copy created" in the log); `image.png` still
     shows the green square and kept your bytes; exactly one new `image (Conflict …).png` next to it shows the server
     image you uploaded.
   - **Failure:** `image.png` now shows the server image (your change is gone), no copy appears, or more than one copy
     appears.
6. In Nextcloud change `image.png` again (upload your second image as `image.png`, **Replace**). In Obsidian run
   "Sync now" (updates the existing copy in place).
   - **Success:** the log says "Attachment conflict copy updated"; the copy from step 5 shows the newer server image
     and kept its exact file name (first timestamp); `image.png` still shows the green square; there is still exactly
     one conflict copy.
   - **Failure:** a further `image (Conflict …) (2).png` appears, the copy still shows the older server image, or the
     green local file changed.
7. Run "Sync now" once more without any change.
   - **Success:** no new conflict copy, no error, nothing more transferred.
   - **Failure:** another copy appears or the sync reports a failed file.

## Mobile (phone on the LAN or VPN)

8. Create a new empty vault in Obsidian on the phone. Download `main.js`, `manifest.json` and `styles.css` from the
   links in the comment into `<vault>/.obsidian/plugins/nextcloud-collectives/` and enable the plugin.
   - **Success:** the plugin appears under Community plugins and can be enabled.
9. In the plugin settings, enter the Nextcloud link as the server and sign in as `alice` (Login Flow).
   Then run "Sync now".
   - **Success:** the folder `ONC Preview` appears with `Attachment note`, the green `image.png` and exactly one
     `image (Conflict …).png`; opening the copy shows the server image of step 6.
   - **Failure:** more or fewer conflict copies, no green `image.png`, or a sync error.
10. Change the server file one more time in the Nextcloud web UI on the phone (upload any image as `image.png`,
    **Replace**), then run "Sync now" on the phone.
    - **Success:** the same copy (same file name) now shows that newest server image; still exactly one copy; the green
      `image.png` is unchanged.
    - **Failure:** a second copy appears, the copy keeps the older image, or the sync reports an error.
11. Limitation, expected and allowed: binary attachment bytes cannot be edited reliably on a phone, so the local change
    and the creation of the copy are not repeated here. The desktop sequence (steps 3–5) checks creation, and the unit
    regression that the created and updated copy is recorded as taken (`occupied`).

## Clean up

Nothing to do: closing or merging the pull request deletes the preview and its data.