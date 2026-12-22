# ONC-89: Neue Unterseite anlegen – Anleitung zur Abnahme

Was geprüft wird: Der Befehl **Neue Unterseite anlegen** und der Menüeintrag **Neue Unterseite anlegen …** legen eine
Unterseite als leere Notiz am richtigen Ort an und öffnen sie. Nicht brauchbare Namen, Namen der Ordnernotiz und schon
vergebene Namen werden mit einer Meldung abgelehnt und ändern nichts. Die nächste Synchronisierung legt die Seiten in
Collectives unter den richtigen Elternseiten an. Die Links stehen im Kommentar „PR preview: ready“ des Pull Requests.
Nextcloud: die Wegwerf-Konten aus `scripts/dev-nextcloud/.env.example` (`alice`, Admin `admin`; die Passwörter stehen
in dieser Datei).

## Ausgangszustand

- Vault: der Ordner `ONC Preview` mit `ONC Preview` (Startseite), `A`, dem Ordner `B` mit den Notizen `B` und `Alt`
  (alle vom Server). `Private note` liegt im Vault-Root, außerhalb des Sync-Bereichs; diese beiden Anleitungen liegen
  daneben.
- Server: das Collective `ONC Preview` des Benutzers `alice` mit der Startseite, der Blattseite `A`, der Ordnerseite
  `B` und ihrer Unterseite `Alt`, jeweils mit dem Text aus `tests/acceptance/onc-89/collective/` (in `Alt` der
  Markierungstext `ALT-CONTENT-ONC-89`).
- Die Einrichtung hat bereits einen Sync ausgeführt: Er hat die vier Seiten in den Vault geholt. `Private note` blieb
  ungesichert – Notizen im Vault-Root werden nicht synchronisiert.

Jeder Lauf der Anleitung startet mit diesem Ausgangszustand, ein Lauf ändert ihn. Für einen zweiten Lauf (Handy nach
Desktop oder umgekehrt) muss die Vorschau zuerst mit den Testdaten neu aufgebaut werden: Verschiebe einen weiteren
Commit in den Pull Request, oder schließe den Pull Request kurz und öffne ihn wieder.

## Desktop (Obsidian im Browser)

1. Den Obsidian-Link öffnen. Die Zertifikatswarnung einmal akzeptieren (selbstsigniert); eine Anmeldung gibt es nicht.
   - **Erfolg:** Obsidian zeigt den Vault ohne Vault-Auswahl und ohne Dialog „Vertraust du dem Autor“.
   - **Fehler:** Vault-Auswahl, eingeschränkter Modus oder schwarzer Bildschirm.
2. Auf das Sync-Symbol in der Statusleiste klicken („Jetzt synchronisieren“) und Dateiliste sowie Notizen ansehen.
   - **Erfolg:** `ONC Preview` enthält `ONC Preview` (Startseite), `A` und den Ordner `B` mit `B` und `Alt`; `A`, `B`
     und `Alt` tragen die Texte des Testfalls, `Alt` den Markierungstext `ALT-CONTENT-ONC-89`. `Private note` liegt noch
     im Vault-Root. Es gibt keine Konfliktkopie.
   - **Fehler:** Eine Seite fehlt, ein Text stimmt nicht, oder eine Konfliktkopie ist da.
3. `A` öffnen und den Befehl **Neue Unterseite anlegen** ausführen. `a` eingeben und anlegen wollen.
   - **Erfolg:** Der Dialog sagt „Dieser Name ist für die Ordnernotiz der Seite reserviert.“, **Anlegen** bleibt
     gesperrt, und in der Dateiliste ändert sich nichts (es erscheint kein Ordner `A`).
   - **Fehler:** Der Dialog nimmt den Namen an, oder eine Notiz oder ein Ordner erscheint.
4. Im Dialog `Kind` eingeben und mit **Anlegen** bestätigen.
   - **Erfolg:** Die leere Notiz `A/Kind.md` öffnet sich; `A` ist mit seinem Text noch da.
   - **Fehler:** Es öffnet sich nichts, `A` wurde verschoben oder geändert, oder die Notiz liegt woanders.
5. Im Dateimenü von `B` (Rechtsklick auf den Ordner `B` oder die Notiz `B/B` darin) **Neue Unterseite anlegen …**
   wählen, `Neu` eingeben und bestätigen.
   - **Erfolg:** Die leere Notiz `B/Neu.md` öffnet sich neben `Alt`.
   - **Fehler:** Es öffnet sich nichts, oder die Notiz liegt woanders.
6. Erneut **Neue Unterseite anlegen …** auf `B`, diesmal mit dem Titel `Alt`.
   - **Erfolg:** Der Dialog sagt „Eine Notiz oder ein Ordner mit diesem Namen gibt es schon.“, und `B/Alt.md` behält
     seinen Markierungstext `ALT-CONTENT-ONC-89`.
   - **Fehler:** Der Dialog nimmt den Namen an, oder der Text von `Alt` ändert sich.
7. Die Startseite `ONC Preview` öffnen und das Editor-Menü öffnen (das Menü „…“ im Editor oder Rechtsklick in den Text).
   **Neue Unterseite anlegen …** wählen, `Atelier` eingeben und bestätigen.
   - **Erfolg:** Die leere Notiz `ONC Preview/Atelier.md` öffnet sich, direkt im Collective-Ordner.
   - **Fehler:** Es öffnet sich nichts, oder die Notiz liegt am falschen Ort (zum Beispiel in einem Ordner `Atelier`).
8. **Neue Unterseite anlegen …** erneut so öffnen und **Abbrechen** drücken.
   - **Erfolg:** In der Dateiliste erscheint keine weitere Datei.
   - **Fehler:** Eine zusätzliche Notiz erscheint.
9. Im Dateimenü von `Private note` im Vault-Root.
   - **Erfolg:** Das Menü zeigt keinen Eintrag des Plugins (also auch kein **Neue Unterseite anlegen …**).
   - **Fehler:** Ein Eintrag des Plugins erscheint.
10. `Private note` öffnen und den Befehl **Neue Unterseite anlegen** ausführen.
   - **Erfolg:** „Zu dieser Notiz gehört keine synchronisierte Seite, also gibt es keine Elternseite für eine
     Unterseite.“ Kein Dialog öffnet sich, es entsteht keine Datei.
   - **Fehler:** Der Dialog öffnet sich, oder eine Datei entsteht.
11. **Jetzt synchronisieren** ausführen. Dann Vault und Nextcloud (Collectives › ONC Preview) prüfen.
   - **Erfolg:** Im Vault ist `A` jetzt die Ordnernotiz `A/A.md`, und `A/Kind.md` ist da; `B/Neu.md`, `B/Alt.md` und
     `Atelier.md` sind da. In Nextcloud liegt `Kind` unter `A`, `Neu` neben `Alt` unter `B`, `Atelier` direkt unter der
     Startseite – jeweils genau einmal. Die Texte von `A`, `B` und `Alt` sind unverändert, es gibt keine Konfliktkopie.
   - **Fehler:** Eine Seite fehlt oder ist doppelt, eine Konfliktkopie ist da, oder ein Text hat sich geändert.
   - **Hinweis:** Wenige Sekunde nach den neuen Notizen läuft eine automatische Synchronisierung. Sie kann `A` schon zu
     `A/A.md` verschoben und die Seiten auf dem Server angelegt haben; die Prüfungen oben müssen trotzdem zutreffen.

## Mobil (Handy im LAN oder VPN)

Der Lauf auf dem Handy startet mit demselben Ausgangszustand: Vorschau neu aufbauen (siehe oben) und den Testfall
erneut einspielen.

12. Auf dem Handy einen neuen, leeren Vault anlegen. `main.js`, `manifest.json` und `styles.css` über die Links im
   Kommentar nach `<Vault>/.obsidian/plugins/nextcloud-collectives/` laden und das Plugin aktivieren.
   - **Erfolg:** Das Plugin erscheint unter Community-Plugins und lässt sich aktivieren.
   - **Fehler:** Das Plugin lädt nicht.
13. In den Plugin-Einstellungen den Nextcloud-Link als Server eintragen und als `alice` anmelden. „Jetzt
   synchronisieren“ ausführen, danach die Notiz `Private note` im Vault-Root anlegen.
   - **Erfolg:** Der Ordner `ONC Preview` erscheint mit den vier Seiten und den Texten des Testfalls; `Private note`
     bleibt außerhalb des Syncs.
   - **Fehler:** Eine Seite fehlt, oder `Private note` wird als Seite geholt.
14. Auf der geöffneten Notiz `A` den Befehl **Neue Unterseite anlegen** ausführen, zuerst mit `a`, dann mit `Kind`.
   - **Erfolg:** `a` wird mit der Meldung zur Ordnernotiz abgelehnt und ändert nichts; `A/Kind.md` öffnet sich, `A`
     bleibt unverändert.
   - **Fehler:** `a` wird angenommen, oder `A` wurde verschoben oder geändert.
15. Im Dateimenü von `B` (langes Tippen) **Neue Unterseite anlegen …** wählen und `Neu` anlegen; danach im selben
   Menü `Alt` versuchen.
   - **Erfolg:** `B/Neu.md` öffnet sich; `Alt` wird abgelehnt und `B/Alt.md` behält `ALT-CONTENT-ONC-89`.
   - **Fehler:** `Neu` öffnet sich nicht, oder `Alt` wurde angelegt oder verändert.
16. Im Editor-Menü der Startseite `ONC Preview` **Neue Unterseite anlegen …** wählen und `Atelier` anlegen; den Dialog
   erneut öffnen und abbrechen.
   - **Erfolg:** `ONC Preview/Atelier.md` öffnet sich; nach dem abgebrochenen Dialog erscheint keine weitere Datei.
   - **Fehler:** Falscher Ort, oder eine Datei erscheint trotz Abbruch.
17. Auf `Private note`: kein Menüeintrag des Plugins; der Befehl **Neue Unterseite anlegen** erklärt, dass zu der Notiz
   keine synchronisierte Seite gehört.
   - **Erfolg:** Die Meldung zur fehlenden Seite, kein Dialog, keine Datei.
   - **Fehler:** Ein Dialog öffnet sich, oder eine Datei entsteht.
18. „Jetzt synchronisieren“ ausführen und wie in Schritt 11 prüfen: `Kind` unter `A`, `Neu` neben `Alt` unter `B`,
   `Atelier` auf oberster Ebene, jeweils genau einmal; `A` ist im Vault eine Ordnernotiz (`A/A.md`).
   - **Erfolg:** Genau das, und die Texte von `A`, `B` und `Alt` unverändert.
   - **Fehler:** Eine Seite fehlt oder ist doppelt, eine Konfliktkopie, oder ein Text hat sich geändert.

## Aufräumen

Nichts zu tun: Schließen oder Mergen des Pull Requests löscht die Vorschau samt Daten.