# Dartapp

Dart-Scorer als Web-App (läuft im Browser auf Tablet, Handy und PC, auch als installierte App).

## Funktionen
- Dashboard mit Average, Verlauf, Bestenliste, Rekorden und Heatmap
- Spieler-Accounts (lokal gespeichert) mit Spielhistorie, Heatmap und Sicherung als Datei
- 1 bis 4 Spieler: Solo, gegen Freunde, gegen KI-Bots, Gäste ohne Account
- Training: Around the Clock, Bob's 27, Checkout-Training
- Spielverlauf (Scoresheet) im Spiel
- X01: 301, 501, 701 oder eigene Startzahl, Double/Single/Master Out, Double In, Legs und Sets
- 1-gegen-1-Ansicht mit riesigen Restpunkten, aktiver Spieler rot markiert
- Eingabe als Summe (Ziffernblock, Schnellwerte, Tastatur) oder Dart für Dart (S/D/T, Board antippen)
- Checkout-Wege live für die verbleibenden Darts, plus Alternative
- Rückgängig (auch über Legs hinweg), Statistik: Average, First 9, 180er, Checkout-Quote, bestes Leg
- KI-Bot mit 7 Stufen (Average ca. 30 bis 110), wirft wie ein echter Spieler mit Streuung
- Ansager per Sprachausgabe
- Autoscore per Kamera: Board kalibrieren (4 Punkte), Treffer werden per Bilddifferenz erkannt
- Handy als zweite Kamera: QR-Code scannen, Video geht per WebRTC direkt ans Tablet
- Lernendes Modell: jede Bestätigung und Korrektur trainiert pro Kamera die versteckte Spitzenlänge,
  ein lokales Korrekturfeld, die Blickrichtung der Darts, die Kamera-Gewichtung und die Empfindlichkeit.
  Export/Import als JSON.

## Starten
Kamera und Kopplung brauchen HTTPS (oder localhost). Einfach den Ordner auf einen statischen Host legen
(z. B. GitHub Pages, Netlify, Cloudflare Pages). Lokal: `python3 -m http.server` im Ordner und
`http://localhost:8000` öffnen.

Die Kopplung Handy ↔ Tablet nutzt den kostenlosen PeerJS-Vermittlungsserver nur für den Verbindungsaufbau;
das Video läuft direkt zwischen den Geräten. Beide Geräte am besten im selben WLAN.

## Tests
`node tests/sim.mjs` prüft Spiel-Logik und Checkouts und kalibriert den Bot.
`tests/vision-test.html` (über einen lokalen Server öffnen) testet die Treffererkennung mit synthetischen Bildern.
