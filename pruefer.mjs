// Kern des Regelprüfers: Regeln laden, Text und Stil aus HTML/CSS/Markdown
// gewinnen, Regeln anwenden. Keine eigenen Regeln, keine Abhängigkeiten.
// Seit 0.2.0 auch Regeln mit Zusammenhang (Feld regeln_kontext, Satzlogik).

import { readFileSync } from "node:fs";

const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt",
  "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "table",
  "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
]);

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "",
  laquo: "«", raquo: "»", ndash: "–", mdash: "—", hellip: "…", copy: "©",
  reg: "®", euro: "€", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä",
  Ouml: "Ö", Uuml: "Ü", szlig: "ß", bdquo: "„", ldquo: "“", rdquo: "”",
  lsquo: "‘", rsquo: "’",
};

// ---------------------------------------------------------------- Regeln

const WORT = "[\\p{L}\\p{N}_]";
const NICHT_WORT = "[^\\p{L}\\p{N}_]";
// Python-re (str): \d = Unicode-Dezimalziffern, \s = Unicode-Leerraum.
const ZIFFER = "\\p{Nd}";
const LEER = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

// Inhalt einer Zeichenklasse (Text ab dem Zeichen nach "[") umschreiben.
// Gibt { aus, ende } zurück; ende ist der Index des schließenden "]".
function klasseUmschreiben(muster, start) {
  let i = start;
  let negiert = false;
  if (muster[i] === "^") {
    negiert = true;
    i++;
  }
  let positiv = "";
  const gegenteil = []; // \W, \D, \S: lassen sich nicht in einer Klasse vereinigen
  for (; i < muster.length && muster[i] !== "]"; i++) {
    const c = muster[i];
    if (c !== "\\") {
      positiv += c;
      continue;
    }
    const n = muster[++i];
    if (n === undefined) positiv += c;
    else if (n === "w") positiv += "\\p{L}\\p{N}_";
    else if (n === "d") positiv += ZIFFER;
    else if (n === "s") positiv += LEER;
    else if (n === "W") gegenteil.push(NICHT_WORT);
    else if (n === "D") gegenteil.push("\\P{Nd}");
    else if (n === "S") gegenteil.push(`[^${LEER}]`);
    else positiv += c + n;
  }
  if (i >= muster.length) throw new SyntaxError("nicht geschlossene Zeichenklasse");
  const ende = i;
  if (!gegenteil.length) return { aus: `[${negiert ? "^" : ""}${positiv}]`, ende };
  const teile = (positiv ? [`[${positiv}]`] : []).concat(gegenteil);
  // Klasse mit \W/\D/\S als Alternation; negiert als "keines davon".
  const aus = negiert ? `(?:${teile.map((t) => `(?!${t})`).join("")}[\\s\\S])` : `(?:${teile.join("|")})`;
  return { aus, ende };
}

/**
 * Schreibt \w, \W, \d, \D, \s, \S, \b, \B so um, dass sie wie in Python-re
 * (Unicode) wirken, auch innerhalb von Zeichenklassen (dort ggf. als Alternation).
 */
export function unicodeMuster(muster) {
  let aus = "";
  for (let i = 0; i < muster.length; i++) {
    const c = muster[i];
    if (c === "[") {
      const k = klasseUmschreiben(muster, i + 1);
      aus += k.aus;
      i = k.ende;
      continue;
    }
    if (c !== "\\") {
      aus += c;
      continue;
    }
    const n = muster[++i];
    if (n === undefined) aus += c;
    else if (n === "w") aus += WORT;
    else if (n === "W") aus += NICHT_WORT;
    else if (n === "d") aus += ZIFFER;
    else if (n === "D") aus += "\\P{Nd}";
    else if (n === "s") aus += `[${LEER}]`;
    else if (n === "S") aus += `[^${LEER}]`;
    else if (n === "b") aus += `(?:(?<=${WORT})(?!${WORT})|(?<!${WORT})(?=${WORT}))`;
    else if (n === "B") aus += `(?:(?<=${WORT})(?=${WORT})|(?<!${WORT})(?!${WORT}))`;
    else aus += c + n;
  }
  return aus;
}

/** Liest die Regeldatei. Wirft bei fehlender/kaputter Datei einen Error mit lesbarer Meldung. */
export function ladeRegeln(pfad) {
  let roh;
  try {
    roh = readFileSync(pfad, "utf8");
  } catch (e) {
    throw new Error(`Regeldatei nicht lesbar: ${pfad} (${e.code || e.message})`);
  }
  let daten;
  try {
    daten = JSON.parse(roh);
  } catch (e) {
    throw new Error(`Regeldatei ist kein gültiges JSON: ${pfad} (${e.message})`);
  }
  return normalisiereRegeln(daten);
}

const KONTEXT_ARTEN = ["nicht_im_satz_mit", "nur_im_zusammenhang"];

function normalisiereKontext(liste, warne) {
  const regeln = [];
  if (liste === undefined || liste === null) return regeln;
  if (!Array.isArray(liste)) {
    warne("regeln_kontext ist keine Liste und wird ignoriert");
    return regeln;
  }
  for (const r of liste) {
    if (!r || typeof r.id !== "string" || typeof r.muster !== "string" || typeof r.bedingung !== "string" ||
        !r.muster || !r.bedingung) {
      warne(`Kontext-Regel übersprungen: id, muster oder bedingung fehlt (${JSON.stringify(r)})`);
      continue;
    }
    if (!KONTEXT_ARTEN.includes(r.art)) {
      warne(`Kontext-Regel ${r.id} übersprungen: unbekannte art "${r.art}"`);
      continue;
    }
    if (r.bereich !== undefined && r.bereich !== "text") continue;
    let rx;
    let bed;
    try {
      const flags = r.gross_klein ? "u" : "iu";
      rx = new RegExp(unicodeMuster(r.muster), "g" + flags);
      bed = new RegExp(unicodeMuster(r.bedingung), flags);
    } catch (e) {
      warne(`Kontext-Regel ${r.id} übersprungen: ungültiges Muster (${e.message})`);
      continue;
    }
    regeln.push({
      id: r.id,
      art: r.art,
      rx,
      bed,
      schweregrad: r.schweregrad === "fehler" ? "fehler" : "warnung",
      begriff: r.begriff || "",
      hinweis: r.hinweis || "",
      ersatz: r.ersatz || "",
      ausnahmen: Array.isArray(r.ausnahmen) ? r.ausnahmen.map(String) : [],
    });
  }
  return regeln;
}

/** Prüft das Austauschformat (Version 1) und übersetzt Muster in RegExp. Ungültige Regeln werden gemeldet und übersprungen. */
export function normalisiereRegeln(daten, warne = (t) => process.stderr.write(t + "\n")) {
  if (!daten || typeof daten !== "object" || daten.version !== 1 || !Array.isArray(daten.regeln)) {
    throw new Error("Regeldatei hat nicht das Format {version: 1, regeln: [...]}");
  }
  const ausnahmen = {
    ok_marker: "",
    guillemet_zitate: false,
    zitat_direktive: false,
    ...(daten.ausnahmen || {}),
  };
  const regeln = [];
  for (const r of daten.regeln) {
    if (!r || typeof r.id !== "string" || typeof r.muster !== "string") {
      warne(`Regel übersprungen: id oder muster fehlt (${JSON.stringify(r)})`);
      continue;
    }
    const bereich = r.bereich === "stil" ? "stil" : r.bereich === "text" ? "text" : null;
    if (!bereich) {
      warne(`Regel ${r.id} übersprungen: unbekannter bereich "${r.bereich}"`);
      continue;
    }
    let rx;
    try {
      rx = new RegExp(unicodeMuster(r.muster), r.gross_klein ? "gu" : "giu");
    } catch (e) {
      warne(`Regel ${r.id} übersprungen: ungültiges Muster (${e.message})`);
      continue;
    }
    regeln.push({
      id: r.id,
      bereich,
      rx,
      schweregrad: r.schweregrad === "fehler" ? "fehler" : "warnung",
      begriff: r.begriff || "",
      hinweis: r.hinweis || "",
      ausnahmen: Array.isArray(r.ausnahmen) ? r.ausnahmen.map(String) : [],
    });
  }
  return { ausnahmen, regeln, regelnKontext: normalisiereKontext(daten.regeln_kontext, warne) };
}

// ------------------------------------------------------------ Extraktion

function zeilenAnzahlBis(text, index) {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

// Ersetzt Treffer durch ihre Zeilenumbrüche, damit Zeilennummern stimmen.
function leere(text, rx) {
  return text.replace(rx, (m) => m.replace(/[^\n]/g, ""));
}

export function dekodiereEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, name) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      try {
        return String.fromCodePoint(code);
      } catch {
        return m;
      }
    }
    return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : m;
  });
}

/**
 * Zerlegt HTML in sichtbaren Text (Zeilen bleiben erhalten) und Stil-Quellen.
 * Rückgabe: { text, stile: [{ css, ersteZeile, attribut?, tag? }] }
 */
export function zerlegeHtml(html) {
  let t = leere(html, /<!--[\s\S]*?-->/g);
  const stile = [];
  for (const m of t.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const start = m.index + m[0].indexOf(">") + 1;
    stile.push({ css: m[1], ersteZeile: zeilenAnzahlBis(t, start) });
  }
  t = leere(t, /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi);
  t = leere(t, /<style\b[^>]*>[\s\S]*?<\/style\s*>/gi);
  for (const m of t.matchAll(/<([a-zA-Z][\w:-]*)\b[^>]*?\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const innen = m[2] ?? m[3];
    const pos = m.index + m[0].lastIndexOf(innen);
    stile.push({ css: innen, ersteZeile: zeilenAnzahlBis(t, pos), attribut: true, tag: m[1].toLowerCase() });
  }
  t = t.replace(/<\/?([a-zA-Z][\w:-]*)\b[^>]*>/g, (m, name) =>
    BLOCK_TAGS.has(name.toLowerCase()) ? m.replace(/[^\n]/g, " ") : m.replace(/[^\n]/g, "")
  );
  t = t.replace(/<![^>]*>/g, (m) => m.replace(/[^\n]/g, ""));
  return { text: dekodiereEntities(t), stile };
}

/**
 * Liest CSS (auch minifiziert) und liefert Deklarationen in der Form
 * "eigenschaft:wert" (klein, ohne Leerraum) mit Zeile und Selektor.
 * `zeilenOffset` ist die Zeilennummer der ersten Zeile im Gesamtdokument.
 */
export function leseDeklarationen(css, { zeilenOffset = 1, standardSelektor = "" } = {}) {
  const s = leere(css, /\/\*[\s\S]*?\*\//g);
  const ergebnis = [];
  const stapel = [];
  let puffer = "";
  let zeile = zeilenOffset;
  let pufferZeile = null;

  const deklarationAbschliessen = () => {
    const roh = puffer.trim();
    if (roh.includes(":") && !roh.startsWith("@")) {
      const i = roh.indexOf(":");
      const eig = roh.slice(0, i).replace(/\s+/g, "").toLowerCase();
      const wert = roh.slice(i + 1).replace(/\s+/g, "").toLowerCase();
      if (eig && wert) {
        const selektor = [...stapel].reverse().find((x) => !x.startsWith("@")) ?? stapel[stapel.length - 1] ?? standardSelektor;
        ergebnis.push({ text: `${eig}:${wert}`, zeile: pufferZeile ?? zeile, selektor });
      }
    }
    puffer = "";
    pufferZeile = null;
  };

  let anfuehrung = null; // aktuelles Anführungszeichen
  let klammer = 0; // Tiefe in url(...)
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\n") zeile++;
    if (anfuehrung) {
      if (c === "\\") {
        puffer += c + (s[i + 1] ?? "");
        if (s[i + 1] === "\n") zeile++;
        i++;
        continue;
      }
      if (c === anfuehrung) anfuehrung = null;
      puffer += c;
      continue;
    }
    if (c === "\\") {
      // Escape außerhalb von Strings (\{, \;, \: in Selektoren): nächstes Zeichen ist kein Trenner
      if (pufferZeile === null) pufferZeile = zeile;
      puffer += c + (s[i + 1] ?? "");
      if (s[i + 1] === "\n") zeile++;
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      anfuehrung = c;
      if (pufferZeile === null) pufferZeile = zeile;
      puffer += c;
      continue;
    }
    if (c === "(") klammer++;
    else if (c === ")" && klammer > 0) klammer--;
    if (klammer > 0) {
      if (pufferZeile === null && !/\s/.test(c)) pufferZeile = zeile;
      puffer += c;
      continue;
    }
    if (c === "{") {
      stapel.push(puffer.replace(/\s+/g, " ").trim());
      puffer = "";
      pufferZeile = null;
    } else if (c === "}") {
      deklarationAbschliessen();
      stapel.pop();
    } else if (c === ";") {
      deklarationAbschliessen();
    } else {
      if (pufferZeile === null && !/\s/.test(c)) pufferZeile = zeile;
      puffer += c;
    }
  }
  deklarationAbschliessen();
  return ergebnis;
}

function ausnahmeZeilen(rohText, ausnahmen) {
  const marker = new Set();
  if (!ausnahmen.ok_marker) return marker;
  rohText.split("\n").forEach((z, i) => {
    if (z.includes(ausnahmen.ok_marker)) marker.add(i + 1);
  });
  return marker;
}

// Zeilen innerhalb von :::zitat ... ::: (remark-directive).
function zitatZeilen(text) {
  const menge = new Set();
  let innen = 0;
  text.split("\n").forEach((z, i) => {
    const k = z.trim();
    if (/^:{2,}zitat\b/.test(k)) {
      innen++;
      menge.add(i + 1);
    } else if (innen > 0 && /^:{2,}$/.test(k)) {
      menge.add(i + 1);
      innen--;
    } else if (innen > 0) {
      menge.add(i + 1);
    }
  });
  return menge;
}

// ------------------------------------------------------------- Anwenden

function fundOk(regel, fund) {
  return regel.ausnahmen.includes(fund.trim());
}

// ----------------------------------------------------- Sätze und Zusammenhang
// Dieselbe Logik wie pruefregeln.py (saetze, kontext_funde); gemeinsame
// Testfälle: test/kontext-faelle.json.

// Satzende: . ! ? (auch mehrfach), danach evtl. schließende Anführung/Klammer
// und Leerraum. Gearbeitet wird je Zeile.
const SATZENDE = /([.!?]+)(["'“”„»«’)\]]*)([ \t\u00a0]+)/g;
const KETTE = /[^\s(\[«»"„“”'’]*$/;
// Abkürzungen ohne Punkte, klein. Einzelne Buchstaben (z. B., d. h., u. a.) und
// Ordnungszahlen bis zwei Stellen (am 3. Mai) trennen ohnehin nicht.
const ABKUERZUNGEN = new Set([
  "ca", "bzw", "usw", "etc", "ggf", "inkl", "exkl", "zzgl", "max", "min", "nr",
  "abs", "art", "mio", "mrd", "vgl", "evtl", "ff", "sog", "dr", "prof", "str",
  "tel", "bspw", "bsp", "betr", "geb", "ges", "tsd", "ua", "zb", "dh", "idr",
  "uvm", "oä", "zt", "vs",
]);
const ORDNUNG = /^[0-9]{1,2}(?:\.[0-9]{1,2})?$/;

// Ein geprüfter Satz ist höchstens MAX_SATZ Zeichen lang; längere Sätze (und Zeilen
// ohne Satzende) werden in Stücken geprüft, damit kein Muster beliebig lange läuft
// (ReDoS). Geschnitten wird am letzten Leerzeichen im Fenster, sonst hart.
const MAX_SATZ = 2000;
const VOR = 40; // so viel Text vor dem Punkt genügt für Abkürzung, Buchstabe, Ordnungszahl

function inStuecken(satz) {
  const stuecke = [];
  while (satz.length > MAX_SATZ) {
    const i = satz.lastIndexOf(" ", MAX_SATZ - 1);
    const schnitt = i > 0 ? i : MAX_SATZ;
    stuecke.push(satz.slice(0, schnitt).trim());
    satz = satz.slice(schnitt).trim();
  }
  stuecke.push(satz);
  return stuecke.filter((s) => s);
}

function keinSatzende(vor, zeichen, danach) {
  if (zeichen.replace(/\./g, "") !== "") return false; // ! oder ? beendet immer
  if (/^\p{Ll}/u.test(danach)) return true; // "bzw. die", "ca. vier"
  const kette = KETTE.exec(vor)[0].toLowerCase();
  const punktlos = kette.replaceAll(".", "");
  if (/^\p{L}$/u.test(punktlos)) return true; // z. B., d. h., u. a.
  if (ABKUERZUNGEN.has(punktlos)) return true;
  return ORDNUNG.test(kette);
}

/** Zerlegt eine Zeile in Sätze (getrimmt, ohne leere). */
export function saetze(text) {
  const teile = [];
  let start = 0;
  for (const m of text.matchAll(SATZENDE)) {
    const ende = m.index + m[0].length;
    if (ende >= text.length) break;
    if (keinSatzende(text.slice(Math.max(start, m.index - VOR), m.index), m[1], text.slice(ende, ende + 2))) continue;
    teile.push(text.slice(start, m.index + m[1].length + m[2].length));
    start = ende;
  }
  teile.push(text.slice(start));
  return teile.map((t) => t.trim()).filter((t) => t).flatMap(inStuecken);
}

/** Meldungstext: Begriff, Hinweis und, wenn gesetzt, die Ersatzaussage. */
export function kontextMeldung(regel, bedingungFund = null) {
  let text = `${regel.begriff || regel.id}: ${regel.hinweis}`.trimEnd();
  if (bedingungFund) text += ` (im selben Satz: ${bedingungFund})`;
  if (regel.ersatz) text += ` Belegbar wäre: ${regel.ersatz}`;
  return text;
}

/**
 * Treffer einer Kontext-Regel in einer Zeile: [{ fund, satz, bedingung_fund }].
 * nicht_im_satz_mit: Fund und Bedingung im selben Satz. nur_im_zusammenhang:
 * Fund ohne Bedingung im selben Satz. Funde aus `ausnahmen` zählen nicht.
 */
export function kontextFunde(text, regel) {
  const treffer = [];
  for (const satz of saetze(text)) {
    const funde = [...satz.matchAll(regel.rx)].map((m) => m[0]).filter((f) => f !== "" && !fundOk(regel, f));
    if (!funde.length) continue;
    const b = regel.bed.exec(satz);
    if ((regel.art === "nicht_im_satz_mit") === (b !== null)) {
      for (const fund of funde) treffer.push({ fund, satz, bedingung_fund: b ? b[0] : null });
    }
  }
  return treffer;
}

function wendeTextAn(datei, text, rohText, regeln, ausnahmen, istHtml, regelnKontext = []) {
  const funde = [];
  const textRegeln = regeln.filter((r) => r.bereich === "text");
  if (!textRegeln.length && !regelnKontext.length) return funde;
  const marker = ausnahmeZeilen(rohText, ausnahmen);
  const zitat = !istHtml && ausnahmen.zitat_direktive ? zitatZeilen(text) : new Set();
  text.split("\n").forEach((zeile, i) => {
    const nr = i + 1;
    if (marker.has(nr) || zitat.has(nr)) return;
    if (ausnahmen.guillemet_zitate && /»[^«]*«/.test(zeile)) return;
    for (const r of textRegeln) {
      for (const m of zeile.matchAll(r.rx)) {
        if (m[0] === "" || fundOk(r, m[0])) continue;
        funde.push(neuerFund(datei, nr, null, r, m[0]));
      }
    }
    for (const r of regelnKontext) {
      for (const t of kontextFunde(zeile, r)) {
        funde.push({
          ...neuerFund(datei, nr, null, r, t.fund),
          art: r.art,
          ersatz: r.ersatz,
          bedingung_fund: t.bedingung_fund,
          meldung: kontextMeldung(r, t.bedingung_fund),
        });
      }
    }
  });
  return funde;
}

function wendeStilAn(datei, deklarationen, rohText, regeln, ausnahmen, minifiziert) {
  const funde = [];
  const stilRegeln = regeln.filter((r) => r.bereich === "stil");
  if (!stilRegeln.length) return funde;
  const marker = ausnahmeZeilen(rohText, ausnahmen);
  for (const d of deklarationen) {
    if (marker.has(d.zeile)) continue;
    for (const r of stilRegeln) {
      for (const m of d.text.matchAll(r.rx)) {
        if (m[0] === "" || fundOk(r, m[0])) continue;
        funde.push(neuerFund(datei, minifiziert ? null : d.zeile, d.selektor || null, r, m[0]));
      }
    }
  }
  return funde;
}

function neuerFund(datei, zeile, selektor, regel, fund) {
  return {
    datei,
    zeile,
    selektor,
    id: regel.id,
    fund,
    schweregrad: regel.schweregrad,
    hinweis: regel.hinweis,
  };
}

/** Prüft den Inhalt einer Datei; Art richtet sich nach der Endung. */
export function pruefeInhalt(datei, inhalt, { regeln, ausnahmen, regelnKontext = [] }) {
  const endung = (datei.match(/\.([^./\\]+)$/)?.[1] || "").toLowerCase();
  if (endung === "css") {
    const mini = inhalt.trim().split("\n").length <= 1;
    const dekl = leseDeklarationen(inhalt);
    return wendeStilAn(datei, dekl, inhalt, regeln, ausnahmen, mini);
  }
  if (endung === "html" || endung === "htm") {
    const { text, stile } = zerlegeHtml(inhalt);
    const dekl = [];
    for (const s of stile) {
      dekl.push(
        ...leseDeklarationen(s.css, {
          zeilenOffset: s.ersteZeile,
          standardSelektor: s.attribut ? `${s.tag}[style]` : "",
        })
      );
    }
    return [
      ...wendeTextAn(datei, text, inhalt, regeln, ausnahmen, true, regelnKontext),
      ...wendeStilAn(datei, dekl, inhalt, regeln, ausnahmen, false),
    ].sort((a, b) => (a.zeile ?? 0) - (b.zeile ?? 0));
  }
  // Markdown, Text und alles Übrige: zeilenweise als Text.
  return wendeTextAn(datei, inhalt, inhalt, regeln, ausnahmen, false, regelnKontext);
}
