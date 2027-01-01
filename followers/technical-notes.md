# Follower Explorer: technische Vorprüfung

## Öffentliche API-Abfragen

Die Vorprüfung wurde am 1. Januar 2027 im Browser gegen reale öffentliche Daten ausgeführt. Als Testprofil diente `traumfaengerin.bsky.social` (1.275 Follower zum Abrufzeitpunkt).

- `app.bsky.actor.getProfile`: ohne Anmeldung erfolgreich; Profil, Zähler und Account-Erstellungsdatum kamen zurück.
- `app.bsky.actor.searchActorsTypeahead`: Die Handle-Eingabe nutzt öffentliche Typeahead-Vorschläge ohne Anmeldung, mit Debounce und Auswahl per Tastatur oder Klick.
- `app.bsky.graph.getFollowers`: ohne Anmeldung erfolgreich; eine Seite enthielt 100 Profile und einen Cursor. Das Testprofil meldete 1.275 Follower, daher sind mindestens 13 Seiten nötig. Die Zahl ist eine Momentaufnahme, keine Garantie für dieselbe Vollständigkeit zu einem späteren Zeitpunkt.
- `app.bsky.actor.getProfiles`: wird nach dem Laden der Follower in Gruppen von höchstens 25 DIDs abgefragt, damit detaillierte Profilwerte wie Follower-, Following- und Post-Zahlen für Filter und Details zur Verfügung stehen. Fehlerhafte Gruppen lassen andere Ergebnisse nutzbar; nicht geladene Werte bleiben unbekannt.
- `app.bsky.graph.getRelationships`: ohne Anmeldung erfolgreich. Die Antwort für einen Test-Follower enthielt sowohl `following` als auch `followedBy` und damit beide öffentlichen Follow-Record-URIs. Die Anwendung fragt in Gruppen zu 30 DIDs und mit höchstens drei gleichzeitigen Anfragen ab.
- DID- und PDS-Auflösung: Die PLC-DID des Test-Followers löste auf ein DID-Dokument mit `AtprotoPersonalDataServer` auf.
- `com.atproto.repo.getRecord`: Der PDS lieferte für einen Follow-Record ohne Anmeldung den Record mit `createdAt`. Das wird erst beim Öffnen einer Detailzeile angefragt, damit große Listen nicht tausende Einzelabfragen starten.

Die Browseroberfläche konnte die Antwortkörper der Endpunkte lesen. Ein systematischer CORS-Test über alle möglichen PDS-Anbieter ist damit nicht bewiesen: fremde PDS können Browserzugriffe einschränken. Solche Einzelfehler bleiben unbekannt und verhindern weder die übrige Tabelle noch den Export. Die öffentliche Bluesky AppView ist der bevorzugte, gecachte Einstiegspunkt für öffentliche Bluesky-Abfragen.

## Zeitstempel und Effizienz

Follower-Einträge aus `getFollowers` enthalten keine Follow-Record-URI. Die öffentliche Beziehungsabfrage liefert diese URIs. Für die sofortige Sortierung und Statistik wird der Zeitanteil eines gültigen 13-stelligen TID-Record-Keys decodiert. Diese Uhrzeit ist als **abgeleitet** gekennzeichnet. Bei geöffneten Details wird `createdAt` vom PDS-Record gelesen; ein erfolgreich gelesener Record ersetzt die Schätzung und wird als **bestätigt** markiert.

Die Tabelle lädt öffentliche Profilwerte zusammen mit jeder Follower-Seite. PDS und letzte öffentliche Posts werden nur für geöffnete Details oder bei Verwendung des entsprechenden Filters ermittelt. Es gibt keinen Datenbankdienst und keine Anmeldung. Der Cache liegt im lokalen Browser-Speicher, ist zwölf Stunden gültig und kann jederzeit gelöscht werden. Aktualisieren umgeht den Cache.

## Rate-Limits, Abbruch und Teilresultate

Seiten und Relationship-Batches werden dedupliziert. HTTP 429 und 503 beachten `Retry-After`, mit maximal drei Wiederholungen. Follower-Pagination läuft nacheinander; Relationship-Abfragen sind auf drei gleichzeitige Batches begrenzt. Nach jeder Follower-Seite wird die Tabelle aktualisiert. Bei Abbruch oder API-Fehler bleibt der geladene Teilstand nutzbar und exportierbar. Der Follower-Zähler kann sich während des Abrufs ändern; vollständige Pagination bedeutet, dass die API keinen weiteren Cursor ausgegeben hat.

## Diagramme und Einschränkungen

Follow-Zugänge pro Monat, Dauer, Beziehungstyp und Account-Alter beschreiben die aktuell geladenen Accounts. Die kumulierte Kurve gruppiert die heutigen Follower nach Follow-Datum. Sie ist ausdrücklich **keine historische Follower-Zahl**, denn inzwischen beendete Beziehungen sind in der aktuellen Follower-Liste nicht enthalten.

Aktivität bedeutet den neuesten über `getAuthorFeed` sichtbaren eigenen Post. Nicht öffentliche, gelöschte oder im AppView nicht indexierte Posts können fehlen. Fehlende Werte werden als unbekannt ausgegeben; sie werden nicht durch Null oder Schätzwerte ersetzt.
