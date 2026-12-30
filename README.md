# Dartblick

Web-App, die Steeldarts mit der iPhone-Kamera erkennt und 301/501 zählt: allein, mit Freunden an einer Scheibe oder
online mit Spielcode. Kamerabilder bleiben auf dem Handy, online werden nur Name und Punkte übertragen.

## Installieren

1. Den Link in **Safari** öffnen.
2. Teilen > **Zum Home-Bildschirm**.
3. Dartblick über das neue Icon starten und die Kamera erlauben.

Neue Versionen kommen beim nächsten Start von selbst.

## Veröffentlichen (einmal)

Alle Dateien in ein öffentliches GitHub-Repository auf den Branch `main` legen, dann unter **Settings > Pages** als
Quelle „Deploy from a branch“, `main` und `/ (root)` wählen. Der Link lautet `https://NAME.github.io/REPOSITORY/`.

## Online-Spiele einrichten (einmal für alle)

1. Bei [Supabase](https://supabase.com) ein kostenloses Projekt anlegen.
2. Im **SQL Editor** den Inhalt von `supabase/schema.sql` ausführen.
3. Unter **Authentication > Sign In / Providers** „Allow anonymous sign-ins“ einschalten.
4. In `config.js` die Projekt-URL (`https://….supabase.co`) und den *Publishable Key* eintragen.
   Niemals den *Secret Key*: Die Datei ist öffentlich.

Kostenlose Supabase-Projekte pausieren nach etwa einer Woche ohne Nutzung und lassen sich im Dashboard wieder starten.

## Kamera aufstellen

- iPhone hochkant auf ein stabiles Stativ, etwa 80 cm bis 1 m entfernt, **seitlich** rund 45° versetzt, auf Höhe des Bulls.
- Nicht von unten oder oben: Dann liegen Pfeil und Schatten auf einer Linie.
- Gleichmäßiges Licht, am besten ein Lichtring um die Scheibe.
- Die Scheibe möglichst groß ins Bild holen. Die App findet sie selbst, du bestätigst nur die Linien.
- Sitzt die 20 falsch, „Zahlen drehen“ tippen. Klappt die Suche nicht, geht es auch von Hand.

## Zweites Gerät als Anzeige

1. Dartblick auf dem zweiten Gerät installieren. Android: Link in Chrome öffnen, „App installieren“ tippen
   (oder Menü ⋮ > Zum Startbildschirm hinzufügen). iPad: wie oben über Safari.
2. Auf dem Handy an der Scheibe „Zweites Gerät“ tippen, der QR-Code erscheint.
3. Auf dem zweiten Gerät „Zweites Gerät: Code scannen“ tippen und den Code scannen.

Es zeigt Spielstand, Werte und die Scheibe mit den Darts und kann Würfe ändern, ergänzen und zurücknehmen. Beide Geräte
brauchen Internet und sind am besten im selben WLAN. Die Kopplung bleibt auch nach einem Neustart bestehen, bis man auf dem
Handy „Trennen“ oder auf der Anzeige ✕ tippt.

Die Geräte sprechen direkt und verschlüsselt miteinander (WebRTC). Nur der Verbindungsaufbau läuft über den kostenlosen
öffentlichen Server von [PeerJS](https://peerjs.com). `lib/` enthält PeerJS, qrcode-generator (beide MIT-Lizenz) und jsQR (Apache 2.0).

Wackelt die Kamera beim Spielen, rechnet die App das heraus. Wird das Stativ verschoben, sucht sie die Scheibe neu.

Gelbe Darts sind unsicher, darunter stehen die wahrscheinlichsten Alternativen. Sind alle Darts gezogen, wird die
Aufnahme übernommen. Bouncer sieht die Kamera nicht, sie zählen 0.

## Erkennung verbessern

Korrigiere falsche Würfe im Spiel. Auf der Startseite lassen sich die letzten 40 Würfe dann über „Testdaten teilen“
als Datei verschicken: Bilder der Scheibe vor und nach jedem Wurf, das erkannte und das richtige Feld.

## Aufbau

Reines HTML, CSS und JavaScript ohne Build-Schritt. `js/finder.js` findet die Scheibe,
`js/align.js` verfolgt sie, `js/detector.js` erkennt die Darts, `js/x01.js` kennt die Regeln,
`js/match.js` steuert das Spiel. Tests mit simulierten Kamerabildern: `npm test` (Node 22 oder neuer, dauert ein paar Minuten).
