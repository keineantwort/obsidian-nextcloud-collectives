# ONC-69: PR-Vorschau – Anleitung zur Abnahme

Was geprüft wird: Die Vorschau dieses Pull Requests funktioniert von Anfang bis Ende. Obsidian öffnet sich im
Browser, das Plugin aus dem PR-Build ist bereits mit der Test-Nextcloud verbunden, der Testfall ist eingespielt, und
der Sync funktioniert in beide Richtungen. Die Links stehen im Kommentar „PR preview: ready“ des Pull Requests. Nextcloud: Benutzer `alice`, Passwort
`local-alice-pw` (Admin: `admin` / `local-admin-pw`), die Wegwerf-Konten aus `scripts/dev-nextcloud/.env.example`.

## Ausgangszustand

- Vault: der Ordner `ONC Preview` mit der Notiz `Local note` (aus `vault/`), dazu diese beiden Anleitungen im
  Vault-Root.
- Server: das Collective `ONC Preview` des Benutzers `alice` mit der Startseite und der Seite `Preview check`
  (aus `collective/`).
- Die Einrichtung hat bereits einen Sync ausgeführt. Er hat `Preview check` geholt und `Local note` hochgeladen.

## Desktop (Obsidian im Browser)

1. Den Obsidian-Link öffnen. Die Zertifikatswarnung einmal akzeptieren (selbstsigniert); eine Anmeldung gibt es nicht.
   - **Erfolg:** Obsidian zeigt den Vault ohne Vault-Auswahl und ohne Dialog „Vertraust du dem Autor“.
   - **Fehler:** Vault-Auswahl, eingeschränkter Modus oder schwarzer Bildschirm.
2. Einstellungen › Community-Plugins öffnen.
   - **Erfolg:** Der eingeschränkte Modus ist aus, „Nextcloud Collectives Sync“ ist aktiviert; seine Einstellungen
     zeigen den Server `http://<host>:<11000+nr>`, den Benutzer `alice` und ein gespeichertes App-Passwort.
3. Die Dateiliste ansehen.
   - **Erfolg:** `ONC Preview` enthält `ONC Preview` (Startseite), `Preview check` und `Local note`.
   - **Fehler:** `Preview check` fehlt (der Pull lief nicht), oder es gibt eine Konfliktkopie.
4. Den Nextcloud-Link öffnen und als `alice` / `local-alice-pw` anmelden. Collectives › ONC Preview öffnen.
   - **Erfolg:** Die Seiten `Preview check` und `Local note` sind da, mit den Texten aus dem Testfall.
5. In Obsidian eine Zeile in `Preview check` ergänzen, dann auf das Sync-Symbol in der Seitenleiste klicken
   („Jetzt synchronisieren“).
   - **Erfolg:** Eine Sync-Meldung ohne Fehler erscheint; nach dem Neuladen der Seite in Nextcloud ist die neue Zeile da.
6. In Nextcloud den Text von `Local note` ändern. In Obsidian erneut „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** Die Änderung erscheint in `Local note` in Obsidian.

## Mobil (Handy im LAN oder VPN)

7. In Obsidian auf dem Handy einen neuen, leeren Vault anlegen. `main.js`, `manifest.json` und `styles.css` über die
   Links im Kommentar nach `<Vault>/.obsidian/plugins/nextcloud-collectives/` laden und das Plugin aktivieren.
   - **Erfolg:** Das Plugin erscheint unter Community-Plugins und lässt sich aktivieren.
8. In den Plugin-Einstellungen den Nextcloud-Link als Server eintragen und als `alice` anmelden (Login Flow).
   Dann „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** Der Ordner `ONC Preview` erscheint mit allen drei Seiten, einschließlich der Änderungen aus Schritt 5
     und 6.

## Aufräumen

Nichts zu tun: Schließen oder Mergen des Pull Requests löscht die Vorschau samt Daten.
