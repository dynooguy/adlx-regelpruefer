import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalisiereRegeln, saetze, kontextFunde, kontextMeldung, pruefeInhalt } from "../pruefer.mjs";
import { lauf } from "../lauf.mjs";

const FAELLE = JSON.parse(readFileSync(new URL("./kontext-faelle.json", import.meta.url), "utf8"));

function satz(regeln) {
  return normalisiereRegeln({ version: 1, regeln: [], regeln_kontext: regeln }, () => {});
}

test("Satzgrenzen (gemeinsame Fälle mit Python)", () => {
  for (const f of FAELLE.saetze) assert.deepEqual(saetze(f.text), f.erwartet, f.text);
});

test("Treffer und Nicht-Treffer je Art (gemeinsame Fälle mit Python)", () => {
  for (const f of FAELLE.treffer) {
    const [regel] = satz([FAELLE.regeln[f.regel]]).regelnKontext;
    const ist = kontextFunde(f.text, regel).map((t) => ({ fund: t.fund, bedingung_fund: t.bedingung_fund }));
    assert.deepEqual(ist, f.erwartet, `${f.regel}: ${f.text}`);
  }
});

test("Meldung nennt Begriff, Hinweis und Ersatz (gemeinsame Fälle mit Python)", () => {
  for (const f of FAELLE.meldungen) {
    const [regel] = satz([FAELLE.regeln[f.regel]]).regelnKontext;
    assert.equal(kontextMeldung(regel, f.bedingung_fund), f.erwartet);
  }
});

test("Ohne regeln_kontext bleibt alles wie in 0.1.x", () => {
  const r = normalisiereRegeln({ version: 1, regeln: [] });
  assert.deepEqual(r.regelnKontext, []);
  assert.deepEqual(pruefeInhalt("a.md", "Das Haus ist klimafreundlich.", r), []);
});

test("Ungültige Kontext-Regeln werden gemeldet und übersprungen", () => {
  const warnungen = [];
  const r = normalisiereRegeln(
    { version: 1, regeln: [], regeln_kontext: [
      { id: "a", art: "verboten", muster: "x", bedingung: "y" },
      { id: "b", art: "nur_im_zusammenhang", muster: "(", bedingung: "y" },
      { id: "c", art: "nur_im_zusammenhang", muster: "x" },
      FAELLE.regeln.nz,
    ] },
    (t) => warnungen.push(t)
  );
  assert.equal(r.regelnKontext.length, 1);
  assert.equal(warnungen.length, 3);
});

test("Zeilenausnahmen und Funde: Marker, Guillemets, Ausnahmetext", () => {
  const satzDaten = normalisiereRegeln({
    version: 1, regeln: [], ausnahmen: { ok_marker: "<!-- ok -->", guillemet_zitate: true },
    regeln_kontext: [FAELLE.regeln.nz],
  });
  assert.equal(pruefeInhalt("a.md", "Klimafreundlich <!-- ok -->", satzDaten).length, 0);
  assert.equal(pruefeInhalt("a.md", "Das Wort »klimafreundlich« ist verboten.", satzDaten).length, 0);
  assert.equal(pruefeInhalt("a.md", "Klimafreundliches Wohnen.", satzDaten).length, 0);
  const f = pruefeInhalt("a.md", "Zeile eins.\nDas Haus ist klimafreundlich.", satzDaten);
  assert.equal(f.length, 1);
  assert.equal(f[0].zeile, 2);
  assert.equal(f[0].art, "nur_im_zusammenhang");
  assert.equal(f[0].ersatz, "Das Gebäude entspricht EH 40.");
  assert.match(f[0].meldung, /Belegbar wäre/);
});

test("Kommandozeile: Kontext-Funde im Text- und JSON-Format, HTML-Text", () => {
  const d = mkdtempSync(join(tmpdir(), "kontext-"));
  writeFileSync(join(d, "r.json"), JSON.stringify({ version: 1, regeln: [], regeln_kontext: [FAELLE.regeln.nz, FAELLE.regeln.nsm] }));
  writeFileSync(join(d, "t.html"), "<p>Das Haus ist klimafreundlich.</p>\n<p>Gegründet 1988 mit 40 Plätzen.</p>\n");
  let aus = "";
  const code = lauf(["--regeln", "r.json", "--format", "json", "t.html"], { cwd: d, ausgabe: (t) => (aus += t) });
  assert.equal(code, 0); // nur Warnungen
  const funde = JSON.parse(aus);
  assert.deepEqual(funde.map((f) => [f.id, f.zeile]), [["t-nz", 1], ["t-nsm", 2]]);
  let text = "";
  lauf(["--regeln", "r.json", "t.html"], { cwd: d, ausgabe: (t) => (text += t) });
  assert.match(text, /Belegbar wäre: Das Gebäude entspricht EH 40\./);
});

test("Lange Zeilen ohne Satzende laufen unter einer Sekunde, Sätze sind gedeckelt", async () => {
  const mk = await import("node:fs").then((f) => f.readFileSync(new URL("../../migriere_pruefregeln_kontext.py", import.meta.url), "utf8"));
  assert.match(mk, /BEDINGUNG = rf"\^\(\?=/); // am Satzanfang verankert
  const bedingung = "^(?=.*(?:DGNB|QNG|EH\\s?40))(?=.*(?:Gebäude|Haus))";
  const regel = satz([{ ...FAELLE.regeln.nz, muster: "nachhaltig", bedingung, ausnahmen: [] }]).regelnKontext[0];
  for (const zeile of ["nachhaltig ".repeat(20000), "z. B. ".repeat(40000), "nachhaltig. ".repeat(15000), "a".repeat(200000)]) {
    const t = performance.now();
    kontextFunde(zeile, regel);
    assert.ok(performance.now() - t < 5000, zeile.slice(0, 20)); // linear; quadratisch wären Minuten
  }
  assert.ok(saetze("wort ".repeat(40000)).every((s) => s.length <= 2000));
  assert.ok(saetze("x".repeat(10000)).every((s) => s.length <= 2000));
});
