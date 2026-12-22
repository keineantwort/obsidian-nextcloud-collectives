# Changelog

The changes that matter to users, newest first. The section of a version becomes the description of its release on Forgejo and GitHub (`scripts/release-notes.mjs`); `npm run release:check` fails without it ([docs/release.md](docs/release.md)).

## 0.6.0 – 2026-12-22

### Added

- The command "Open current page in Collectives" opens the page of the open note in your browser. You find it in the command palette and in the file and editor context menus of a note that is linked to a page. The start page of a collective opens the start page of that collective. A note without a linked page, a missing app password, a changed server address or an unreachable server get a hint instead of a wrong page; the command syncs nothing and changes nothing in the vault or on the server.

## 0.5.0 – 2026-12-22

### Added

- The command "Sync current page" syncs just the note you are working on. You find it in the command palette and in the file and editor context menus of the note. A note that is not linked to a page yet points to "Sync now", an open conflict points to "Show conflicts".
- The command "Create sub-page" (command palette, file and editor context menus of a page) adds an empty note below the page and opens it. The next sync creates the sub-page in Collectives below that parent. The dialog refuses an empty title, the name of the folder note of the page, and names where a note or folder is already there.

### Changed

- After text edits, an automatic sync runs only for the pages you changed, instead of the whole vault. Creating, renaming or deleting a note still triggers a sync of the whole vault. When one of the changed pages needs more than a content change, the whole vault is synced right afterwards, so nothing is lost.

## 0.4.0 – 2026-12-20

### Added

- If the attachment on the server changes again while a conflict is still open, the plugin updates the existing conflict copy instead of creating one more copy per sync. A read error on the copy creates a new copy instead of stopping the run.

### Fixed

- The sync works behind a proxy that turns the server's ETags into weak ones (for example when it compresses the responses): pushes no longer end in the same 412 again and again.
- Links to headings with umlauts, spaces or other characters a URL cannot carry find the right position again; the plugin maps the anchor over the headings of the target page.
- When the response to a newly created page is lost on the way, the next sync finds that page again and links it into the note instead of creating a second page.
- Several conflict copies of attachments created in one sync no longer collide on the same name.

## 0.3.4 – 2026-10-31

### Added

- At the end of the settings, a link to Ko-fi lets you leave a voluntary tip. It opens only when you click it; the plugin itself never connects to Ko-fi. The plugin stays free.

## 0.3.3 – 2026-10-25

### Added

- In Obsidian 1.13 or newer, the search in the settings finds the settings of this plugin, for example by searching for "password" or "conflict".

## 0.3.2 – 2026-10-25

### Changed

- The file list shows the page of a folder first without the CSS selector `:has`, which can slow down large vaults. Nothing changes in what you see.
- Hints that only screen readers announce no longer use `clip-path`, which older versions of the app support only in part.
- The README explains which connections the plugin makes (only to your Nextcloud server) and when it uses the clipboard (only when you copy the log).

## 0.3.0 – 2026-10-25

### Added

- If the page on the server changes again while a conflict is still open, the plugin updates the existing conflict copy instead of creating one more copy per sync.
- Errors from the server carry the reason Nextcloud gives (for example "Tag already exists"), in the message and in the log.
- A user manual in English and German, and screenshots in the README.

## 0.2.1 – 2026-10-23

### Changed

- Settings: the sign-in options come in a sensible order, and the server URL field works the same everywhere.

## 0.2.0 – 2026-10-21

### Added

- First release on GitHub: install the plugin with BRAT or by hand.
