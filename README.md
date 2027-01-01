# Dartblick

Web-App, die Steeldarts mit der iPhone-Kamera erkennt und 301/501 zählt: allein, mit Freunden an einer Scheibe oder
online mit Spielcode. Kamerabilder bleiben auf dem Handy. Mit Konto liegen E-Mail, Profil und Spiele in eurem
Supabase-Projekt.

## Installieren

Link öffnen und den Schritten auf der Seite folgen: auf dem iPhone in **Safari**, auf Android in **Chrome**.
In der App gibt es unter „Freunde einladen“ einen QR-Code und den Link zum Verschicken.

Neue Versionen kommen beim nächsten Start von selbst.

## Veröffentlichen (einmal)

Alle Dateien in ein öffentliches GitHub-Repository auf den Branch `main` legen, dann unter **Settings > Pages** als
Quelle „Deploy from a branch“, `main` und `/ (root)` wählen. Der Link lautet `https://NAME.github.io/REPOSITORY/`.

## Konten und Online-Spiele einrichten (einmal für alle)

1. Bei [Supabase](https://supabase.com) ein kostenloses Projekt anlegen, Region Frankfurt.
2. Im **SQL Editor** den Inhalt von `supabase/schema.sql` ausführen. Nach Updates der Datei einfach noch einmal.
3. Unter **Authentication > Sign In / Providers > Email** „Confirm email“ ausschalten. Der eingebaute Mailversand
   von Supabase erreicht nur Mitglieder des Projekts, deine Freunde bekämen die Bestätigung nie.
4. In `config.js` die Projekt-URL (`https://….supabase.co`) und den *Publishable Key* eintragen.
   Niemals den *Secret Key*: Die Datei ist öffentlich.
5. Haben sich alle registriert, unter **Authentication > Sign In / Providers** „Allow new users to sign up“ ausschalten.

Die Tabellen sind von außen gesperrt, die App kommt nur über geprüfte Funktionen an die Daten. Kostenlose
Supabase-Projekte pausieren nach etwa einer Woche ohne Nutzung und lassen sich im Dashboard wieder starten.

Passwort vergessen? Im SQL Editor ein neues setzen (Adresse und Passwort anpassen):

```sql
update auth.users set encrypted_password = extensions.crypt('NEUES-PASSWORT', extensions.gen_salt('bf'))
where email = 'freund@example.com';
```

## Kamera aufstellen

- iPhone hochkant auf ein stabiles Stativ, etwa 80 cm bis 1 m entfernt, **seitlich** rund 45° versetzt, auf Höhe des Bulls.
- Nicht von unten oder oben: Dann liegen Pfeil und Schatten auf einer Linie.
- Gleichmäßiges Licht, am besten ein Lichtring um die Scheibe.
- Die Scheibe möglichst groß ins Bild holen. Die App findet sie selbst, du bestätigst nur die Linien.
- Die App erkennt Steeldart-Scheiben mit rot-grünen oder rot-blauen Ringen und E-Dart-Scheiben mit blau-roten Feldern.
  Andere Scheiben misst du von Hand ein und wählst dort die Bauart.
- Sitzt die 20 falsch, „Zahlen drehen“ tippen. Klappt die Suche nicht, geht es auch von Hand.

## Zweites Gerät als Anzeige

1. Dartblick auf dem zweiten Gerät installieren. Android: Link in Chrome öffnen, „App installieren“ tippen
   (oder Menü ⋮ > Zum Startbildschirm hinzufügen). iPad: wie oben über Safari.
2. Auf dem Handy an der Scheibe „Zweites Gerät“ tippen, der QR-Code erscheint.
3. Auf dem zweiten Gerät „Zweites Gerät: Code scannen“ tippen und den Code scannen.

Es zeigt Spielstand, Werte und die Scheibe mit den Darts und kann Würfe ändern, ergänzen und zurücknehmen. Beide Geräte
brauchen Internet und sind am besten im selben WLAN. Die Kopplung bleibt auch nach einem Neustart bestehen, bis man auf dem
Handy „Trennen“ oder auf der Anzeige ✕ tippt.

Die Ansage kommt vom zweiten Gerät, solange dort „Ton an“ steht, sonst vom Handy.

Die Geräte sprechen direkt und verschlüsselt miteinander (WebRTC). Nur der Verbindungsaufbau läuft über den kostenlosen
öffentlichen Server von [PeerJS](https://peerjs.com). `lib/` enthält PeerJS, qrcode-generator (beide MIT-Lizenz) und jsQR (Apache 2.0).

Wackelt die Kamera beim Spielen, rechnet die App das heraus. Wird das Stativ verschoben, sucht sie die Scheibe neu.

Gelbe Darts sind unsicher, darunter stehen die wahrscheinlichsten Alternativen. Sind alle Darts gezogen, wird die
Aufnahme übernommen. Mit „Manuell weiter“ (im Spiel oder auf der Startseite) geht es erst nach dem Tipper auf „Weiter“
weiter. Bouncer sieht die Kamera nicht, sie zählen 0.

## Online zusehen

Was der andere wirft, erscheint sofort auf der gezeichneten Scheibe und in den Dartfeldern. Über das Kamerasymbol neben der
Scheibe kannst du zusätzlich seine Live-Kamera ansehen. Er muss zustimmen und kann es jederzeit beenden; solange die eigene
Kamera gezeigt wird, ist das Symbol rot. Die Freigabe gilt, bis man das Spiel verlässt. Das Bild geht ohne Ton und
verschlüsselt direkt von Gerät zu Gerät. In manchen Netzen, vor allem über Mobilfunk, kommt so eine Verbindung nicht zustande;
die Würfe sind dann trotzdem live zu sehen.

## Erkennung verbessern

Korrigiere falsche Würfe im Spiel. Auf der Startseite lassen sich die letzten 40 Würfe dann über „Testdaten teilen“
als Datei verschicken: Bilder der Scheibe vor und nach jedem Wurf, das erkannte und das richtige Feld.

## Aufbau

Reines HTML, CSS und JavaScript ohne Build-Schritt. `js/finder.js` findet die Scheibe,
`js/align.js` verfolgt sie, `js/detector.js` erkennt die Darts, `js/x01.js` kennt die Regeln,
`js/match.js` steuert das Spiel. Tests mit simulierten Kamerabildern: `npm test` (Node 22 oder neuer, dauert ein paar Minuten).
