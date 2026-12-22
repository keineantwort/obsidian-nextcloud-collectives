# ONC-88: Open current page in Collectives – acceptance guide

What this checks: the command "Open current page in Collectives" and the entries of the same name in the file and the
editor menu open the page of the note in the browser; the landing note opens the start page of the collective. Without
a note, without a linked page, after a changed server address, without an app password and without a connection there
are comprehensible hints instead of opening a wrong page. The command never starts a sync and changes neither the vault
nor the server.

The links are in the "PR preview: ready" comment of the pull request. Nextcloud: the throwaway accounts of
`scripts/dev-nextcloud/.env.example` (`alice`, admin `admin`).

## Starting state

- Server: the collective `ONC Preview` of the user `alice` with the landing page (`Readme`, text "onc88-start") and the
  page `A` (text "onc88-a-unique") from `collective/`.
- Vault: `Local note` (without `nc_page_id`) and `Unknown page` (with `nc_page_id` 999999, unknown to the sync state) in
  the vault root from `vault/`, plus these two guides. Both notes are deliberately outside the sync folder: that is the
  only way the test leaves the server unchanged.
- The setup runs one first sync. Afterwards the vault has the folder `ONC Preview` with `ONC Preview` (landing page)
  and `A`.

## Desktop (Obsidian in the browser)

1. Run "Sync now" and check both server notes in the vault.
   - **Success:** `ONC Preview` holds `ONC Preview` and `A` with the test-case texts. `Local note` and `Unknown page`
     are unchanged in the vault root, no new page appeared on the server, there is no conflict copy.
   - **Failure:** one of the two server notes is missing, one of the local notes was uploaded, or a conflict copy
     appears.
2. Open `A` and run the command "Open current page in Collectives". Then use the file menu (right-click) and the editor
   menu (the "…" menu) on `A`, one at a time.
   - **Success:** every time the browser opens the page `A` of the collective (text "onc88-a-unique"), at an address of
     the preview server. Nothing changes in Obsidian, no sync runs.
   - **Failure:** the browser opens another page (for example the start page) or nothing at all; something changes in
     the vault or on the server.
3. With `A` still active, use the entry in the file menu of the landing note `ONC Preview`. Then open `ONC Preview` and
   run the command.
   - **Success:** the browser shows the start page of the collective (text "onc88-start") both times, not the page `A`.
   - **Failure:** the browser shows `A`, another page or a wrong address.
4. Run the command without an open note. Then open `Local note` and run the command; the same with `Unknown page`. Check
   both notes in the file menu and in the editor menu as well.
   - **Success:** without a note you see "Open a note first." For both local notes you see the hint ("This note is not
     linked to a known page in Collectives. …") instead of the browser — no foreign page opens. Both menus lack the
     entry "Open current page in Collectives" (for notes outside the sync folder the menus show no plugin entries at
     all).
   - **Failure:** a browser opens, the hint is missing, or the menu entry is there.
5. Take the client offline (the offline switch of the browser's developer tools), open `A` and run the command. Then
   reconnect and run the command again.
   - **Success:** without the network a comprehensible error appears ("The page could not be opened: …"), no browser and
     no wrong page. After reconnecting, `A` opens again (text "onc88-a-unique").
   - **Failure:** without the network a page opens or an unrelated message appears; after reconnecting `A` does not
     open.
6. Block pop-ups for the Obsidian page and open `A` with the command again. Record the address and the page content for
   `A` and for the start page on the preview server (see "Record the finding").
   - **Success:** if the browser prevents the window from opening, the offered link ("Open the page again") in the
     notice leads to `A` (text "onc88-a-unique"). Ticking the acceptance also confirms: the address contains
     `/index.php/apps/collectives/` (the form documented as not yet verified in `docs/api-notes.md` §14).
   - **Failure:** without a visible window there is no link, or the link leads somewhere else.
7. Change `A` offline locally and, in parallel, differently on the server (one line each). Then connect the network,
   run "Sync now" and run the new command on `A`.
   - **Success:** the sync reports the conflict (conflict copy or conflict list). The command still opens the page `A`
     (text "onc88-a-unique") and leaves the conflict alone: no sync, the conflict copy and the entry in the conflict
     list stay unchanged.
   - **Failure:** the command does not open `A`, it starts a sync, or the conflict is gone.

## Mobile (phone in the LAN or VPN)

8. On the phone, create a new empty vault in Obsidian. Load `main.js`, `manifest.json` and `styles.css` from the links
   in the comment to `<vault>/.obsidian/plugins/nextcloud-collectives/` and activate the plugin.
   - **Success:** the plugin shows up under community plugins and can be activated.
9. In the plugin settings enter the Nextcloud link as the server and sign in as `alice` (login flow). Then run "Sync
   now".
   - **Success:** the folder `ONC Preview` appears with `ONC Preview` and `A`.
10. Open `A` and run the command "Open current page in Collectives". Then use `A` in the file menu (long press) and in
    the editor menu (the "…" menu).
    - **Success:** every time the phone's browser opens the page `A` (text "onc88-a-unique").
    - **Failure:** none of the three ways opens `A`, or something else opens.
11. Open `ONC Preview` and open the start page with the command; also use the file menu of the landing note with `A`
    still active.
    - **Success:** the browser shows the start page (text "onc88-start").
    - **Failure:** the browser shows another page.
12. Create a new note `Mobile local` in the vault root (outside the sync folder), run the command and check the file
    menu.
    - **Success:** hint instead of the browser, the menu entry is missing; the note is not uploaded on the next sync.
    - **Failure:** a browser opens, or the note appears on the server.

## Record the finding

For the addition to `docs/api-notes.md` §14 record: the full address of the page `A`, the one of the start page and the
page content the browser shows in each case. Whether the address contains `/index.php/apps/collectives/` or not is the
actual finding.

## Cleanup

Nothing to do: closing or merging the pull request removes the preview with its data.