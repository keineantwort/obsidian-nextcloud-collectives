# ONC-72: Push hinter einem Proxy – Anleitung zur Abnahme

Was geprüft wird: Eine bearbeitete Notiz erreicht den Server ohne „412“ und ohne Konfliktkopie – auch in einem Vault,
dessen gespeicherte Versionsnummern (ETags) von einem komprimierenden Proxy abgeschwächt (`W/"…"`) zurückkamen –,
während eine echte gleichzeitige Änderung beide Versionen behält. Die Vorschau hat keinen komprimierenden Proxy, kann
die Reproduktion mit schwachen ETags also nicht allein beweisen: die automatisierten Tests decken diese Eingabe ab, und
die Prüfung am betroffenen Vault (Schritt 5) ist die Bestätigung in der Praxis. Die Links stehen im Kommentar
„PR preview: ready“ des Pull Requests. Nextcloud: Benutzer `alice`, Passwort `local-alice-pw` (Admin: `admin` /
`local-admin-pw`), die Wegwerf-Konten aus `scripts/dev-nextcloud/.env.example`.

## Ausgangszustand

- Vault: der Ordner `ONC Preview` mit der Notiz `Local note` (aus `vault/`), dazu diese beiden Anleitungen im
  Vault-Root.
- Server: das Collective `ONC Preview` des Benutzers `alice` mit der Startseite und der Seite `Remote note`
  (aus `collective/`).
- Die Einrichtung hat bereits einen Sync ausgeführt. Er hat `Remote note` geholt und `Local note` hochgeladen.

## Desktop (Obsidian im Browser)

1. Den Obsidian-Link öffnen. Die Zertifikatswarnung einmal akzeptieren (selbstsigniert); eine Anmeldung gibt es nicht.
   - **Erfolg:** Obsidian zeigt den Vault ohne Vault-Auswahl und ohne Dialog „Vertraust du dem Autor“.
   - **Fehler:** Vault-Auswahl, eingeschränkter Modus oder schwarzer Bildschirm.
2. Die Dateiliste ansehen.
   - **Erfolg:** `ONC Preview` enthält `ONC Preview` (Startseite), `Remote note` und `Local note`; es gibt keine
     Konfliktkopie.
   - **Fehler:** `Remote note` fehlt (der Pull lief nicht), oder schon eine Konfliktkopie ist da.
3. Die geholte `Remote note` öffnen, eine Zeile ergänzen, dann auf das Sync-Symbol in der Seitenleiste klicken
   („Jetzt synchronisieren“).
   - **Erfolg:** Eine Sync-Meldung ohne Fehler und ohne Konfliktkopie erscheint; nach dem Neuladen der Seite in
     Nextcloud ist die neue Zeile da.
   - **Fehler:** `Remote note (Konflikt …).md` erscheint, oder die Synchronisierung meldet eine fehlgeschlagene Seite
     oder „412“.
4. In Nextcloud den Text von `Remote note` ändern. In Obsidian „Jetzt synchronisieren“ ausführen (das holt die
   Änderung), dann `Remote note` in Obsidian erneut bearbeiten und ein weiteres Mal „Jetzt synchronisieren“
   ausführen – der zweite Push.
   - **Erfolg:** Der Server enthält nun die lokale Ergänzung auf der früheren Server-Änderung; keine Konfliktkopie,
     kein „412“.
   - **Fehler:** Es erscheint eine Konfliktkopie, obwohl nur eine Person bearbeitet hat, oder der Server-Text enthält
     die lokale Ergänzung nicht.
5. Am betroffenen Vault (der hinter dem komprimierenden Proxy liegt, mit einem gespeicherten `remoteEtag` der Form
   `W/"…"` in seiner `sync-state.json` und einer unveränderten Server-Kopie) den zweiten Push aus Schritt 4
   wiederholen: die synchronisierte Notiz bearbeiten und „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** Das wiederkehrende „412“ ist verschwunden, das Hochladen gelingt, und der Server-Inhalt entspricht
     der lokalen Bearbeitung.
   - **Fehler:** Der Push wird erneut abgelehnt oder es erscheint wieder eine Konfliktkopie.
   - Wenn es einen solchen Vault nicht gibt, diesen Schritt im Pull Request als ungeprüft angeben. Private Daten
     dieses Vaults niemals in Testdaten, Protokolle oder das Repository kopieren.
6. Bewusste gleichzeitige Änderung (die Korrektur darf echte Konflikte nicht verschlucken): In Nextcloud den Text von
   `Remote note` ändern und ohne zu synchronisieren auch in Obsidian, dann „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** Die lokale Datei bleibt, `Remote note (Konflikt …).md` enthält den Server-Text, und beide Versionen
     bleiben erhalten.
   - **Fehler:** Eine der Versionen wird überschrieben oder es erscheint keine Konfliktkopie.

## Mobil (Handy im LAN oder VPN)

7. In Obsidian auf dem Handy einen neuen, leeren Vault anlegen. `main.js`, `manifest.json` und `styles.css` über die
   Links im Kommentar nach `<Vault>/.obsidian/plugins/nextcloud-collectives/` laden und das Plugin aktivieren.
   - **Erfolg:** Das Plugin erscheint unter Community-Plugins und lässt sich aktivieren.
8. In den Plugin-Einstellungen den Nextcloud-Link als Server eintragen und als `alice` anmelden (Login Flow).
   Dann „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** Der Ordner `ONC Preview` erscheint mit allen drei Seiten und ohne Konfliktkopie.
9. `Remote note` auf dem Handy bearbeiten und „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** Die Bearbeitung erreicht Nextcloud; es erscheint keine Konfliktkopie.
   - **Fehler:** Es erscheint eine Konfliktkopie oder die Bearbeitung fehlt auf dem Server.

## Aufräumen

Nichts zu tun: Schließen oder Mergen des Pull Requests löscht die Vorschau samt Daten.