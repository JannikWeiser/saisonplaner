// Hilfe-Modus (Entscheidung 19.12.2026): Erklärungen zu Knöpfen, die nicht selbsterklärend sind.
// Abgesichert: jede Erklärung gehört zu einem Knopf, den es gibt (keine toten Einträge nach Umbauten), Texte vollständig,
// kein Selektor doppelt, Datei enthält keine Daten und lädt nichts nach.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { HELP } = require('../public/help.js');

const pub = (f) => fs.readFileSync(path.join(__dirname, '../public', f), 'utf8');
const src = pub('index.html') + pub('app.js');
assert.ok(HELP.length >= 30, 'genug Erklärungen');
const seen = new Set();
for (const [sel, title, text] of HELP) {
  assert.ok(!seen.has(sel), 'doppelt: ' + sel); seen.add(sel);
  assert.ok(title && title.length <= 40, 'Titel: ' + sel);
  assert.ok(text && text.length >= 20 && text.length <= 320, 'Text: ' + sel);
  for (const part of sel.split(',')) {
    // jeder Baustein (#id, .klasse, [data-x="y"]) muss im Planer vorkommen
    for (const m of part.matchAll(/\[([\w-]+)(?:(\^?)="([^"]*)")?\]|#([\w-]+)|\.([\w-]+)/g)) {
      const [, attr, pre, val, id, cls] = m;
      const ok = attr ? (val !== undefined ? src.includes(`${attr}="${val}${pre ? '' : '"'}`) : new RegExp(attr + '[=\\s>]').test(src)) : id ? src.includes(`id="${id}"`) : new RegExp(`class="[^"]*\\b${cls}\\b|'${cls}'|${cls} `).test(src);
      assert.ok(ok, `Erklärung ohne Knopf: ${sel} (${m[0]})`);
    }
  }
}
const js = pub('help.js');
assert.ok(!/fetch\(|XMLHttpRequest|import\(|localStorage|sessionStorage/.test(js), 'Hilfe lädt und speichert nichts');
assert.ok(pub('index.html').includes('<script src="/help.js"></script>'), 'eingebunden');
console.log('help ok');
