# Dartapp

Dart-Scorer als Web-App (läuft im Browser auf Tablet, Handy und PC, auch als installierte App).

## Funktionen
- Spielmodi: X01, Cricket, Cut-Throat, Shanghai, Half-It, Killer (alle auch gegen die KI)
- Training mit Struktur: 11 Übungen nach Fähigkeit, JDC Challenge als Einstufung (Gürtel Weiß bis Schwarz),
  Tagesplan „Dein Plan für heute“ mit Serie, 4 Trainingspfade (Einsteiger, Doppel, Checkout, Liga) mit Stufen
- Statistik-Seite: Checkout-Quote nach Restbereich, Quote pro Doppel, Aufnahme-Verteilung, Kopf an Kopf, Zeitraum
- Datensicherheit: Daten zusätzlich in IndexedDB, Warnung bei vollem Speicher, Papierkorb statt Löschen,
  Sicherung wird beim Laden zusammengeführt und lässt sich rückgängig machen, Erinnerung ans Sichern
- Bedienung: fünf Bereiche (Spielen, Training, Statistik, Verbinden, Profil), auf dem Tablet als Leiste links, auf dem Handy unten;
  letztes Spiel mit einem Tipp starten, Spielansicht ohne Scrollen, Effekte bei Bust/180/Checkout,
  Lieblingsdoppel pro Spieler für die Checkout-Wege, Schriften lokal (offline, keine Anfrage an Google)
- Dashboard mit Average, Verlauf, Bestenliste, Rekorden und Heatmap
- Spieler-Accounts (lokal gespeichert) mit Spielhistorie, Heatmap und Sicherung als Datei
- 1 bis 4 Spieler: Solo, gegen Freunde, gegen KI-Bots, Gäste ohne Account
- Spielverlauf (Scoresheet) im Spiel
- X01: 301, 501, 701 oder eigene Startzahl, Double/Single/Master Out, Double In, Legs und Sets
- 1-gegen-1-Ansicht mit riesigen Restpunkten, aktiver Spieler farbig hinterlegt
- Eingabe als Summe (Ziffernblock, Schnellwerte, Tastatur) oder Dart für Dart (S/D/T, Board antippen)
- Checkout-Wege live für die verbleibenden Darts, plus Alternative
- Rückgängig (auch über Legs hinweg), Statistik: Average, First 9, 180er, Checkout-Quote, bestes Leg
- KI-Bot mit 7 Stufen (Average ca. 30 bis 110), wirft wie ein echter Spieler mit Streuung
- Ansager per Sprachausgabe
- Autoscore per Kamera: Board kalibrieren (4 Punkte), Treffer werden per Bilddifferenz erkannt
- Handys als Kamera: alle scannen denselben QR-Code, das Tablet vergibt die Plätze und erkennt Handys wieder, Video geht per WebRTC direkt ans Tablet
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
`node tests/storage-test.mjs` prüft, dass alte Daten gelesen werden und Papierkorb, Sicherung und Import nichts verlieren.
`node tests/party-test.mjs` prüft die Regeln von Cricket, Cut-Throat, Shanghai, Half-It und Killer.
`node tests/sim.mjs` prüft Spiel-Logik und Checkouts und kalibriert den Bot.
`tests/vision-test.html` (über einen lokalen Server öffnen) testet die Treffererkennung mit synthetischen Bildern.
