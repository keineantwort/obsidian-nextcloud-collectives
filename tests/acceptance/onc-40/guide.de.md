# ONC-40: Anker auf Überschriften – Anleitung zur Abnahme

Was geprüft wird: Links auf Überschriften springen nach dem Sync in Obsidian und in Collectives zur richtigen Überschrift –
auch bei Leerzeichen und Umlauten (`Überblick zur Größe`, `Antrag stellen`) – und ein erneuter Sync ohne Änderungen meldet
nichts Neues und legt keine Konfliktkopie an. Die Links stehen im Kommentar „PR preview: ready“ des Pull Requests.
Nextcloud: die Wegwerf-Konten aus `scripts/dev-nextcloud/.env.example` (`alice`, Admin `admin`; die Passwörter stehen in
dieser Datei).

## Ausgangszustand

- Vault: der Ordner `ONC Preview` mit `ONC Preview` (Startseite), `Urlaub`, `Quelle` (vom Server) und `Local note`
  (aus `vault/`), dazu diese beiden Anleitungen im Vault-Root.
- Server: das Collective `ONC Preview` des Benutzers `alice` mit der Startseite, der Seite `Urlaub` (die Überschriften
  `Überblick zur Größe` und `Antrag stellen`) und der Seite `Quelle` (zwei Links in der Schreibweise
  `#h-uberblick-zur-grosse` und `#h-antrag-stellen`).
- Die Einrichtung hat bereits einen Sync ausgeführt. Er hat `Urlaub` und `Quelle` geholt und `Local note` hochgeladen.
- Die Links der Testdaten in `Quelle` stehen als relative Pfade ohne `fileId`, weil die Seiten-IDs erst beim Einsäen
  entstehen; die Ankerschreibweise ist die geprüfte der Text-App.

## Desktop (Obsidian im Browser)

1. Den Obsidian-Link öffnen. Die Zertifikatswarnung einmal akzeptieren (selbstsigniert); eine Anmeldung gibt es nicht.
   - **Erfolg:** Obsidian zeigt den Vault ohne Vault-Auswahl und ohne Dialog „Vertraust du dem Autor“.
   - **Fehler:** Vault-Auswahl, eingeschränkter Modus oder schwarzer Bildschirm.
2. Die Dateiliste ansehen.
   - **Erfolg:** `ONC Preview` enthält `ONC Preview` (Startseite), `Urlaub`, `Quelle` und `Local note`; es gibt keine
     Konfliktkopie.
   - **Fehler:** eine der vier Seiten fehlt, oder schon eine Konfliktkopie ist da.
3. `Quelle` öffnen und beide Links anklicken.
   - **Erfolg:** Der erste Link springt zur Überschrift `Überblick zur Größe`, der zweite zu `Antrag stellen` in `Urlaub`.
   - **Fehler:** Ein Link springt nur zu `Urlaub` ohne Zielüberschrift, zu einer falschen Überschrift oder gar nicht.
4. In Nextcloud den Ordner `ONC Preview` öffnen, `Local note` öffnen und den übertragenen Link anklicken.
   - **Erfolg:** Er springt zur Überschrift `Überblick zur Größe` in `Urlaub`.
   - **Fehler:** Der Link führt nur zur Seite oder woanders hin; im Seitentext steht der Link nicht als Collectives-Link
     (mit `?fileId=`).
5. In Obsidian ohne Änderungen auf das Sync-Symbol klicken („Jetzt synchronisieren“).
   - **Erfolg:** Die Meldung sagt, dass alles auf dem Stand ist („All 4 pages are up to date.“); die Dateiliste zeigt keine
     neue Änderung, und es erscheint keine Konfliktkopie. In Nextcloud hat sich kein Text geändert.
   - **Fehler:** Eine Notiz wird erneut geändert oder hochgeladen, oder `… (Konflikt ….).md` erscheint.

## Mobil (Handy im LAN oder VPN)

6. In Obsidian auf dem Handy einen neuen, leeren Vault anlegen. `main.js`, `manifest.json` und `styles.css` über die Links
   im Kommentar nach `<Vault>/.obsidian/plugins/nextcloud-collectives/` laden und das Plugin aktivieren.
   - **Erfolg:** Das Plugin erscheint unter Community-Plugins und lässt sich aktivieren.
7. In den Plugin-Einstellungen den Nextcloud-Link als Server eintragen und als `alice` anmelden (Login Flow). Dann
   „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** Der Ordner `ONC Preview` erscheint mit allen vier Seiten und ohne Konfliktkopie.
8. In `Quelle` beide Links antippen.
   - **Erfolg:** Beide springen zur richtigen Überschrift (`Überblick zur Größe`, `Antrag stellen`).
   - **Fehler:** Ein Link springt nur zur Seite oder zu einer falschen Überschrift.
9. Eine neue Notiz `Mobil` im Ordner `ONC Preview` anlegen, darin `[[Urlaub#Überblick zur Größe]]` tippen, synchronisieren.
   In Nextcloud die Seite `Mobil` öffnen und den Link antippen.
   - **Erfolg:** Er springt zur Überschrift `Überblick zur Größe` in `Urlaub`.
   - **Fehler:** Der Link führt nur zur Seite, oder der Linkschnitt der Seite zeigt einen anderen Anker als
     `#h-uberblick-zur-grosse`.
10. Ohne Änderungen nochmals „Jetzt synchronisieren“ ausführen.
    - **Erfolg:** Keine neue Änderung, keine Konfliktkopie.
    - **Fehler:** Die Seite `Mobil` wird erneut hochgeladen oder es erscheint eine Konfliktkopie.

## Aufräumen

Nichts zu tun: Schließen oder Mergen des Pull Requests löscht die Vorschau samt Daten.