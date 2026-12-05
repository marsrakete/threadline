# Threadline: Textaufteilung (Codeanalyse)

Stand: 2026-12-05, Branch `main` zum Analysezeitpunkt. Quellen: `js/composer/composer-splitter.js`, `js/composer/composer-main.js`, `js/composer/composer-validation.js`.

## Eingabe und manuelle Trennung
- Zeilenenden CRLF werden zu LF normalisiert.
- Der Eingabetext wird an jedem Vorkommen des Markers `%%` getrennt (nicht nur an alleinstehenden Zeilen). Der Marker selbst erscheint nicht im Post.
- Jeder Teil wird separat normalisiert: Leerzeichen/Tabs vor Zeilenumbrüchen entfernt, drei oder mehr aufeinanderfolgende Zeilenumbrüche zu zwei reduziert, Anfang und Ende getrimmt. Leere Teile werden verworfen.
- Jeder nichtleere manuelle Teil beginnt mindestens einen neuen Post; ein zu langer Teil wird automatisch weitergeteilt.

## Automatische Trennung
- Tokenisierung mit `/\n|[^\s\n]+|[ \t]+/g`: Zeilenumbrüche, Leerraumläufe und Wörter.
- Greedy-Füllung: Ein Token wird angehängt, solange die Postgrenzen eingehalten werden. Andernfalls wird der bisherige Post getrimmt abgeschlossen und das Wort startet den nächsten.
- Leerzeichen werden nur an bestehende Posts angehängt, wenn sie noch passen; an Postanfängen entfallen sie.
- Zeilenumbrüche werden möglichst erhalten. Bei Platzmangel wird ein Post beendet.
- **Keine erkennbare Priorisierung von Satzenden oder Absätzen**: Die Automatik trennt nach Wortgrenzen und Größenbudget. Das erklärt ungünstige Umbrüche innerhalb eines Satzes.
- Überschreitet ein einzelnes Wort das Limit, wird es nach Graphem-Clustern in passende Teile zerlegt.

## Zeichenzählung und Grenzen
- Sichtbare Zeichen: `Intl.Segmenter(...,{granularity:"grapheme"})`, ersatzweise `Array.from`. Zusammengesetzte Emojis zählen daher meist als ein Graphem.
- Zusätzlich UTF-8-Bytes mit `TextEncoder`; beide Grenzen müssen eingehalten werden.
- Im Testaufbau: 300 Grapheme und 3000 UTF-8-Bytes pro Post. Konkrete Laufzeitkonstanten und Einstellungen bei Bedarf im Composer-Einstieg prüfen.
- JavaScript `.length` ist **nicht** die korrekte Zeichenzählung für Emoji-Sequenzen.

## Dekorationen und Sonderfälle
- Optionale Zusätze: Thread-Zähler (`1/N`), Fortsetzungs-Emoji `⤵️`, Thread-Einleitung und Hashtags. Sie reduzieren das Textbudget.
- Bei aktivierten Dekorationen wird die Anzahl der Posts iterativ geschätzt und bis zu 12-mal neu aufgeteilt; danach erfolgt ein Fallback.
- Hashtags können einmalig oben/unten oder wiederholt pro Post erscheinen, abhängig von den Einstellungen.
- `buildComposedText` fügt je nach Hashtag-Platzierung Hashtags an den Gesamttext an.
- `composer-validation.js` prüft beide Grenzen und meldet zu lange Abschnitte.

## Beispiele (ohne Dekorationen, Grenze 300 Grapheme / 3000 Bytes)
1. `Hallo Welt` → ein Post: `Hallo Welt`.
2. `Hallo%%Welt` → zwei Posts: `Hallo`, `Welt`.
3. `Hallo\n\n\nWelt` → ein Post: `Hallo\n\nWelt`.
4. `Hallo %% Welt` → zwei Posts: `Hallo`, `Welt`.
5. `A` 300-mal, gefolgt von ` B` → zwei Posts: 300 × `A`; `B`.
6. `🐦` 300-mal → ein Post mit 300 Graphemen (UTF-8: 1200 Bytes).

Die Beispiele sind aus dem gelesenen Code abgeleitet, nicht als ausgeführte Integrationstests zu verstehen.

## Offene Prüfungen
- Tatsächliche Laufzeitwerte und aktive Dekorationsoptionen in der aktuellen Threadline-Installation.
- End-to-End-Test mit einem echten Kapitel inklusive `%%` und allen Composer-Einstellungen.
- Die Dokumentation beschreibt die vorhandene Implementierung, keine Änderung des Programms.
