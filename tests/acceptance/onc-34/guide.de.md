# ONC-34: Aktuelle Seite synchronisieren und Läufe für wenige Seiten – Abnahmeguide

Was hier geprüft wird: Der Befehl **Aktuelle Seite synchronisieren** und die automatische Synchronisierung nach
reinen Textänderungen schreiben nur die geänderten Seiten; alles andere bleibt unverändert, wie es ist. Ein voller
Lauf (**Jetzt synchronisieren**, Start, Intervall, Zurück in die App) deckt weiterhin den ganzen Vault ab. Jede
Änderung an der Struktur – eine Seite, die ein Umbenennen, Verschieben oder eine Löschenentscheidung braucht – lässt
das Plugin den schmalen Lauf verwerfen und stattdessen den ganzen Vault synchronisieren („Diese Seite braucht eine
vollständige Synchronisierung. Der ganze Tresor wird jetzt synchronisiert.“). Die Links stehen im Kommentar
„PR preview: ready“ des Pull Requests. Nextcloud: die Wegwerf-Konten aus
`scripts/dev-nextcloud/.env.example` (`alice`, Admin `admin`; die Passwörter stehen in dieser Datei).

## Ausgangszustand

- Vault: der Ordner `ONC Preview` mit den Notizen `A` und `B` und dem blauen Anhangsbild
  `ONC Preview/_attachments/A/image.png` (aus `vault/`, exakt die unten festgehaltenen Texte), dazu die Startseite
  `ONC Preview`, die vom Server kam (`collective/Readme.md`). Die beiden Guides liegen im Wurzelordner des Vaults.
- Server: das Collective `ONC Preview` des Benutzers `alice` mit seiner Startseite; `A` und `B` hat die erste
  Synchronisierung des Setups hochgeladen.
- Exakt gefatete Texte:

  ```
  # A

  Page A of the ONC-34 test case with the unique text "onc34-a-unique".

  It links to page B: [[B]]

  ![[ONC Preview/_attachments/A/image.png]]
  ```

  ```
  # B

  Page B of the ONC-34 test case with the unique text "onc34-b-unique".
  ```

- Eingestellte Regie für die ersten Schritte (Plugin-Einstellungen → Automatische Synchronisierung):
  **Sync-Intervall (Minuten)** `0`, **Beim Start synchronisieren** aus, **Bei Rückkehr zu Obsidian** aus,
  **Nach Änderungen synchronisieren** aus. Schalte **Nach Änderungen synchronisieren** in Schritt 9 wieder an. Benutze
  in diesen Schritten weder das Symbol in der Seitenleiste noch die Statusleiste – jeder Klick dort ist ein voller
  Lauf; die Schritte nennen absichtlich den Befehl.
- In Nextcloud prüfst du Texte unter „Dateien“ › `.Collectives` › `ONC Preview` (in den Datei-Einstellungen
  „Versteckte Dateien anzeigen“ aktivieren). Der hochgeladene Inhalt von `A` liegt in der Datei `A.md`; der Anhang
  liegt daneben in `.attachments.<pageId>/image.png`. Textseiten öffnest du am einfachsten mit „Bearbeiten“
  (Klartext-Ansicht).

## Desktop (Obsidian im Browser)

1. Öffne den Obsidian-Link. Bestätige einmal die Zertifikatswarnung (selbst signiert); einen Login gibt es nicht.
   - **Erfolg:** Obsidian zeigt den Vault ohne Vault-Auswahl und ohne Dialog „Verfasser vertrauen“.
   - **Fehler:** eine Vault-Auswahl, der eingeschränkte Modus oder ein schwarzer Bildschirm.
2. Die Links des Setups abschließen, damit spätere Schritte Formate vergleichen können: Führe einmal
   **Jetzt synchronisieren** aus. Zeigt die Seite `A` auf dem Server noch ein rohes `[[B]]`, hänge in `A` ein
   Leerzeichen an und führe **Jetzt synchronisieren** noch einmal aus.
   - **Erfolg:** `A.md` auf dem Server zeigt den Link auf `B` als Markdown-Link mit `?fileId=` (zum Beispiel
     `[B](B.md?fileId=…)`) und die Einbettung als `![…](.attachments.<pageId>/image.png)`; kein `[[` bleibt stehen.
     Die Zusammenfassung meldet nach dem letzten Lauf, dass alles aktuell ist.
   - **Fehler:** `[[B]]` bleibt auf dem Server, oder die Zusammenfassung meldet eine fehlgeschlagene Seite.
3. Befehl, lokale Änderung: Öffne `A`, ersetze `onc34-a-unique` durch `onc34-a-cmd1` und rufe
   **Aktuelle Seite synchronisieren** auf (Befehlspalette; das Symbol in der Seitenleiste würde alles laufen lassen).
   - **Erfolg:** eine normale Zusammenfassung (zum Beispiel „Synchronisierung abgeschlossen. Hochgeladen: 1“);
     `A.md` auf dem Server enthält jetzt `onc34-a-cmd1` und nicht mehr `onc34-a-unique`; sein Link und die Einbettung
     haben genau das Format aus Schritt 2; `B` ist auf dem Server unverändert (weiter `onc34-b-unique`, kein anderer
     Text) und im Vault.
   - **Fehler:** `B` wurde mitgeschrieben, `A` wurde nicht hochgeladen, oder der Servertext von `A` enthält `[[`.
4. Befehl, ausstehende lokale Änderung einer anderen Seite: Öffne `B`, ersetze `onc34-b-unique` durch
   `onc34-b-local`, öffne dann `A` und rufe **Aktuelle Seite synchronisieren** ohne Änderung an `A` auf.
   - **Erfolg:** Die Zusammenfassung meldet, dass die Seite aktuell ist (oder lädt nichts hoch); das Vault-`B`
     behält `onc34-b-local`, und `B.md` auf dem Server ist weiter `onc34-b-unique` – der Befehl hat `B` nicht
     mitgenommen.
   - **Fehler:** `B` erreicht den Server, das Vault-`B` verliert seine Änderung, oder der Befehl meldet einen Fehler.
5. Der volle Lauf löst die ausstehende Änderung auf: Führe **Jetzt synchronisieren** aus.
   - **Erfolg:** `B.md` auf dem Server enthält jetzt `onc34-b-local`; `A` ist unverändert; eine normale
     Zusammenfassung.
   - **Fehler:** `B` ist auf dem Server noch `onc34-b-unique`, oder die lokale Änderung ist weg.
6. Link in ein anderes Collective: Lege in Nextcloud ein zweites Collective `Other` an (App Collectives →
   „Neues Collective erstellen“) mit einer Seite `Target`, deren Text `onc34-target-in-other` enthält. Führe dann in
   Obsidian einmal **Jetzt synchronisieren** aus (der Ordner `Other` erscheint). Hänge in `A` die Zeile
   `See [[Target]].` nach der `B`-Zeile an. Rufe **Aktuelle Seite synchronisieren** auf.
   - **Erfolg:** `A.md` auf dem Server enthält `See […]` mit einem Link, der mit `/apps/collectives/other-` beginnt
     (die Seite `Target` des Collectives `Other`); der Link auf `B` behält sein `?fileId=`-Format, und kein `[[`
     bleibt stehen.
   - **Fehler:** `[[Target]]` kommt unverändert auf dem Server an, dem Link fehlt die Form
     `/apps/collectives/other-`, oder ohne Auftrag wurde der ganze Vault synchronisiert (der Lauf soll auf `A`
     begrenzt sein).
7. Befehl, ausstehende Remote-Änderung einer anderen Seite: Bearbeite in Nextcloud `B` (hänge die Zeile
   `B on the server: onc34-b-remote` an), ersetze dann in Obsidian `onc34-a-cmd1` in `A` durch `onc34-a-cmd2` und rufe
   **Aktuelle Seite synchronisieren** auf.
   - **Erfolg:** `A.md` auf dem Server enthält `onc34-a-cmd2`; das Vault-`B` enthält `onc34-b-remote` noch nicht;
     `B.md` auf dem Server behält die Remote-Zeile.
   - **Fehler:** Die Remote-Änderung von `B` wurde gezogen, obwohl niemand `B` wollte, oder `A` wurde nicht
     hochgeladen.
8. Der volle Lauf holt die Remote-Änderung: Führe **Jetzt synchronisieren** aus.
   - **Erfolg:** Das Vault-`B` enthält jetzt `onc34-b-remote`; `A` ist unverändert; eine normale Zusammenfassung.
   - **Fehler:** Die Remote-Zeile fehlt im Vault weiter, oder eine der beiden Änderungen von `B` ist weg.
9. Automatische Läufe nach Textänderungen: Aktiviere **Nach Änderungen synchronisieren** und stelle
   **Wartezeit nach der letzten Änderung (Sekunden)** auf `5`. (Intervall, Start und Vordergrund aus lassen.)
   1. Bearbeite `A` (ersetze `onc34-a-cmd2` durch `onc34-auto1`) und hör auf zu tippen. Benutze keinen Befehl.
      - **Erfolg:** Nach etwa 5 Sekunden enthält `A.md` auf dem Server `onc34-auto1`; kein Dialog und (wenn nichts
        Aufmerksamkeit braucht) keine Zusammenfassung – der Lauf ist still. `B` bleibt unberührt.
      - **Fehler:** `A` kommt nicht an, ein Dialog öffnet sich, oder `B` wird geschrieben.
   2. Zwei Änderungen in einem Fenster: Bearbeite `A` (ersetze `onc34-auto1` durch `onc34-auto2a`) und innerhalb der
      Wartezeit `B` (hänge die Zeile `B: onc34-auto2b` an). Dann warten.
      - **Erfolg:** Nach der Wartezeit stehen beide Zeilen auf dem Server (`A.md` hat `onc34-auto2a`, `B.md` hat
        `onc34-auto2b`), ohne Dialog.
      - **Fehler:** Nur eine der beiden Änderungen kommt an.
   3. Struktur-Änderung löst den ganzen Vault aus: Lege in `ONC Preview` eine neue Notiz `C` mit dem Text
      `Note C: onc34-auto3.` an und warte.
      - **Erfolg:** Die Notiz `C` wird auf dem Server eine Seite von `ONC Preview` (Verhalten des vollen Laufs: die
        lokale Notiz bekommt ihre `nc_page_id`, der Text kommt unverändert an). Die Synchronisierung ist nicht auf
        `A` oder `B` begrenzt.
      - **Fehler:** `C` wird auf dem Server nicht angelegt, obwohl es eine Notiz in `ONC Preview` ist, oder der Lauf
        scheitert.
10. Konflikt auf der Seite des Befehls: Ersetze in Nextcloud `onc34-auto2a` in `A` durch `onc34-a-remote`; ersetze im
    Vault `onc34-auto2a` durch `onc34-a-local` und rufe **Aktuelle Seite synchronisieren** auf.
    - **Erfolg:** Kein stilles Überschreiben: Das Vault-`A` behält `onc34-a-local`, und daneben liegt die
      Konfliktkopie `A (Konflikt …)` mit `onc34-a-remote` (Modus „Beide behalten“: Konfliktkopien anlegen; stelle die
      Konflikteinstellung vorher um, wenn du einen Dialog sehen willst). Die Zusammenfassung nennt den Konflikt.
    - **Fehler:** Eine der beiden Änderungen ist spurlos weg, oder weder Konfliktkopie noch Dialog erscheinen.
11. Befehl auf einer Konfliktseite: Solange der Konflikt offen ist, rufe auf `A` noch einmal
    **Aktuelle Seite synchronisieren** auf.
    - **Erfolg:** „Diese Seite hat einen offenen Konflikt. Nutze den Befehl „Konflikte anzeigen“, um zu entscheiden,
      welche Version gilt.“ und nichts wird geschrieben. **Konflikte anzeigen** öffnet den Dialog mit `A`.
    - **Fehler:** Der Befehl läuft trotzdem, oder der Hinweis fehlt.
12. Der volle Lauf bleibt intakt: Löse den Konflikt in **Konflikte anzeigen** (behalte eine der Seiten), hänge dann
    `B: onc34-full1.` an `B` im Vault an und führe **Jetzt synchronisieren** aus.
    - **Erfolg:** Die vollen Läufe verhalten sich wie immer: Die Zusammenfassung zählt zusammen, was passiert ist,
      und danach stimmen Vault und Server überein (inklusive `A`, `B`, `C` und `Other`) ohne Fehler.
    - **Fehler:** Ein Fehler erscheint, Seiten gehen verloren, oder der volle Lauf trägt die Änderung nicht über.
13. Kontextmenüs, die angeklickte Notiz: Der Eintrag **Aktuelle Seite synchronisieren** synchronisiert die Notiz,
    die du anklickst, auch wenn eine andere Notiz geöffnet ist.
    1. Menü der Dateiliste bei geöffneter anderer Notiz: Hänge die Zeile `Menu: onc34-menu1.` am Ende von `A` an,
       öffne dann `B` und lasse es geöffnet (ändere `B` nicht). Rechtsklicke in der Dateiliste auf `A` und wähle
       **Aktuelle Seite synchronisieren**.
       - **Erfolg:** `A.md` auf dem Server enthält `Menu: onc34-menu1.`; `B` ist im Vault und auf dem Server
         unverändert, und die Zusammenfassung nennt nur die eine Seite (zum Beispiel „Synchronisierung
         abgeschlossen. Hochgeladen: 1“). `B` war die geöffnete Notiz, synchronisiert wurde die angeklickte Notiz
         `A`.
       - **Fehler:** `A` kommt nicht an, `B` wird geschrieben, oder die Zusammenfassung meldet mehr.
    2. Editor-Menü: Öffne `A`, hänge die Zeile `Menu: onc34-menu2.` an, rechtsklicke in den Text und wähle
       **Aktuelle Seite synchronisieren**.
       - **Erfolg:** `A.md` auf dem Server enthält `Menu: onc34-menu2.`; die anderen Seiten sind unverändert.
       - **Fehler:** Der Eintrag fehlt im Editor-Menü, oder `A` kommt nicht an.
    3. Ordner-Menü: Öffne die Startseite (die Notiz `ONC Preview` im Ordner `ONC Preview`), hänge die Zeile
       `Menu: onc34-menu3.` an und schließe sie dann. Rechtsklicke in der Dateiliste auf den Ordner `ONC Preview`
       und wähle **Aktuelle Seite synchronisieren**.
       - **Erfolg:** Die Startseite auf dem Server (`Readme.md` unter `.Collectives` › `ONC Preview`) enthält
         `Menu: onc34-menu3.`; `A` und `B` sind unverändert.
       - **Fehler:** Der Ordner synchronisiert seine Notiz nicht, oder eine andere Notiz wird synchronisiert.

## Mobile (Telefon im LAN oder per VPN)

Die mobile Sequenz steht für sich: Ein frischer Vault auf dem Telefon zeigt nur, was auf dem Server liegt. Die
Plugin-Dateien kommen aus den Links des Kommentars (`main.js`, `manifest.json`, `styles.css`).

14. Lege in Obsidian auf dem Telefon einen neuen, leeren Vault an, kopiere die Plugin-Dateien nach
    `<vault>/.obsidian/plugins/nextcloud-collectives/`, aktiviere das Plugin, melde dich als `alice` an (Login Flow)
    und führe **Jetzt synchronisieren** aus.
    - **Erfolg:** `ONC Preview` erscheint mit `A`, `B` und – aus den Desktop-Schritten – `C` und `Other`; die Texte
      stimmen exakt mit dem Server überein.
    - **Fehler:** Ein Sync-Fehler, oder Notizen fehlen.
15. Befehl auf dem Telefon: Bearbeite `A` – ersetze den Text seiner Zeile mit dem Erkennungswert (die Zeile mit
    `onc34-a-remote` bzw. `onc34-a-local`, die du in Schritt 12 behalten hast) durch `onc34-mobile1` – und rufe
    **Aktuelle Seite synchronisieren** aus der Befehlspalette auf (Tippen genügt, kein Zeiger nötig).
    - **Erfolg:** `A.md` auf dem Server enthält `onc34-mobile1`; `B`, `C` und `Other` bleiben unberührt, und die
      Zusammenfassung ist dieselbe wie auf dem Desktop.
    - **Fehler:** Es kommt nichts an, oder andere Seiten werden geschrieben.
16. Kontextmenü auf dem Telefon: Öffne `A`, hänge die Zeile `Menu: onc34-menu4.` an, öffne dann `B` und lasse es
    geöffnet. Tippe lange auf `A` in der Dateiliste und wähle **Aktuelle Seite synchronisieren** (derselbe Eintrag
    wie auf dem Desktop).
    - **Erfolg:** `A.md` auf dem Server enthält `Menu: onc34-menu4.`; `B` bleibt unberührt, und die Zusammenfassung
      ist dieselbe wie auf dem Desktop.
    - **Fehler:** Der Eintrag fehlt im Lang-Tipp-Menü, es kommt nichts an, oder andere Seiten werden geschrieben.
17. Automatische Änderung auf dem Telefon: Aktiviere **Nach Änderungen synchronisieren** (5 s) und bearbeite `B`
    (hänge `B: onc34-mobile2` an). Verlasse die App und komme zurück, falls die Wartezeit im Vordergrund nicht
    auslöst.
    - **Erfolg:** `B.md` auf dem Server enthält `onc34-mobile2`; das Plugin steht nicht im Weg.
    - **Fehler:** Die Änderung kommt nicht an, oder die App stürzt ab/hängt.
18. Keine geeignete Notiz: Lege eine Notiz `Roh` im Wurzelordner des Vaults an (nicht in einem Collective-Ordner) und
    rufe dort **Aktuelle Seite synchronisieren** auf.
    - **Erfolg:** „Diese Notiz ist noch nicht mit einer synchronisierten Seite verknüpft. Starte „Jetzt
      synchronisieren“, um sie zu synchronisieren.“ und auf dem Server wird nichts geschrieben.
    - **Fehler:** Der Befehl läuft, oder der Hinweis fehlt.

## Aufräumen

Nichts zu tun: Das Schließen oder Zusammenführen des Pull Requests löscht die Vorschau und ihre Daten. Die
Konfliktkopie liegt nur lokal im Desktop-Vault; lösche sie von Hand, wenn sie stört.