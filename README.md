# regelpruefer

Prüft gebaute Ausgabe (HTML, Mail-HTML, CSS, Markdown, Text) gegen eine
Regeldatei. Das Werkzeug bringt keine eigenen Regeln mit und hat keine
Abhängigkeiten. Voraussetzung: Node 20 oder neuer.

## Aufruf

```
regelpruefer --regeln <datei.json> [--format text|json] [--nur-warnen] <pfad|glob>...
```

Ohne Installation: `node cli.mjs --regeln regeln.json ausgabe/`.

| Option | Bedeutung |
|---|---|
| `--regeln <datei>` | Regeldatei (Pflicht) |
| `--format text` | eine Zeile je Fund (Standard) |
| `--format json` | Liste der Funde als JSON auf stdout |
| `--nur-warnen` | Exit-Code immer 0 |

Pfade sind Dateien, Verzeichnisse (rekursiv; geprüft werden `html`, `htm`,
`css`, `md`, `markdown`, `txt`) oder Globs mit `*`, `**` und `?`. `node_modules`
und `.git` werden übersprungen.

Exit-Codes:

| Code | Bedeutung |
|---|---|
| 0 | kein Fund mit Schweregrad `fehler` (oder `--nur-warnen`) |
| 1 | mindestens ein Fund mit Schweregrad `fehler` (nie mit `--nur-warnen`) |
| 2 | falscher Aufruf oder Pfadfehler (siehe unten), auch mit `--nur-warnen` |

Pfadfehler sind ein nicht vorhandener Pfad, ein Glob ohne Treffer und ein
Verzeichnis ohne prüfbare Datei. Der Prüfer schreibt je Fall eine Zeile mit dem
Pfad auf stderr (`Fehler: ...`) und beendet den Lauf mit 2. Vorhandene Dateien
neben dem fehlenden Pfad werden trotzdem geprüft und ausgegeben. Fehlt die
Regeldatei oder ist sie kaputt, steht ein Hinweis auf stderr und der Exit-Code
ist 0 (es wurde nichts geprüft).

## Was geprüft wird

- **HTML:** sichtbarer Text ohne `<script>`, `<style>` und Kommentare, Entities
  dekodiert. Zeilennummern beziehen sich auf die Quelldatei. `style="..."`-Attribute
  und `<style>`-Blöcke gehen in die Stil-Prüfung.
- **CSS:** Deklarationen werden zu `eigenschaft:wert` normalisiert (klein, ohne
  Leerraum), auch bei minifiziertem CSS. Bei einzeiligem CSS nennt der Fund den
  Selektor statt der Zeile.
- **Markdown und Text:** zeilenweise als Text, kein Markdown-Parser.
- Eingetippte Großbuchstaben sind nur grob erkennbar; dafür sind Warnungen gedacht.

## Regelformat (JSON, Version 1)

```json
{
  "version": 1,
  "quelle": "datei",
  "stand_iso": "2000-01-01T00:00:00Z",
  "ausnahmen": {
    "ok_marker": "<!-- wording-ok -->",
    "guillemet_zitate": true,
    "zitat_direktive": true
  },
  "regeln": [
    {
      "id": "stil-versalien",
      "fakt": "schluessel.des.fakts",
      "bereich": "stil",
      "muster": "text-transform:uppercase",
      "gross_klein": false,
      "schweregrad": "warnung",
      "begriff": "Versalien",
      "hinweis": "Keine Versalien per CSS.",
      "ausnahmen": []
    }
  ]
}
```

Regelfelder:

- `id`: stabile Kennung, steht im Fund.
- `fakt`: Verweis auf den Ursprung der Regel; der Prüfer wertet ihn nicht aus.
- `bereich`: `text` (sichtbarer Text, zeilenweise) oder `stil` (CSS-Deklaration
  als `eigenschaft:wert`).
- `muster`: regulärer Ausdruck (JavaScript-Syntax, Unicode-Modus).
- `gross_klein`: `true` heißt, Groß-/Kleinschreibung zählt; sonst wird ohne Beachtung
  gesucht.
- `schweregrad`: `warnung` oder `fehler`.
- `begriff`, `hinweis`: Beschreibung für die Ausgabe.
- `ausnahmen`: Fundtexte, die für diese Regel nie gemeldet werden (genau
  übereinstimmend, Groß-/Kleinschreibung zählt).

Globaler Block `ausnahmen`:

- `ok_marker`: Zeilen, die diesen Text enthalten, werden nicht gemeldet. Der Marker
  wird in der Quelldatei gesucht, also auch, wenn er in HTML ein Kommentar ist.
- `guillemet_zitate`: Zeilen mit Text in »Guillemets« werden nicht geprüft.
- `zitat_direktive`: In Markdown und Text bleibt alles zwischen `:::zitat` und
  dem schließenden `:::` ungeprüft.

Ein ungültiges `muster` überspringt nur diese Regel, mit einer Zeile auf stderr.
Regeln mit unbekanntem `bereich` werden ebenfalls übersprungen.

## Regeln mit Zusammenhang (seit 0.2.0)

Neben `regeln` liest der Prüfer das optionale Feld `regeln_kontext`. Ein
Prüfer 0.1.x kennt es nicht und ignoriert es, `regeln` bleibt unverändert.
Fehlt das Feld, verhält sich 0.2.0 wie 0.1.x.

```json
{"id": "umwelt-klimafreundlich", "fakt": "marketing.umweltaussagen_empco",
 "art": "nur_im_zusammenhang", "bereich": "text",
 "muster": "klimafreundlich", "bedingung": "^(?=.*DGNB)(?=.*Gebäude)",
 "gross_klein": false, "schweregrad": "warnung", "begriff": "klimafreundlich",
 "hinweis": "Nur mit Siegel und Gebäudebezug.",
 "ersatz": "Das Gebäude entspricht den Anforderungen KfW-Effizienzhaus 40 (EH 40).",
 "ausnahmen": []}
```

- `art`: `nicht_im_satz_mit` (Fund und `bedingung` im selben Satz ergeben einen
  Treffer) oder `nur_im_zusammenhang` (Fund ohne `bedingung` im selben Satz
  ergibt einen Treffer). Andere Arten werden übersprungen.
- `muster` und `bedingung`: reguläre Ausdrücke wie bei `regeln`; beide sind Pflicht.
- `ersatz`: belegbare Aussage, die der Fund nennt (optional).
- Die Felder `abgeleitet` und `aktiv` wertet der Prüfer nicht aus.

Sätze: gesucht wird je Zeile. Ein Satz endet an `.`, `!` oder `?` mit
folgendem Leerzeichen. Kein Satzende ist ein Punkt vor einem Kleinbuchstaben,
nach einem einzelnen Buchstaben (z. B., d. h., u. a.), nach einer Ordnungszahl
bis zwei Stellen (am 3. Mai), nach bekannten Abkürzungen (ca., bzw., usw., Nr.,
Mio. und weitere, Liste in `pruefer.mjs`). Ein Satz über einen Zeilenumbruch
hinweg wird nicht zusammengefügt. `ausnahmen`, `ok_marker`, Guillemets und
Zitat-Direktive gelten wie bei `regeln`.

Funde dieser Regeln tragen zusätzlich `art`, `ersatz`, `bedingung_fund` (bei
`nicht_im_satz_mit` der Text der Bedingung, sonst `null`) und `meldung` (Begriff,
Hinweis, Ersatzaussage). Die Textausgabe zeigt die `meldung`. Die Satzlogik und
die Treffer sind in `test/kontext-faelle.json` beschrieben; dieselben Fälle
prüft das Arbeitsrepo in Python.

## Dialekt der Muster

Die Muster sollen in Python-`re` und in JavaScript dasselbe bedeuten. Verwende
deshalb nur die gemeinsame Teilmenge: Zeichenklassen, Gruppen, Alternativen,
Quantoren, Lookahead/Lookbehind. `\w`, `\W`, `\d`, `\D`, `\s`, `\S`, `\b` und
`\B` werden vor dem Kompilieren so umgeschrieben, dass sie wie in Python Unicode
kennen (Umlaute, ß zählen als Wortzeichen, `\d` sind alle Dezimalziffern,
`\s` der Unicode-Leerraum). Das gilt auch in Zeichenklassen; dort werden `\W`,
`\D` und `\S` als Alternation neben der übrigen Klasse umgeschrieben. Das Muster wird
mit dem Unicode-Flag kompiliert; dort ungültige Escapes (etwa `\"`) machen die
Regel ungültig. Inline-Flags wie `(?i)` gibt es nicht, Groß-/Kleinschreibung
steuert `gross_klein`.

## Ausgabe

Textformat: `datei:zeile: schweregrad id: "fund" - hinweis`. JSON: Liste von
Objekten mit `datei`, `zeile`, `selektor`, `id`, `fund`, `schweregrad`,
`hinweis` (`zeile` ist bei minifiziertem CSS `null`, `selektor` nur bei Stil-Funden gesetzt).

## Änderungen

- 0.2.0: Regeln mit Zusammenhang (`regeln_kontext`, Arten `nicht_im_satz_mit`
  und `nur_im_zusammenhang`), Funde mit `art`, `ersatz`, `bedingung_fund`,
  `meldung`. Exportiert werden zusätzlich `saetze`, `kontextFunde` und
  `kontextMeldung`; `ladeRegeln` liefert `regelnKontext`. Ohne das Feld
  unverändertes Verhalten.
- 0.1.1: Pfadfehler mit Exit 2, Unicode-Klassen, CSS-Escapes.
- 0.1.0: erste Fassung.

## Tests

```
node --test
```

## Veröffentlichen

Der Prüfer liegt im Arbeitsrepo unter `regelpruefer/` und wird nach
`dynooguy/adlx-regelpruefer` gespiegelt. Verbraucher beziehen ein per
`npm pack` erzeugtes Tarball als GitHub-Release-Asset (feste Bytes, stabiler
Integrity-Hash im `package-lock.json`), nicht das von GitHub erzeugte Archiv.
Ablauf für Version 0.2.0 aus dem Wurzelverzeichnis des Arbeitsrepos, nach dem Merge:

```
git subtree split --prefix=regelpruefer -b regelpruefer-split
git push git@github.com:dynooguy/adlx-regelpruefer.git regelpruefer-split:main
git tag v0.2.0 regelpruefer-split
git push git@github.com:dynooguy/adlx-regelpruefer.git v0.2.0
cd regelpruefer && npm pack          # erzeugt regelpruefer-0.2.0.tgz
gh release create v0.2.0 regelpruefer-0.2.0.tgz --repo dynooguy/adlx-regelpruefer --title v0.2.0
git branch -D regelpruefer-split && rm regelpruefer-0.2.0.tgz
```

Bezugs-URL in der `package.json` des Verbrauchers:

```
"regelpruefer": "https://github.com/dynooguy/adlx-regelpruefer/releases/download/v0.2.0/regelpruefer-0.2.0.tgz"
```

## Als Bibliothek

`import { ladeRegeln, pruefeInhalt } from "regelpruefer"` liefert dieselbe
Prüfung ohne Prozessaufruf: `pruefeInhalt(dateiname, inhalt, ladeRegeln(pfad))`
gibt die Liste der Funde zurück.
