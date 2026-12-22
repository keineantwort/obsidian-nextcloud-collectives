**English** | [Deutsch](../de/commands.md)

# Commands and menus

[Manual](README.md) › Commands and menus

## Commands

Open the command palette (Ctrl/Cmd+P) and type "Nextcloud Collectives Sync". You can give each command a hotkey under "Settings › Hotkeys".

| Command | What it does |
|---|---|
| **Sync now** | Syncs all collectives right away. Shows progress and a summary, and asks open questions (deletions, new collectives, the first sync of a vault with content). See [When the plugin syncs](sync.md#manual-runs). |
| **Sync current page** | Syncs the page of the open note right away, without touching the other pages. A note that is not linked to a page yet: "This note is not linked to a synced page yet. Run “Sync now” to sync it."; a page with an open conflict points to **Show conflicts**. See [When the plugin syncs](sync.md#runs-for-a-few-pages). |
| **Open current page in Collectives** | Opens the page of the open note in your browser, on the Nextcloud server. Without an open note: "Open a note first."; a note without a linked page gets a hint instead of the browser. Changes nothing and syncs nothing. |
| **Show conflicts** | Opens the conflict dialog. If there is no conflict: "There are no open conflicts." See [Conflicts](conflicts.md#the-conflict-dialog). |
| **Set page emoji** | Opens the emoji dialog for the open note. Without an open note: "Open a note first." See [Emoji and tags](tags-emoji-links-attachments.md#setting-the-emoji). |
| **Rename page** | Renames the page of the open note. For a page with sub-pages, the note and its folder are renamed together. |
| **Show log** | Shows the log of this session. See [Troubleshooting](troubleshooting.md#the-log). |

### Open current page in Collectives

The browser shows the page on your Nextcloud server, with the address and the name the page has there. The start page of a collective opens the start page of that collective.

The command syncs nothing and changes nothing in the vault or on the server. You get a hint instead of the browser when the note has no linked page ("This note is not linked to a known page in Collectives. Run “Sync now” first if the page is there."), when the server address changed since the last sync ("The server address has changed since the last sync. Run “Sync now” first, then try again."), when no app password is saved ("There is no app password. Sign in with the browser or save an app password in the settings."), or when the server cannot answer (for example "The server cannot be reached. …").

If the pop-up blocker of the browser keeps the window from opening, the notice under the note offers the link again ("Open the page again"). Command and menu entries work the same on the desktop and on a phone.

### Rename page

The dialog **Rename page** asks for the "New name". If the name is empty or a note or folder with that name already exists, it tells you and does not rename. After **Rename** you see "Page renamed. The change is sent with the next sync."

Notes that are not synced pages, and the start page of a collective, cannot be renamed this way. If you try, you see "This is not a note of a synced page, or it is the start page of a collective (rename its folder instead)." To rename a collective, rename its top-level folder; see [Structure](structure.md).

You can also rename notes and folders the usual way in Obsidian. The plugin notices it in the next sync. The command saves you from renaming the note and its folder separately.

## Ribbon icon

The icon **Sync with Nextcloud Collectives** (two circular arrows) in the ribbon does the same as **Sync now**. On phones, you find it in the ribbon menu.

## Context menus

Right-click (or long-press on a phone) a synced note or the folder of a page in the file list:

- **Sync current page**: the same as the command **Sync current page**, for the page of the clicked note — also when another note is open. On the folder of a page it syncs the note inside.
- **Open current page in Collectives**: the same as the command **Open current page in Collectives**, for the clicked note — also when another note is open. The entry is shown only for notes linked to a page (with an open conflict too). On the folder of a page it opens the page of the note inside.
- **Set page emoji…**: the same as the command **Set page emoji**, for this page.
- **Rename page…**: the same as the command **Rename page**, for this page. Not shown for the start page of a collective.

The same entries are in the editor menu of a synced note (the "…" menu, or right-click in the text).

## Status bar

On desktop, the status bar shows `NC` with the state of the sync, for example `NC ✓ 14:05`. A click syncs now, or opens the conflict dialog if there are open conflicts. The meaning of each state is in [When the plugin syncs](sync.md#status-bar). Phones have no status bar.
