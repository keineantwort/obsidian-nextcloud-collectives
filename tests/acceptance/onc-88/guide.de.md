# ONC-88: Aktuelle Seite in Collectives öffnen – Anleitung zur Abnahme

Was geprüft wird: Der Befehl „Aktuelle Seite in Collectives öffnen“ und die gleichnamigen Einträge im Datei- und im
Editor-Menü öffnen die Seite der Notiz im Browser; die Landing-Notiz öffnet die Startseite des Collectives. Ohne Notiz,
ohne verknüpfte Seite, bei geänderter Serveradresse, ohne App-Passwort und bei fehlender Verbindung gibt es
verständliche Hinweise statt eines falschen Öffnens. Der Befehl löst nie eine Synchronisierung aus und ändert weder den
Vault noch den Server.

Die Links stehen im Kommentar „PR preview: ready“ des Pull Requests. Nextcloud: die Wegwerf-Konten aus
`scripts/dev-nextcloud/.env.example` (`alice`, Admin `admin`).

## Ausgangszustand

- Server: das Collective `ONC Preview` des Benutzers `alice` mit der Startseite (`Readme`, Text mit „onc88-start“) und
  der Seite `A` (Text mit „onc88-a-unique“) aus `collective/`.
- Vault: `Local note` (ohne `nc_page_id`) und `Unknown page` (mit `nc_page_id` 999999, dem der Sync-State nicht kennt)
  im Vault-Root aus `vault/`, dazu diese beiden Anleitungen. Beide Notizen liegen bewusst außerhalb des Sync-Ordners:
  nur so bleibt der Server unverändert.
- Die Einrichtung führt einen ersten Sync aus. Danach hat der Vault den Ordner `ONC Preview` mit `ONC Preview`
  (Startseite) und `A`.

## Desktop (Obsidian im Browser)

1. „Jetzt synchronisieren“ ausführen und beide Servernoten im Vault prüfen.
   - **Erfolg:** `ONC Preview` enthält `ONC Preview` und `A` mit den Testfall-Texten. `Local note` und `Unknown page`
     liegen unverändert im Vault-Root, auf dem Server ist keine neue Seite entstanden, es gibt keine Konfliktkopie.
   - **Fehler:** eine der beiden Servernoten fehlt, eine der lokalen Notizen wurde hochgeladen, oder es erscheint eine
     Konfliktkopie.
2. `A` öffnen und den Befehl „Aktuelle Seite in Collectives öffnen“ aufrufen. Danach mit `A` einzeln das Datei-Menü
   (Rechtsklick) und das Editor-Menü (das Menü „…“) benutzen.
   - **Erfolg:** Jedes Mal öffnet der Browser die Seite `A` des Collectives (Text „onc88-a-unique“), an einer Adresse
     des Preview-Servers. In Obsidian ändert sich nichts, es läuft keine Synchronisierung.
   - **Fehler:** der Browser öffnet eine andere Seite (zum Beispiel die Startseite) oder gar nichts; im Vault oder auf
     dem Server ändert sich etwas.
3. Bei aktiver `A` im Datei-Menü der Landing-Notiz `ONC Preview` den Eintrag benutzen. Danach `ONC Preview` öffnen und
   den Befehl aufrufen.
   - **Erfolg:** Der Browser zeigt jeweils die Startseite des Collectives (Text „onc88-start“), nicht die Seite `A`.
   - **Fehler:** der Browser zeigt `A`, eine andere Seite oder eine falsche Adresse.
4. Ohne geöffnete Notiz den Befehl aufrufen. Danach `Local note` öffnen und den Befehl aufrufen, dasselbe mit
   `Unknown page`. Beide Notizen zusätzlich im Datei- und im Editor-Menü prüfen.
   - **Erfolg:** Ohne Notiz erscheint „Öffne zuerst eine Notiz.“ Bei beiden lokalen Notizen erscheint der Hinweis
     („Diese Notiz ist mit keiner bekannten Seite in Collectives verknüpft. …“) statt des Browsers – es öffnet sich
     keine fremde Seite. In beiden Menüs fehlt der Eintrag „Aktuelle Seite in Collectives öffnen“ (für Notizen
     außerhalb des Sync-Ordners zeigen die Menüs überhaupt keine Einträge des Plugins).
   - **Fehler:** ein Browser öffnet sich, der Hinweis fehlt, oder der Menüeintrag ist vorhanden.
5. Am Client das Netzwerk trennen (im Browser die Offline-Schaltung der Entwicklerwerkzeuge), `A` öffnen und den Befehl
   aufrufen. Danach das Netz wieder verbinden und den Befehl erneut aufrufen.
   - **Erfolg:** Ohne Netz erscheint ein verständlicher Fehler („Die Seite konnte nicht geöffnet werden: …“), kein
     Browser und keine falsche Seite. Nach dem Wiederverbinden öffnet sich wieder `A` (Text „onc88-a-unique“).
   - **Fehler:** ohne Netz öffnet sich eine Seite oder eine Meldung ohne Bezug; nach dem Wiederverbinden öffnet sich
     nicht `A`.
6. Popups für die Obsidian-Seite blockieren und `A` erneut per Befehl öffnen. Adresse und Seiteninhalt für `A` und für
   die Startseite am Preview-Server festhalten (siehe „Befund festhalten“).
   - **Erfolg:** Verhindert der Browser die Öffnung des Fensters, führt der angebotene Link („Seite noch einmal
     öffnen“) in der Meldung zu `A` (Text „onc88-a-unique“). Ein Haken bei der Abnahme bestätigt auch: die Adresse
     enthält `/index.php/apps/collectives/` (die in `docs/api-notes.md` §14 noch ungeprüfte Form).
   - **Fehler:** ohne sichtbares Fenster gibt es keinen Link, oder der Link führt woanders hin.
7. `A` offline lokal und parallel auf dem Server unterschiedlich ändern (je eine eigene Zeile). Danach das Netz
   verbinden, „Jetzt synchronisieren“ ausführen und den neuen Befehl auf `A` aufrufen.
   - **Erfolg:** Der Sync meldet den Konflikt (Konfliktkopie bzw. Konfliktliste). Der Befehl öffnet trotzdem die Seite
     `A` (Text „onc88-a-unique“) und lässt den Konflikt bestehen: keine Synchronisierung, die Konfliktkopie und der
     Eintrag in der Konfliktliste bleiben unverändert.
   - **Fehler:** der Befehl öffnet nicht `A`, er löst eine Synchronisierung aus, oder der Konflikt verschwindet.

## Mobil (Handy im LAN oder VPN)

8. In Obsidian auf dem Handy einen neuen, leeren Vault anlegen. `main.js`, `manifest.json` und `styles.css` über die
   Links im Kommentar nach `<Vault>/.obsidian/plugins/nextcloud-collectives/` laden und das Plugin aktivieren.
   - **Erfolg:** das Plugin erscheint unter Community-Plugins und lässt sich aktivieren.
9. In den Plugin-Einstellungen den Nextcloud-Link als Server eintragen und als `alice` anmelden (Login Flow). Danach
   „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** der Ordner `ONC Preview` erscheint mit `ONC Preview` und `A`.
10. `A` öffnen und den Befehl „Aktuelle Seite in Collectives öffnen“ aufrufen. Danach `A` im Datei-Menü (langes Tippen)
    und im Editor-Menü (das Menü „…“) benutzen.
    - **Erfolg:** jedes Mal öffnet der Browser des Handys die Seite `A` (Text „onc88-a-unique“).
    - **Fehler:** keiner der drei Wege öffnet `A`, oder es öffnet sich etwas anderes.
11. `ONC Preview` öffnen und per Befehl die Startseite öffnen; zusätzlich bei aktiver `A` das Datei-Menü der
    Landing-Notiz benutzen.
    - **Erfolg:** der Browser zeigt die Startseite (Text „onc88-start“).
    - **Fehler:** der Browser zeigt eine andere Seite.
12. Eine neue Notiz `Mobil lokal` im Vault-Root anlegen (außerhalb des Sync-Ordners) und den Befehl aufrufen, zusätzlich
    das Datei-Menü prüfen.
    - **Erfolg:** Hinweis statt Browser, der Menüeintrag fehlt; die Notiz wird beim nächsten Sync nicht hochgeladen.
    - **Fehler:** ein Browser öffnet sich, oder die Notiz erscheint auf dem Server.

## Befund festhalten

Für den Nachtrag in `docs/api-notes.md` §14 notieren: die vollständige Adresse der Seite `A`, die der Startseite und den
Seiteninhalt, den der Browser jeweils zeigt. Ob die Adresse `/index.php/apps/collectives/` enthält oder nicht, ist der
eigentliche Befund.

## Aufräumen

Nichts zu tun: Schließen oder Mergen des Pull Requests löscht die Vorschau samt Daten.