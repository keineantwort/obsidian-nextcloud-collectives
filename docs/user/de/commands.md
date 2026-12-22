[English](../en/commands.md) | **Deutsch**

# Befehle und Menüs

[Handbuch](README.md) › Befehle und Menüs

## Befehle

Öffne die Befehlspalette (Strg/Cmd+P) und tippe „Nextcloud Collectives Sync“. Unter „Einstellungen › Tastenkürzel“ kannst du jedem Befehl ein Tastenkürzel geben.

| Befehl | Was er tut |
|---|---|
| **Jetzt synchronisieren** | Synchronisiert sofort alle Collectives. Zeigt Fortschritt und Zusammenfassung und stellt offene Rückfragen (Löschen, neue Collectives, die erste Synchronisierung eines Vaults mit Inhalt). Siehe [Wann synchronisiert wird](sync.md#läufe-von-hand). |
| **Aktuelle Seite synchronisieren** | Synchronisiert sofort die Seite der geöffneten Notiz, ohne die anderen Seiten anzufassen. Eine Notiz, die noch keine Seite ist: „Diese Notiz ist noch nicht mit einer synchronisierten Seite verknüpft. Starte „Jetzt synchronisieren“, um sie zu synchronisieren.“; eine Seite mit offenem Konflikt verweist auf **Konflikte anzeigen**. Siehe [Wann synchronisiert wird](sync.md#läufe-für-wenige-seiten). |
| **Konflikte anzeigen** | Öffnet den Konflikt-Dialog. Gibt es keinen Konflikt: „Es gibt keine offenen Konflikte.“ Siehe [Konflikte](conflicts.md#der-konflikt-dialog). |
| **Seiten-Emoji setzen** | Öffnet den Emoji-Dialog für die geöffnete Notiz. Ohne geöffnete Notiz: „Öffne zuerst eine Notiz.“ Siehe [Emoji und Tags](tags-emoji-links-attachments.md#emoji-setzen). |
| **Seite umbenennen** | Benennt die Seite der geöffneten Notiz um. Bei einer Seite mit Unterseiten werden Notiz und Ordner zusammen umbenannt. |
| **Neue Unterseite anlegen** | Legt eine leere Notiz als Unterseite unterhalb der Seite der geöffneten Notiz an und öffnet sie; die nächste Synchronisierung legt die Seite an. |
| **Protokoll anzeigen** | Zeigt das Protokoll dieser Sitzung. Siehe [Hilfe bei Problemen](troubleshooting.md#das-protokoll). |

### Seite umbenennen

Der Dialog **Seite umbenennen** hat ein Feld „Neuer Name“. Ist der Name leer oder gibt es schon eine Notiz oder einen Ordner mit diesem Namen, sagt er das und benennt nicht um. Nach **Umbenennen** siehst du „Seite umbenannt. Die Änderung wird mit dem nächsten Sync gesendet.“

Notizen, die keine synchronisierten Seiten sind, und die Startseite eines Collectives lassen sich so nicht umbenennen. Versuchst du es, siehst du „Das ist keine Notiz einer synchronisierten Seite, oder es ist die Startseite eines Collectives (benenne stattdessen den Ordner um).“ Ein Collective benennst du um, indem du seinen Ordner auf oberster Ebene umbenennst; siehe [Struktur](structure.md).

Du kannst Notizen und Ordner auch wie gewohnt in Obsidian umbenennen. Das Plugin bemerkt es bei der nächsten Synchronisierung. Der Befehl erspart dir nur, Notiz und Ordner getrennt umzubenennen.

### Neue Unterseite anlegen

Der Dialog **Neue Unterseite anlegen** fragt den „Titel“, den Namen der neuen Notiz. Zeichen, die in Dateinamen nicht erlaubt sind, werden zu `_`; ein angehängtes `.md` wird entfernt. Bleibt nichts Brauchbares übrig, ist der Name für die Ordnernotiz der Seite reserviert (zum Beispiel `a` unter `A.md`) oder gibt es schon eine Notiz oder einen Ordner mit diesem Namen, sagt der Dialog das und legt nichts an. Nach **Anlegen** öffnet sich eine leere Notiz; die nächste Synchronisierung macht daraus eine Seite in Collectives.

Die Notiz entsteht unterhalb der Seite der geöffneten Notiz: bei einer Seite ohne Unterseiten in einem neuen Ordner mit dem Namen der Seite (`Onboarding.md` → `Onboarding/Neu.md`), bei einer Seite mit Unterseiten und bei der Startseite eines Collectives im Ordner, den es schon gibt (`Prozesse/Prozesse.md` → `Prozesse/Neu.md`, `Handbuch.md` → `Neu.md`). Die Notiz der Elternseite wird nicht verschoben; die Ordnerstruktur stellt danach der Sync her, siehe [Struktur](structure.md).

Der Befehl und der Menüeintrag werden nur für Notizen synchronisierter Seiten angeboten. Ohne geöffnete Notiz: „Öffne zuerst eine Notiz.“ Auf einer Notiz ohne synchronisierte Seite dahinter: „Zu dieser Notiz gehört keine synchronisierte Seite, also gibt es keine Elternseite für eine Unterseite.“

## Symbol in der Seitenleiste

Das Symbol **Mit Nextcloud Collectives synchronisieren** (zwei kreisförmige Pfeile) in der Seitenleiste (Ribbon) tut dasselbe wie **Jetzt synchronisieren**. Auf dem Handy findest du es im Menü der Seitenleiste.

## Kontextmenüs

Rechtsklick (auf dem Handy langes Tippen) auf eine synchronisierte Notiz oder den Ordner einer Seite in der Dateiliste:

- **Aktuelle Seite synchronisieren**: wie der Befehl **Aktuelle Seite synchronisieren**, für die Seite der angeklickten Notiz – auch wenn eine andere Notiz geöffnet ist. Beim Ordner einer Seite wird seine Notiz synchronisiert.
- **Seiten-Emoji setzen …**: wie der Befehl **Seiten-Emoji setzen**, für diese Seite.
- **Seite umbenennen …**: wie der Befehl **Seite umbenennen**, für diese Seite. Fehlt bei der Startseite eines Collectives.
- **Neue Unterseite anlegen …**: wie der Befehl **Neue Unterseite anlegen**, für diese Seite. Wird nur gezeigt, wenn die Notiz mit einer synchronisierten Seite verknüpft ist.

Dieselben Einträge stehen im Editor-Menü einer synchronisierten Notiz (das Menü „…“ oder Rechtsklick in den Text).

## Statusleiste

Am Desktop zeigt die Statusleiste `NC` mit dem Stand der Synchronisierung, zum Beispiel `NC ✓ 14:05`. Ein Klick synchronisiert sofort oder öffnet den Konflikt-Dialog, wenn es offene Konflikte gibt. Was die einzelnen Zustände bedeuten, steht in [Wann synchronisiert wird](sync.md#statusleiste). Auf dem Handy gibt es keine Statusleiste.
