# ONC-36: Verlorene Antwort auf „Seite anlegen“ – Anleitung zur Abnahme

Was geprüft wird: Hat der Server eine Seite angelegt, die Antwort ging aber verloren (die Verbindung brach direkt nach
dem Anlegen ab), erzeugt die nächste Synchronisierung weder eine zweite Seite noch eine leere Konfliktkopie. Sie
verknüpft die Notiz mit genau dieser leeren Seite und lädt ihren Text hoch – und nur dort: Eine Seite, die schon Text
hat, zwei leere Seiten mit demselben Namen und eine Datei, die eine offene Kollision belegt, werden nie übernommen und
nie überschrieben. Die Links stehen im Kommentar „PR preview: ready“ des Pull Requests. Nextcloud: Benutzer `alice`,
Passwort `local-alice-pw` (Admin: `admin` / `local-admin-pw`), die Wegwerf-Konten aus
`scripts/dev-nextcloud/.env.example`.

## Ausgangszustand

- Vault: nur der Collectives-Ordner `ONC Preview` mit seiner Startseite (von der Einrichtung geholt), dazu diese beiden
  Anleitungen im Vault-Root. Nirgends eine Notiz `Recovered …`.
- Server: das Collective `ONC Preview` des Benutzers `alice` mit genau seiner Startseite. Keine Seite `Recovered …`.
- Die Einrichtung hat bereits einen Sync ausgeführt.

Die Schritte unten bauen den Zustand direkt nach einer verlorenen Antwort auf „Seite anlegen“ **von Hand** auf: eine
Notiz ohne `nc_page_id` im Vault und eine leere Seite mit demselben Namen auf dem Server. Währenddessen ist die
automatische Synchronisierung aus, damit das Plugin nicht vorher selbst eine Seite für die Notiz anlegt.

## Desktop (Obsidian im Browser)

1. Den Obsidian-Link öffnen. Die Zertifikatswarnung einmal akzeptieren (selbstsigniert); eine Anmeldung gibt es nicht.
   - **Erfolg:** Obsidian zeigt den Vault ohne Vault-Auswahl und ohne Dialog „Vertraust du dem Autor“.
   - **Fehler:** Vault-Auswahl, eingeschränkter Modus oder schwarzer Bildschirm.
2. Einstellungen › Nextcloud Collectives Sync öffnen und im Abschnitt „Automatische Synchronisierung“
   „Beim Start synchronisieren“, „Bei Rückkehr zu Obsidian synchronisieren“ und „Nach Änderungen synchronisieren“
   **ausschalten** („Sync-Intervall (Minuten)“ auf 0).
   - **Erfolg:** die Schalter stehen auf aus; von jetzt an startet kein Sync von selbst.
3. In `ONC Preview` die Notiz `Recovered desktop.md` mit diesem Text anlegen (und sonst nichts, keine Eigenschaften):

   ```
   Dieser Text stand vor der Synchronisierung im Vault (ONC-36 Desktop).
   ```

   - **Erfolg:** die Dateiliste zeigt `ONC Preview/Recovered desktop.md`; es startet kein Sync von selbst.
   - **Fehler:** eine Sync-Meldung erscheint und die Notiz zeigt unten `nc_page_id` – die automatische
     Synchronisierung war nicht aus. Ausschalten und bei „Ausgangszustand“ neu beginnen (siehe Reset).
4. Den Nextcloud-Link öffnen, als `alice` / `local-alice-pw` anmelden, zu Collectives › ONC Preview gehen und dort eine
   neue Seite `Recovered desktop` unterhalb der Startseite anlegen. Den Text **leer** lassen und die Seite verlassen
   (navigiert weg).
   - **Erfolg:** die Seite `Recovered desktop` ist in der Liste und zeigt keinen eigenen Inhalt.
   - **Fehler/Hinweis:** hat der Editor etwas in die Seite geschrieben (auch schon ein Leerzeichen), weigert sich die
     Wiederherstellung im nächsten Schritt zu Recht, sie zu übernehmen – das ist die Regel „Seite mit Text“. Die Seite
     löschen und neu anlegen, ohne im Editor zu tippen.
5. In Obsidian einmal „Jetzt synchronisieren“ ausführen (Befehl oder das Symbol in der Seitenleiste).
   - **Erfolg:** eine Sync-Meldung ohne Fehler und ohne Konflikt. `Recovered desktop.md` behält seinen Text, und in
     seinem Quelltext (Frontmatter) steht `nc_page_id` mit der ID der Seite in Collectives. In Nextcloud zeigt die Seite
     `Recovered desktop` jetzt die Zeile aus der Notiz. Es existiert genau eine Seite `Recovered desktop` in
     Collectives; im Vault gibt es keine Datei `… (Konflikt …)`/`… (Conflict …)` und keine `Recovered desktop (2).md`.
   - **Fehler:** eine Seite „Recovered desktop (2)“, eine Notiz `Recovered desktop (2).md` oder eine Konfliktkopie
     neben der Notiz – die Wiederherstellung hat nicht gegriffen. Eine `Recovered desktop (Konflikt …).md` neben der
     Notiz bedeutet: Die Wiederherstellung lief, aber die Server-Seite war nicht leer (Schritt 4).
6. Ein weiteres Mal „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** die Meldung zeigt den Sync als fertig, es wird nichts mehr hoch- oder heruntergeladen (0 geändert),
     es erscheint keine zweite Seite und keine Konfliktkopie.

## Mobil (Telefon im LAN oder VPN)

7. In Obsidian auf dem Telefon einen **neuen, leeren Vault** anlegen. `main.js`, `manifest.json` und `styles.css` aus
   den Links im Kommentar nach `<vault>/.obsidian/plugins/nextcloud-collectives/` kopieren und das Plugin aktivieren.
   In den Plugin-Einstellungen den Nextcloud-Link als Server eintragen und als `alice` anmelden (Login-Flow).
   - **Erfolg:** das Plugin ist aktiv und angemeldet; nach „Jetzt synchronisieren“ erscheint der Ordner `ONC Preview`
     mit der Startseite und den Seiten `Recovered desktop` (mit Text) aus den Desktop-Schritten.
8. Auf dem Telefon die automatische Synchronisierung wie in Schritt 2 ausschalten. Die Notiz
   `ONC Preview/Recovered mobile.md` mit diesem Text anlegen:

   ```
   Dieser Text stand vor der Synchronisierung im Vault (ONC-36 Mobil).
   ```

   In Nextcloud (Telefon-Browser oder Desktop) eine **leere** Seite `Recovered mobile` unterhalb der Startseite anlegen.
   Dann auf dem Telefon „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** wie in Schritt 5: eine Seite `Recovered mobile`, ihr Text ist die Zeile aus der Notiz, die Notiz hat
     die `nc_page_id` dieser Seite, kein `… (2)` und keine Konfliktkopie.
   - **Fehler:** wie in Schritt 5.

## Mehrdeutiger Fall (zwei leere Seiten mit demselben Namen)

9. In `ONC Preview` die Notiz `Recovered twin.md` mit diesem Text anlegen:

   ```
   Dieser Text stand vor der Synchronisierung im Vault (ONC-36 Twin).
   ```

   In Nextcloud **zwei** leere Seiten anlegen, beide mit dem Titel `Recovered twin` unterhalb der Startseite (nach
   einander anlegen; die zuerst angelegte Seite hat die niedrigere ID). Dann „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** das Plugin verknüpft **keine** der beiden Seiten mit der Notiz (`Recovered twin.md` behält keine
     `nc_page_id`) und überschreibt keine der Seiten (beide bleiben in Collectives leer). Neben der Notiz erscheint
     eine Konfliktkopie `Recovered twin (Konflikt …).md` mit dem leeren Text der Seite mit der **niedrigeren** ID, und
     die zweite Seite kommt als `Recovered twin (2).md` in den Vault. Die Entscheidung bleibt bei dir.
   - **Fehler:** die Notiz wurde mit einer der Seiten verknüpft, obwohl es zwei Kandidaten gab, oder eine Seite hat den
     Text der Notiz bekommen.
10. Optional, um sauber aufzuräumen: den Befehl „Konflikte anzeigen“ öffnen (oder auf `NC ⚠︎ 1` in der Statusleiste
    klicken) und für die Kollision **Lokal behalten** wählen.
    - **Erfolg:** die Notiz `Recovered twin.md` wird mit der Seite mit der niedrigeren ID verknüpft und der nächste
      Sync lädt ihren Text dorthin hoch; die Konfliktkopie kommt in den Papierkorb. `Recovered twin (2).md` und ihre
      Seite bleiben zum manuellen Zusammenführen oder Löschen.

## Reset (um einen Schritt zu wiederholen)

- Im Vault: die Notizen `Recovered desktop.md`, `Recovered mobile.md` und `Recovered twin.md` löschen, dazu alle
  `… (2).md`-Notizen und alle Konfliktkopien (`… (Konflikt …)`); auch den Obsidian-Papierkorb dieser Namen leeren.
- In Collectives: die Seiten `Recovered desktop`, `Recovered mobile` und **beide** `Recovered twin`-Seiten in den
  Papierkorb werfen (Collectives › ONC Preview › jeweilige Seite › Seite löschen), sodass nur die Startseite bleibt.
- Dann die Eingangsschritte des Abschnitts wiederholen, den du prüfen willst (mit ausgeschalteter automatischer
  Synchronisierung).
- Kompletter Reset: Das Schließen (oder Zusammenführen) des Pull Requests löscht die Vorschau und alle ihre Daten.

## Aufräumen

Nichts zu tun: Das Schließen oder Zusammenführen des Pull Requests löscht die Vorschau und alle ihre Daten.