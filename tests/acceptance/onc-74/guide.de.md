# ONC-74: Anhangs-Konfliktkopie – Anleitung zur Abnahme

Was geprüft wird: Änderst du einen Anhang lokal und ändert sich die Datei auf dem Server zugleich, bleibt deine Datei
erhalten und die Server-Bytes werden als **eine** Konfliktkopie daneben gespeichert. Ändert sich die Server-Datei
erneut, wird genau diese Kopie am selben Ort aktualisiert (der Name behält die Zeit des ersten Konflikts), und weitere
Syncs legen nicht weiter Kopien an. Die automatisierte Unit-Regel beweist zusätzlich, dass eine angelegte oder
aktualisierte Kopie im Pfad-Verzeichnis des Laufs als belegt vermerkt wird (`occupied`) — dieses Verzeichnis ist in der
Oberfläche unsichtbar und deshalb kein Teil dieses manuellen Falls. Die Links stehen im Kommentar „PR preview: ready“
des Pull Requests. Nextcloud: die Wegwerf-Konten aus `scripts/dev-nextcloud/.env.example` (`alice`, Admin `admin`; die
Passwörter stehen in dieser Datei).

## Ausgangszustand

- Vault: der Ordner `ONC Preview` mit der Notiz `Attachment note` und ihrem blauen Anhangsbild
  `ONC Preview/_attachments/Attachment note/image.png` (aus `vault/`). Der Ordner `Replacement images` enthält das grüne
  `local.png`, das die Desktop-Schritte über `image.png` kopieren, um die lokalen Bytes zu ändern; der Ordner enthält
  keine Notizen und wird nie synchronisiert. Dazu diese beiden Anleitungen im Vault-Root.
- Server: das Collective `ONC Preview` des Benutzers `alice` mit der Startseite (aus `collective/`).
- Die Einrichtung hat bereits einen Sync ausgeführt. Er hat `Attachment note` und den Anhang hochgeladen; nur die
  Startseite kam vom Server. In Nextcloud behält der Anhang bei jedem Ersatz denselben Dateinamen: `image.png` im
  versteckten Ordner `.attachments.<pageId>` neben `Attachment note.md` (in den Files-Einstellungen „Versteckte
  Dateien anzeigen“ aktivieren, dann sind `.Collectives` und `.attachments.<pageId>` sichtbar).
- Für die Server-Änderungen zwei beliebige Bilder deines Geräts (Foto, Screenshot) verwenden, immer als `image.png`
  mit **Ersetzen** hochladen. Die Konfliktkopie heißt wie `image (Konflikt YYYY-MM-DD HHmm).png` (mit Obsidian auf
  Englisch `image (Conflict …).png`) und wird nie synchronisiert.

## Desktop (Obsidian im Browser)

1. Den Obsidian-Link öffnen. Die Zertifikatswarnung einmal akzeptieren (selbstsigniert); eine Anmeldung gibt es nicht.
   - **Erfolg:** Obsidian zeigt den Vault ohne Vault-Auswahl und ohne Dialog „Vertraust du dem Autor“.
   - **Fehler:** Vault-Auswahl, eingeschränkter Modus oder schwarzer Bildschirm.
2. Die Dateiliste ansehen und das Bild `ONC Preview/_attachments/Attachment note/image.png` öffnen.
   - **Erfolg:** `ONC Preview` enthält `ONC Preview` (Startseite), `Attachment note` und den Anhang; das Bild ist ein
     blaues Quadrat, und es gibt keine Konfliktkopie.
   - **Fehler:** Das Bild fehlt (der Setup-Sync hat es nicht hochgeladen), schon eine Konfliktkopie ist da, oder die
     Plugin-Einstellungen zeigen einen Fehler.
3. Die lokalen Bytes ändern, der Einbettungstext bleibt unverändert: das Terminal auf dem Desktop öffnen (GUI-Menü;
   sudo ohne Passwort) und ausführen

   ```
   sudo cp '/config/vault/Replacement images/local.png' '/config/vault/ONC Preview/_attachments/Attachment note/image.png'
   ```

   Dann `image.png` in Obsidian erneut öffnen.
   - **Erfolg:** `image.png` zeigt jetzt ein grünes Quadrat; der Text von `Attachment note` ist unverändert und
     bettet das Bild weiterhin ein.
   - **Fehler:** Das Bild ist noch blau, weg, oder der Notiztext hat sich geändert.
4. In Nextcloud die Server-Bytes unter demselben Namen ersetzen: als `alice` anmelden, in den Files „Versteckte
   Dateien anzeigen“ aktivieren, zu `.Collectives` › `ONC Preview` › `.attachments.<pageId>` gehen und ein beliebiges
   Bild deines Geräts als `image.png` hochladen; **Ersetzen** wählen.
   - **Erfolg:** Im Ordner liegt genau eine `image.png`, jetzt mit dem hochgeladenen Bild; es ist keine zweite Datei
     entstanden.
   - **Fehler:** „Beide behalten“ wurde gewählt und `image (1).png` liegt daneben (löschen und wiederholen) oder der
     Name heißt nicht mehr `image.png`.
5. In Obsidian „Jetzt synchronisieren“ ausführen (legt die Konfliktkopie an).
   - **Erfolg:** Die Synchronisierung meldet einen Konflikt („Attachment conflict copy created“ im Protokoll);
     `image.png` zeigt weiter das grüne Quadrat und hat deine Bytes behalten; genau eine neue `image (Konflikt …).png`
     daneben zeigt das von dir hochgeladene Server-Bild.
   - **Fehler:** `image.png` zeigt jetzt das Server-Bild (deine Änderung ist weg), es erscheint keine Kopie oder
     erscheinen mehrere.
6. In Nextcloud `image.png` erneut ändern (zweites Bild als `image.png` hochladen, **Ersetzen**). In Obsidian „Jetzt
   synchronisieren“ ausführen (aktualisiert die vorhandene Kopie am selben Ort).
   - **Erfolg:** Das Protokoll sagt „Attachment conflict copy updated“; die Kopie aus Schritt 5 zeigt das neuere
     Server-Bild und hat genau ihren Dateinamen behalten (erster Zeitstempel); `image.png` zeigt weiter das grüne
     Quadrat; es gibt weiter genau eine Konfliktkopie.
   - **Fehler:** Es erscheint zusätzlich `image (Konflikt …) (2).png`, die Kopie zeigt noch das ältere Server-Bild
     oder die grüne Lokaldatei hat sich geändert.
7. Noch einmal „Jetzt synchronisieren“ ausführen, ohne irgendetwas zu ändern.
   - **Erfolg:** Keine neue Konfliktkopie, kein Fehler, nichts weiter übertragen.
   - **Fehler:** Es erscheint eine weitere Kopie oder die Synchronisierung meldet eine fehlgeschlagene Datei.

## Mobil (Handy im LAN oder VPN)

Die Konfliktkopie und das grüne Original der Desktop-Sequenz erreichen ein zweites Gerät nie: Die Kopie ist lokal und
wird nicht synchronisiert, und ein geänderter lokaler Anhang wird nicht hochgeladen (ADR 0021). Eine frische Vault
zeigt deshalb nur, was der Server hält. Die Schritte 10 und 11 wiederholen die Konfliktsequenz dort am Handy, wo die
Vault-Dateien ersetzbar sind.

8. In Obsidian auf dem Handy einen neuen, leeren Vault anlegen. `main.js`, `manifest.json` und `styles.css` über die
   Links im Kommentar nach `<Vault>/.obsidian/plugins/nextcloud-collectives/` laden und das Plugin aktivieren.
   - **Erfolg:** Das Plugin erscheint unter Community-Plugins und lässt sich aktivieren.
9. In den Plugin-Einstellungen den Nextcloud-Link als Server eintragen und als `alice` anmelden (Login Flow).
   Dann „Jetzt synchronisieren“ ausführen.
   - **Erfolg:** Der Ordner `ONC Preview` erscheint mit `Attachment note` und `image.png`; das Bild zeigt das
     Server-Bild aus Schritt 6 (nicht das grüne Quadrat), und es gibt keine Konfliktkopie.
   - **Fehler:** `image.png` fehlt oder zeigt anderen Inhalt, es erscheint eine Konfliktkopie, obwohl in dieser Vault
     nichts geändert wurde, oder die Synchronisierung meldet einen Fehler.
10. Konflikt am Handy erzeugen: `ONC Preview/_attachments/Attachment note/image.png` über die Dateiverwaltung des
    Geräts durch ein beliebiges anderes Bild ersetzen (iOS: Dateien › „Auf meinem iPhone“ › Obsidian › der Vault;
    Android: eine Dateiverwaltung auf dem Vault-Ordner); die Einbettung in `Attachment note` muss unverändert bleiben.
    Lässt sich der Vault-Ordner von außen nicht beschreiben, diesen Schritt auslassen und die Schritte 10–11 im Pull
    Request als ungeprüft angeben. Danach in Nextcloud `image.png` noch einmal ersetzen (ein beliebiges Bild als
    `image.png` hochladen, **Ersetzen**) und auf dem Handy „Jetzt synchronisieren“ ausführen.
    - **Erfolg:** Neben `image.png` erscheint genau eine `image (Konflikt …).png`; `image.png` behält das eingesetzte
      Bild, und die Kopie zeigt das gerade hochgeladene Server-Bild.
    - **Fehler:** `image.png` zeigt jetzt das Server-Bild, es erscheint keine Kopie oder es erscheinen mehrere.
11. `image.png` in Nextcloud noch einmal ändern (ein weiteres Bild, **Ersetzen**) und auf dem Handy „Jetzt
    synchronisieren“ ausführen.
    - **Erfolg:** Dieselbe Kopie (gleicher Dateiname) zeigt jetzt das neueste Server-Bild; weiterhin genau eine Kopie;
      das lokale Bild ist unverändert.
    - **Fehler:** Es erscheint eine zweite Kopie, die Kopie behält das ältere Bild, oder die Synchronisierung meldet
      einen Fehler.
12. Grenze: Obsidian kann binäre Anhangs-Bytes am Handy nicht bearbeiten; die Änderung in Schritt 10 ist deshalb das
    Ersetzen der ganzen Bilddatei und gelingt nicht auf jedem Gerät. Was ein Handy nie anzeigt, ist die Kopie der
    Desktop-Sequenz (Schritte 5–6): Sie existiert nur in der Desktop-Vault. Die Desktop-Sequenz (Schritte 3–7) prüft
    Anlegen und In-place-Update der Kopie; die Unit-Regel beweist, dass die angelegte und aktualisierte Kopie als
    belegt vermerkt wird (`occupied`).

## Aufräumen

Nichts zu tun: Schließen oder Mergen des Pull Requests löscht die Vorschau samt Daten.