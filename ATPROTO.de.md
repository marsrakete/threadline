# AT-Protocol-Hinweise

**Deutsch** | [English](ATPROTO.md)

Diese Datei sammelt die AT-Protocol- und Bluesky-spezifischen Teile, die zuvor in `TECHNICAL.de.md` standen.

## Zweck

Threadline bleibt eine statische Browser-App, aber die eigentliche Protokollschicht liegt jetzt in einem eigenen Service-Worker-Hilfspfad:

- `js/atproto/atproto-worker.js`
  - Service-Worker-Einstieg, der die aufgeteilten AT-Protocol-Helferdateien laedt
- `js/atproto/atproto-client.js`
  - gemeinsamer AT-Protocol-Transport, XRPC-Fetch-Helfer, Blob-Zugriffe und URI-Helfer
- `js/atproto/atproto-session.js`
  - Login, Session-Refresh, DID/PDS-Aufloesung, Account-Avatar-Laden und Konnektivitaetspruefung
- `sw.js`
  - Workspace-Logik, Caching, Archivlaeufe und UI-nahe Service-Worker-Befehle

## Endpunkt-Modell

Der groesste Teil des AT-Protocol-Verkehrs in Threadline ist normales XRPC:

- Login und Refresh
  - `com.atproto.server.createSession`
  - `com.atproto.server.refreshSession`
  - `com.atproto.server.describeServer`
- Identity- und DID-Aufloesung
  - `com.atproto.identity.resolveHandle`
  - DID-Dokument-Lookups fuer `did:plc` und `did:web`
- Repo-Schreiben und Repo-Lesen
  - `com.atproto.repo.createRecord`
  - `com.atproto.repo.getRecord`
  - `com.atproto.repo.listRecords`
  - `com.atproto.repo.uploadBlob`
  - `com.atproto.sync.getBlob`
- Bluesky-App-Views
  - `app.bsky.actor.getProfile`
  - `app.bsky.actor.searchActorsTypeahead`
  - `app.bsky.feed.searchPosts`
  - `app.bsky.feed.getAuthorFeed`
  - `app.bsky.feed.getPosts`
  - `app.bsky.feed.getPostThread`
  - `app.bsky.notification.listNotifications`
  - `app.bsky.graph.getFollowers`
  - `app.bsky.graph.getFollows`
- Chat-Proxy-Calls
  - `chat.bsky.convo.listConvos`
  - `chat.bsky.convo.getMessages`

## Login, DID Und PDS-Aufloesung

Threadline geht bewusst nicht davon aus, dass jedes Konto auf `bsky.social` liegt.

1. Der gewaehlte Service wird auf eine sichere HTTPS-Basis normalisiert.
2. `createSession` liefert DID, Handle und JWTs.
3. Das DID-Dokument wird geladen.
4. Daraus wird der Personal Data Server extrahiert.
5. Spaetere authentifizierte Requests bevorzugen diese echte PDS-Basis statt eines hart codierten Standardhosts.

Das ist besonders wichtig fuer:

- eigene PDS-Server
- `eurosky.social`
- Mu.social als Web-Frontend
- Archiv- und Blob-Calls, die den Ursprungshost treffen muessen

## Einfache Ablaufgrafik

```mermaid
flowchart TD
    A["Login-Eingabe<br/>identifier, password, optional service"] --> B["createSession<br/>com.atproto.server.createSession"]
    B --> C["Session-Daten<br/>did, handle, accessJwt, refreshJwt"]
    C --> D["DID-Dokument laden"]
    D --> E["PDS-Basis aufgeloest"]
    E --> F["Erster Lese-Call<br/>app.bsky.feed.getPosts?uris=..."]
    E --> G["Erster Schreib-Call<br/>com.atproto.repo.createRecord"]
    F --> H["Post-View-Ausgabe<br/>Autor, Text, Counts, Embeds"]
    G --> I["Record-Ausgabe<br/>uri, cid"]
```

## Beispielhafter Durchlauf

| Schritt | Call oder gespeicherter Zustand | Wichtige Eingabe | Typische Ausgabe |
| --- | --- | --- | --- |
| 1 | Login-Formular | `identifier`, `password`, optionale Service-URL | nur rohe Nutzereingabe |
| 2 | `com.atproto.server.createSession` | dieselben Zugangsdaten | DID, Handle, `accessJwt`, `refreshJwt` |
| 3 | Lokaler Session-Zustand | Session plus gewaehlter Service | Threadline speichert DID, Handle, Service, PDS, Web-App, Avatar und Session-Tokens lokal |
| 4 | DID-Dokument-Lookup | DID aus der Session | Endpunkt des Personal Data Server |
| 5 | Erstes Lese-Beispiel: `app.bsky.feed.getPosts` | eine oder mehrere Post-URIs in `uris[]` | Post-Views mit Autor, Record-Inhalt, Embeds und Counts |
| 6 | Erstes Schreib-Beispiel: `com.atproto.repo.createRecord` | `repo`, `collection`, `record` | angelegter Record-Deskriptor mit neuer URI und CID |

## Session-Speicherung Und Dauer

| Thema | Einfache Erklaerung |
| --- | --- |
| Was Threadline speichert | DID, Handle, gewaehlter Service, aufgeloeste PDS, oeffentliche Web-App, Avatar-URL, `accessJwt`, `refreshJwt` und weitere lokale Kontometadaten |
| Wo es gespeichert wird | Im Browser ueber die lokale persistente Speicherung des Service Workers |
| Wie lange das gilt | Es gibt hier keine einzelne feste Dauer, auf die sich Threadline verlassen kann. Das `accessJwt` ist kurzlebig und wird bei Bedarf erneuert. |
| Wofuer `refreshJwt` da ist | Damit kann Threadline ein frisches `accessJwt` holen, ohne jedes Mal einen manuellen Login zu verlangen |
| Wann ein neuer Login noetig wird | Wenn das Refresh fehlschlaegt, kein App-Passwort gespeichert ist oder die entfernte Session nicht mehr akzeptiert wird |

## Zentrale Begriffe

| Begriff | Einfache Bedeutung | Wofuer Threadline das nutzt |
| --- | --- | --- |
| `JWT` | Ein signiertes Login-Token. Ein solches Token beweist, dass der Nutzer gerade angemeldet ist. | Threadline sendet `accessJwt` bei authentifizierten Requests und nutzt `refreshJwt`, um abgelaufene Sessions zu erneuern. |
| `DID` | Eine stabile dezentrale Kennung fuer ein Konto oder einen Dienst. Anders als ein Handle soll sie auch bei Namensaenderungen stabil bleiben. | Threadline nutzt DIDs fuer Konten, PDS-Aufloesung sowie zum sicheren Adressieren von Records und Blobs. |
| `CID` | Eine Content-ID. Sie steht fuer genau eine bestimmte Inhaltsversion, zum Beispiel eines Blobs oder Record-Inhalts. | Threadline nutzt CIDs vor allem bei Blob-Downloads und bei Record-Metadaten aus Repo-Endpunkten. |
| `Record` | Ein einzelnes gespeichertes Datenobjekt im AT-Protocol-Repo. Ein Post, Follow, Like, Threadgate oder Postgate ist jeweils ein Record. | Threadline legt Records an, liest sie aus und listet sie beim Posten, Archivieren und bei Beziehungspruefungen. |
| `Repo` | Das persoenliche AT-Protocol-Datenrepo eines Kontos. Das ist kein Git-Repository. | Threadline liest und schreibt darin Posts, Gates und andere kontobezogene Daten. |
| `Avatar` | Die Profilbild-URL eines Kontos. Technisch ist das Profildateninhalt, der oft auf ein blobbasiertes Medium zeigt. | Threadline laedt Avatare fuer Karten, cached sie lokal und nutzt sie teils auch fuer Archiv- und Exportausgaben. |

## Was In Einem Record Steckt

Ein Record ist der eigentliche gespeicherte Inhalt. Je nach Collection kann er enthalten:

- Identitaetsfelder
  - zum Beispiel Autor-DID oder verlinkte Kontoreferenzen
- Zeitstempel
  - zum Beispiel `createdAt`
- typisierte Nutzdaten
  - Post-Text, Reply-Referenzen, Embeds, Sprach-Tags, Hashtags oder Moderationsregeln
- Medien-Referenzen
  - Blob-Referenzen fuer hochgeladene Bilder
- Protokoll-Typisierung
  - meistens ein `$type` wie `app.bsky.feed.post`

Wichtig ist die Unterscheidung zwischen:

- Record-Inhalt
  - der eigentliche gespeicherte Nutzinhalt
- Record-Huelle
  - Metadaten darum herum wie URI und CID aus Repo-Endpunkten

## Repo- Und Blob-Verhalten

Threadline schreibt echte Records in das Account-Repo:

- Posts als `app.bsky.feed.post`
- optionale Antwortregeln als `app.bsky.feed.threadgate`
- optionale Quote-Regeln als `app.bsky.feed.postgate`

Blob-Behandlung ist in zwei Faelle aufgeteilt:

- Upload fuer das aktuelle Konto
  - `com.atproto.repo.uploadBlob`
- oeffentlicher oder hostuebergreifender Download
  - `com.atproto.sync.getBlob`
  - bei Bedarf erst nach DID-zu-PDS-Aufloesung

## Zuordnung Nach Workspaces

Die Workspaces greifen unterschiedlich auf dieselbe AT-Protocol-Schicht zu:

- Composer
  - schreiblastig, nutzt Handle-Aufloesung, Mention-Typeahead, Blob-Upload, `createRecord` und gezielte Post-/Thread-Lookups
- Suche
  - kombiniert `searchPosts` fuer globale Suche und `getAuthorFeed` fuer lokale Durchlaeufe ueber Account-Posts oder Reposts
- Archiv
  - seitenlastig, nutzt `listRecords`, `getPostThread`, `getPosts` und Blob-Downloads
- Analyse
  - leselastig, nutzt vor allem Profile, Author-Feed und Graph-Endpunkte
- Netzwerk
  - kombiniert Graph-Endpunkte, Profilaufrufe und einzelne Record-Lookups
- DM-Archiv
  - nutzt `chat.bsky.convo.*` ueber den Chat-Proxy-Header

## Pages Und Cursor

Threadline verwendet das Wort "Page" in mehreren Bedeutungen:

- API-Page
  - eine cursorbasierte Antwortseite aus AT Protocol oder Bluesky
- UI-Page
  - ein sichtbarer Nachladezustand wie "mehr laden"
- Dokumentseite
  - eine spaetere HTML- oder PDF-Exportseite

Faustregel:

- wenn ein Endpunkt einen `cursor` liefert, ist eine API-Page gemeint
- wenn die UI eine weitere Welle oder Fortsetzung zeigt, kann das mehrere API-Pages zusammenfassen
- wenn ein Export gerendert wird, geht es um Dokumentseiten

## Schnittstellen-Synopsen

Dieser Abschnitt buendelt drei Dinge:

- zwei sehr kleine Beispielablaeufe
- die Rueckgabeformen in einfacher Sprache
- die Endpunkt-Synopsen pro Call

### Zwei Typische Mini-Ablaufe

### Einen bekannten Post lesen

| Schritt | Was passiert | Eingabe | Ausgabe |
| --- | --- | --- | --- |
| 1 | Nutzer ist bereits eingeloggt | gespeicherte Session | gueltiger Bearer-Token |
| 2 | Threadline ruft `app.bsky.feed.getPosts` auf | `uris[]` | Liste aufgeloester Post-Views |
| 3 | Die UI rendert das Ergebnis | Post-View-Felder | Autorname, Avatar, Text, Embeds, Counts |

### Einen neuen Post veroeffentlichen

| Schritt | Was passiert | Eingabe | Ausgabe |
| --- | --- | --- | --- |
| 1 | Optionaler Medien-Upload | Binaerdatei, Content-Type | Blob-Referenz |
| 2 | Threadline baut einen Post-Record | Text, Reply-Info, Facets, Embeds, Sprachen | `app.bsky.feed.post` als Record-Inhalt |
| 3 | Threadline ruft `com.atproto.repo.createRecord` auf | `repo`, `collection`, `record` | neue Post-URI und CID |
| 4 | Die UI speichert das Ergebnis in der Historie | angelegter Record-Deskriptor | klickbarer Post-Link und lokaler Historieneintrag |

### Rueckgabeformen In Einfacher Sprache

| Begriff | Was das praktisch bedeutet | Typischer Inhalt |
| --- | --- | --- |
| Record-Seite | Eine cursorbasierte Seite gespeicherter Repo-Records | `records[]`, optional `cursor`, pro Eintrag meist URI, CID und gespeicherter Wert |
| Profil-View | Ein anzeigefertiger Kontostand | DID, Handle, Anzeigename, Avatar-URL, Counts, Viewer-Beziehungsflags |
| Follower-Seite | Eine Seite mit Konten, die einem Zielkonto folgen | `followers[]`, optional `cursor`, actor-aehnliche Profileintraege |
| Following-Seite | Eine Seite mit Konten, denen ein Zielkonto folgt | `follows[]`, optional `cursor`, actor-aehnliche Profileintraege |
| Author-Feed-Seite | Eine Seite mit Post-Views aus dem Feed eines Kontos | `feed[]`, optional `cursor`, pro Eintrag meist ein Post plus Kontext |
| Aufgeloeste Post-Views | Anzeigeobjekte fuer bereits bekannte Post-URIs | Post-URI, CID, Autor, Record-Inhalt, Counts, Embeds, Viewer-Metadaten |
| Thread-Baum | Eine verschachtelte Gespraechsstruktur rund um einen Post | Startpost, Parent-Kette, Replies, Autoren- und Embed-Views |
| Notification-Seite | Eine Seite mit Konto-Benachrichtigungen | `notifications[]`, optional `cursor`, Grund, Autor, verlinkter Post oder Record |
| Konversations-Seite | Eine Seite mit DM-Konversations-Uebersichten | `convos[]`, optional `cursor`, Partnerliste, letzte Nachricht, Zeitstempel |
| Nachrichten-Seite | Eine Seite mit Nachrichten aus genau einer DM-Konversation | `messages[]`, optional `cursor`, Absender, Text, Anhaenge, Zeitstempel |

### `com.atproto.server.createSession`

| Feld | Beschreibung |
| --- | --- |
| Parameter | `identifier`, `password`, optionale Service-Basis |
| Rueckgabe | Session-Objekt mit DID, Handle, `accessJwt`, `refreshJwt` |
| Warum wichtig | Startpunkt fuer authentifiziertes Posten, Archiv, Analyse und DM-Zugriff |

### `com.atproto.server.refreshSession`

| Feld | Beschreibung |
| --- | --- |
| Parameter | gueltiges `refreshJwt` |
| Rueckgabe | erneuerte Session, meist mit neuem Access-Token |
| Warum wichtig | Haelt lange Prozesse am Leben, ohne den Nutzer neu einloggen zu lassen |

### `com.atproto.identity.resolveHandle`

| Feld | Beschreibung |
| --- | --- |
| Parameter | Handle wie `name.bsky.social` |
| Rueckgabe | aufgeloeste DID |
| Warum wichtig | Macht aus sichtbaren Namen stabile Protokollkennungen |

### `com.atproto.repo.listRecords`

| Feld | Beschreibung |
| --- | --- |
| Parameter | `repo`, `collection`, optional `limit`, optional `cursor` |
| Rueckgabe | Record-Seite plus optionaler naechster Cursor |
| Was steckt drin | Meist `records[]`; pro Eintrag oft URI, CID und gespeicherter Wert |
| Warum wichtig | Rueckgrat fuer Archivexporte und recordbasierte Durchlaeufe |

### `com.atproto.repo.getRecord`

| Feld | Beschreibung |
| --- | --- |
| Parameter | `repo`, `collection`, `rkey` |
| Rueckgabe | einzelner Record mit URI, CID und gespeichertem Wert |
| Was steckt drin | Der eigentliche Record-Inhalt, zum Beispiel ein Follow- oder Post-Record |
| Warum wichtig | Threadline nutzt das fuer gezielte Nachschlaege wie Beziehungsdaten oder Post-Metadaten |

### `com.atproto.repo.createRecord`

| Feld | Beschreibung |
| --- | --- |
| Parameter | `repo`, `collection`, `record` |
| Rueckgabe | angelegter Record-Deskriptor |
| Was steckt drin | Meist die neue URI und CID des angelegten Records |
| Warum wichtig | Damit entstehen Posts, Threadgates und Postgates |

### `com.atproto.repo.uploadBlob`

| Feld | Beschreibung |
| --- | --- |
| Parameter | Binaerdaten, Content-Type |
| Rueckgabe | Blob-Referenz |
| Was steckt drin | Ein Blob-Deskriptor, der spaeter in einen Post eingebettet werden kann |
| Warum wichtig | So werden Bilder zu anhaengbaren Medien |

### `com.atproto.sync.getBlob`

| Feld | Beschreibung |
| --- | --- |
| Parameter | DID, CID |
| Rueckgabe | rohe Blob-Bytes |
| Was steckt drin | Die echten Dateibytes plus HTTP-Content-Type |
| Warum wichtig | Wird fuer Downloads, Archivexporte, gecachte Avatare und Bild-Hydration genutzt |

### `app.bsky.actor.getProfile`

| Feld | Beschreibung |
| --- | --- |
| Parameter | Actor-DID oder Handle |
| Rueckgabe | Profil-View |
| Was steckt drin | DID, Handle, Anzeigename, Avatar-URL, Beschreibung, Counts, Viewer-Beziehungsinfos |
| Warum wichtig | Liefert Anzeigedaten fuer Karten, Avatare, Archivkontext und Analyse |

### `app.bsky.actor.searchActorsTypeahead`

| Feld | Beschreibung |
| --- | --- |
| Parameter | Suchtext `q`, optional `limit` |
| Rueckgabe | Kurze, sortierte Actor-Liste |
| Was steckt drin | Einfache Profilansichten mit DID, Handle, Anzeigename, Avatar und Viewer-Beziehungsinfos |
| Warum wichtig | Threadline nutzt das fuer Account-Autocomplete im Mention-Reparatur-Popup und spaeter fuer wiederverwendbare Account-Picker |

### `app.bsky.graph.getFollowers`

| Feld | Beschreibung |
| --- | --- |
| Parameter | Actor, optional `limit`, optional `cursor` |
| Rueckgabe | Follower-Seite |
| Was steckt drin | Eine Seite actor-aehnlicher Profileintraege, die Follower darstellen |
| Warum wichtig | Wird von Netzwerk- und Analyse-Workspace genutzt |

### `app.bsky.graph.getFollows`

| Feld | Beschreibung |
| --- | --- |
| Parameter | Actor, optional `limit`, optional `cursor` |
| Rueckgabe | Following-Seite |
| Was steckt drin | Eine Seite actor-aehnlicher Profileintraege, die gefolgte Konten darstellen |
| Warum wichtig | Wird von Netzwerk- und Analyse-Workspace genutzt |

### `app.bsky.feed.searchPosts`

| Feld | Beschreibung |
| --- | --- |
| Parameter | Suchtext plus optional `author`, `tag`, `lang`, `domain`, `url`, `mentions`, `sort`, `since`, `until`, optional `limit`, optional `cursor` |
| Rueckgabe | Suchergebnis-Seite |
| Was steckt drin | `posts[]` als bereits aufgeloeste Post-Views plus optionaler naechster Cursor |
| Warum wichtig | Rueckgrat der globalen Live-Suche im Suche-Workspace |

### `app.bsky.feed.getAuthorFeed`

| Feld | Beschreibung |
| --- | --- |
| Parameter | Actor, optional `limit`, optional `cursor` |
| Rueckgabe | Author-Feed-Seite |
| Was steckt drin | Feed-Eintraege mit Post-View, Autorendaten, Counts, Embeds und Cursor |
| Warum wichtig | Zentrale Quelle fuer Analyse, Archivscans, letzte Posts und Threadlines lokale Suchmodi fuer Account-Posts und Reposts |

### `app.bsky.feed.getPosts`

| Feld | Beschreibung |
| --- | --- |
| Parameter | URI-Liste |
| Rueckgabe | aufgeloeste Post-Views |
| Was steckt drin | Anzeigeobjekte fuer genaue URIs, inklusive Autor, Record, Embeds und Counts |
| Warum wichtig | Praktisch, wenn Threadline bereits genau weiss, welche Posts gemeint sind |

### `app.bsky.feed.getPostThread`

| Feld | Beschreibung |
| --- | --- |
| Parameter | Startpost-URI, optionale Tiefenoptionen |
| Rueckgabe | Thread-Baum |
| Was steckt drin | Ein Post als Einstieg plus Eltern und Replies als verschachtelte Gespraechsstruktur |
| Warum wichtig | Wird fuer Thread-Fortsetzung, Reply-Pruefung, Archiv-Erweiterung und Kontextansicht genutzt |

### `app.bsky.notification.listNotifications`

| Feld | Beschreibung |
| --- | --- |
| Parameter | optional `limit`, optional `cursor` |
| Rueckgabe | Notification-Seite |
| Was steckt drin | Benachrichtigungen mit Grund, Quell-Actor, Zeitstempel und oft verlinktem Post oder Record |
| Warum wichtig | Threadline nutzt das fuer netzwerk- und interaktionsnahe Ansichten wie Likes auf Posts |

### `chat.bsky.convo.listConvos`

| Feld | Beschreibung |
| --- | --- |
| Parameter | optional `limit`, optional `cursor` |
| Rueckgabe | Konversations-Seite |
| Was steckt drin | DM-Uebersichten mit Teilnehmern, Vorschau der letzten Nachricht und Aktualisierungszeit |
| Warum wichtig | Das ist die Einstiegsliste fuer den DM-Archiv-Workspace |

### `chat.bsky.convo.getMessages`

| Feld | Beschreibung |
| --- | --- |
| Parameter | `convoId`, optional `limit`, optional `cursor` |
| Rueckgabe | Nachrichten-Seite |
| Was steckt drin | DM-Nachrichten mit Absender, Text, Zeitstempeln und moeglichen Anhaengen |
| Warum wichtig | Damit exportiert Threadline nach der Konversationsliste die eigentlichen Gespraechsinhalte |

## Offizielle Limits

Fuer `app.bsky.feed.post` definiert das kanonische Lexicon derzeit beide Werte:

- `maxGraphemes: 300`
- `maxLength: 3000`

Im echten Posting-Verhalten ist fuer Nutzer vor allem das Graphem-Limit wichtig:

- Bluesky zaehlt sichtbare Graphem-Cluster, nicht einfach JavaScript-Stringlaenge
- komplexe Emojis koennen ein sichtbares Zeichen, aber viele Codepoints oder Bytes sein
- CJK-Text zaehlt sichtbares Zeichen fuer sichtbares Zeichen in dasselbe `300`-Limit

Ein separat dokumentiertes Gesamtzeichenlimit fuer den ganzen Thread gibt es in den offiziellen AT-Protocol- oder Bluesky-Dokumenten nicht. Ein Thread ist technisch eine Antwortkette einzelner `app.bsky.feed.post`-Records, verknuepft ueber:

- `reply.root`
- `reply.parent`

## Zugehoerige Protokoll-Quellen

- [AT Protocol Docs](https://atproto.com/docs)
- [AT Protocol Specification](https://atproto.com/specs/atp)
- [Lexicon Specification](https://atproto.com/specs/lexicon)
- [AT Protocol XRPC API Reference](https://docs.bsky.app/docs/api/at-protocol-xrpc-api)
- [ATProto-Lexicon fuer `app.bsky.feed.post`](https://raw.githubusercontent.com/bluesky-social/atproto/main/lexicons/app/bsky/feed/post.json)
# Bluesky-Postbearbeitung

## Stand für Threadline

Bluesky erlaubt eine einzelne Bearbeitung innerhalb von fünf Minuten nach Veröffentlichung. Die Bearbeitungshistorie ist öffentlich. Bild- und Videodateien können nicht ausgetauscht werden, Bild-ALT-Texte lassen sich bearbeiten. Maßgeblich für die aktuelle Freigabe und Grenzen ist die offizielle Ankündigung von Bluesky vom 17. Dezember 2026: https://bsky.app/profile/bsky.app/post/3n4uxvt5rns2s. Der Beta-Start vom 15. Dezember nannte zusätzlich die öffentliche Historie: https://bsky.app/profile/bsky.app/post/3n4pwhcnzok2b.

ThreadlineBskyEditDetector implementiert Erkennung über `editedAt`, CID-Abweichungen in Antwortbezügen und `app.bsky.feed.getPostVersions`. Threadline übernimmt den URI-/CID-Prüfvertrag im eigenen `js/worker/post-check-service.js`; die öffentlichen Fassungen werden über den App View geladen. Die Detector-Dateien liegen in einem anderen Projekt und wurden nicht verändert.

## Phase A – technische Prüfung

- Ein Post behält bei einer Bearbeitung seine AT-URI. Die CID bezeichnet den jeweiligen Record-Inhalt und ändert sich mit der Fassung.
- Threadline veröffentlicht jeden Thread-Abschnitt per `com.atproto.repo.createRecord` und verkettet Folgeposts über Root- und Parent-Referenzen mit URI und CID. Siehe `js/worker/publish-service.js`.
- Daraus folgt, dass nachgelagerte Antworten auf eine ältere CID verweisen können. Threadline sollte bei Anzeige und Import die Referenz-CID als historischen Bezug erhalten und Abweichungen zur aktuellen CID sichtbar machen. Das Ersetzen der gespeicherten Parent-CID würde die tatsächlich veröffentlichte Referenz verschleiern.
- Die native Historie ist eine eigene Bluesky-Datenquelle. Threadlines bestehende `editInfo`-Normalisierung erkennt ausschließlich Mu-Felder `originalText` und `updatedAt` in `js/worker/explorer-models.js`. Sie ist kein Ersatz für die native Versions-API.
- Die Versionshistorie darf nicht aus bloßen Zeitstempeln rekonstruiert werden. Fassungen müssen anhand derselben URI und ihrer CIDs zugeordnet werden. Wenn der Versions-Endpunkt fehlt oder inkonsistente Daten liefert, bleibt die Historie unbekannt.
- Die neue Bluesky-Funktion erlaubt eine Bearbeitung binnen fünf Minuten. Weil ein Thread aus mehreren separaten Records besteht, hat jeder Abschnitt sein eigenes Zeitfenster und sein eigenes einmaliges Bearbeitungsrecht.

## Phase B – Auswirkungen und Integrationsgrenzen

### Archivdaten

Archive speichern aktuell pro URI eine aktuelle CID und einen einzelnen Record. `mergeArchivePostEntity` ersetzt CID und Record bei Eingang neuer Daten, während viele optionale Felder nur bei nichtleeren Werten ersetzt werden. Das kann bei bearbeiteten Posts veraltete Facets, Links oder Edit-Metadaten stehen lassen. Vor nativer Edit-Unterstützung muss das Zusammenführen eine vollständige aktuelle Record-Fassung übernehmen, auch wenn Arrays oder Werte geleert wurden.

Ein Archiv, das über mehrere Zeitpunkte aktualisiert wird, sollte die beobachteten Fassungen zusätzlich unter derselben URI mit CID und Record aufbewahren. Ein erstmaliger Import nach einer Bearbeitung kann die ursprüngliche Fassung nicht zuverlässig zurückgewinnen, sofern die öffentliche Versions-API sie nicht liefert. Exportformate sollten aktuelle Fassung und verfügbare Historie klar unterscheiden.

### Thread- und Interaktionsbezüge

Antwort-Root und Parent speichern URI und CID. Die URI bleibt stabil, aber eine schon veröffentlichte Antwort kann weiterhin die vorherige CID nennen. Das ist ein beobachtbarer Versionsunterschied und muss als solcher erhalten bleiben. Die genaue Wirkung auf Bluesky-Threadansicht, Moderation und andere Clients ist mit dem vorhandenen lokalen Code allein nicht abschließend belegt.

Likes und Reposts referenzieren ebenfalls URI und CID. Vor Änderungen an deren Auswertung ist zu klären, wie App View und Versions-Endpunkt diese Referenzen nach einem Edit darstellen. Threadline sollte nicht stillschweigend einen alten Bezug als aktuellen umdeuten.

### Veröffentlichung und OAuth

Der Composer veröffentlicht Thread-Abschnitte sequenziell über `com.atproto.repo.createRecord`. Die neue Edit-Aktion aktualisiert nach ausdrücklichem Klick genau einen bereits veröffentlichten Post über `com.atproto.repo.putRecord` mit `swapRecord`. Die OAuth-Metadaten erlauben `create`, `update` und `delete` für `app.bsky.feed.post`; Gate-Collections behalten `create` und `delete`. Bereits erteilte OAuth-Freigaben werden durch eine Metadatenänderung nicht erweitert und müssen für Update-Zugriff erneuert werden.

### Nachträgliches Bearbeiten veröffentlichter Thread-Abschnitte

Nach erfolgreicher Veröffentlichung hält Threadline die einzelnen Abschnitte mit ihrer URI, CID und Veröffentlichungszeit verfügbar. Jeder Abschnitt hat sein eigenes Fünf-Minuten-Fenster und genau einen Edit. Der Text samt Links, Hashtags und Erwähnungen sowie die ALT-Texte vorhandener Bilder lassen sich korrigieren. Threadline aktualisiert dafür ausschließlich den gewählten Post; veröffentlichte Abschnittsgrenzen bleiben fest und der Thread wird nicht automatisch neu aufgeteilt oder erneut veröffentlicht.

Die Umsetzung ist als eigener Composer-Ausbau in vier TODO-Phasen dokumentiert: Veröffentlichungszuordnung und UX, gezieltes Aktualisieren eines Abschnitts, Zeit-/Einmal-Edit-Gates sowie OAuth und Abnahme.

Phasen A bis C sind implementiert: ein vollständig erfolgreicher Publish liefert pro Abschnitt URI, CID und Record-Zeit; die Composer-Historie bewahrt diese geordnete Zuordnung. Das Erfolgsfenster zeigt Text, Zeit, Direktlink und das verbleibende Edit-Fenster je Abschnitt. Der gewählte Post kann mit Text-/Link-Facet-/Hashtag-/Erwähnungs- und Bild-ALT-Korrekturen aktualisiert werden. Der Worker prüft Eigentümer, Zeitfenster und erwartete CID und schreibt mit `swapRecord`; andere Abschnitte und die gespeicherten Reply-/Embed-Felder bleiben unangetastet. Ein erfolgreicher Edit speichert neue CID und Edit-Zeit und deaktiviert den Abschnitt.

Die Update-Berechtigung ist nur für `app.bsky.feed.post` ergänzt; bestehende OAuth-Freigaben werden dadurch nicht erweitert. Bei fehlender Update-Freigabe weist Threadline auf erneutes Verbinden hin. Phasen und OAuth-Flow sind noch nicht getestet oder live abgenommen.

### Bestehendes Mu-Werkzeug

`Post-Änderung prüfen` liest bisher `originalText` und `updatedAt` aus Mu-spezifischen Record-Feldern. UI-Hilfetexte beschreiben genau diese Quelle. Die native Bluesky-Historie sollte als eigener Prüfpfad eingebunden werden, damit bestehende Mu-Daten korrekt behandelt werden und Bluesky-Fassungen nicht fälschlich als Mu-Metadaten erscheinen.

## Ergebnis und Empfehlung

Phase A/B ist abgeschlossen. In Phase C ist die öffentliche Versionshistorie als schreibgeschützter Prüfpfad integriert. Thread Explorer übernimmt `editedAt`, bietet auf bearbeiteten Posts „Versionen anzeigen“ und hält Mu-Metadaten getrennt. Bei Antworten weist die Live-Ansicht außerdem auf eine Parent- oder Root-CID hin, die von der aktuellen CID eines bearbeiteten Posts abweicht. Die gespeicherte URI/CID wird dabei nicht verändert.

Der Codepfad für Likes, Reposts und Quotes ist geprüft; der Vergleich der App-View-Antworten mit alter und aktueller CID bleibt für die spätere Live-Abnahme offen. Bis dahin gibt es dafür keine neue Schlussfolgerung in der Oberfläche. Archivmodell und Archivexport bleiben in der TODO geparkt. Die Abnahme des neuen Composer-Edits und der OAuth-Neuverbindung ist noch offen.

### Likes, Reposts und Quotes: aktueller Live-Pfad

Die Reaktions-Popups laden Likes, Reposts und Quotes nur auf ausdrücklichen Klick und übergeben dabei URI und CID der angezeigten aktuellen Post-Fassung an App View. Die Antworten werden für die Oberfläche auf Accounts reduziert; Quote-Ergebnisse erscheinen als Autoren. Threadline beobachtet Interaktionen nicht im Hintergrund und zeigt über diese Knöpfe keine Interaktionen zu älteren Fassungen. Die Versionsansicht lädt beim Klick auf „Versionen anzeigen“ den verfügbaren Verlauf und zeigt den bestehenden Textvergleich zwischen ursprünglicher und aktueller Fassung mit markierten Textänderungen.

Ein mögliches späteres Analysewerkzeug könnte Fassungen und Interaktionen gezielt vergleichen. Das ist kein Teil der aktuellen Live-Ansicht und würde nur auf ausdrücklichen Aufruf arbeiten. Das einmalige Edit innerhalb von fünf Minuten begrenzt den Umfang, ersetzt aber keine konkrete Planung der Analyse.
