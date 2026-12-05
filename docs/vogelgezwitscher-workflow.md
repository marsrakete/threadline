# Vogelgezwitscher → Threadline: Redaktionsworkflow

## Ziel
- Kapitel der Kinderbuchreihe `Vogelgezwitscher` als **höchstens 9 Bluesky-Posts** mit **höchstens 300 sichtbaren Zeichen je Post**.
- Der Kapiteltext enthält Titel und Schluss-Emojis; beide müssen beim Zählen berücksichtigt werden.
- Die Postgrenzen sollen redaktionell sinnvoll sein, insbesondere keine ungewollten Satzabbrüche.

## Darstellung in ChatGPT
1. **Standard: Postvorschau** mit klar getrennten Paketen, Postnummer, tatsächlicher Graphem-Zahl und 300er-Grenze.
2. **Threadline-Export**: vollständiger Text am Stück, ohne dekorative Trennstriche und Postnummern, mit Kopierfunktion.
3. Der Export enthält `%%` **nur dort, wo die redaktionell gewollte Grenze nicht zuverlässig durch den automatischen Split entsteht**.
4. Eine Kopierfassung darf die Erzählung inhaltlich nicht verändern.
5. Die Simulation sollte auch optionale Threadline-Zusätze (Hashtags, Nummerierung, Fortsetzungszeichen) berücksichtigen, falls aktiviert.

## Technische Grundlage
Siehe [text-splitting.md](text-splitting.md). Der echte Algorithmus teilt greedy nach Wortgrenzen, nicht bevorzugt nach Sätzen. Für präzise Grenzen sind `%%`-Marker daher hilfreich.

## Beispiel
```text
Kapitel 62 – Wo sind meine Schuhe?

Der kleine Vogel entdeckte einen Stiefel.

%%

„Und wo sind meine Schuhe?“, fragte er.
```
Der Marker wird von Threadline entfernt und erzwingt einen neuen Post.

## Status
Dies ist eine Workflow-Spezifikation, keine implementierte Änderung an Threadline. Für eine exakte Vorschau müssen die realen Composer-Einstellungen und Unicode-Zählung übereinstimmen.
