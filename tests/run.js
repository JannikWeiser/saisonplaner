#!/usr/bin/env node
// Führt alle Tests aus (tests/*.test.js) und prüft die Syntax der Browser-Dateien.
// Aufruf: node tests/run.js   – läuft automatisch vor jedem Deploy (worker: npm run deploy).
// Regeln: siehe tests/TESTS.md – bestehende Tests nie abschwächen, sondern den Code reparieren.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const results = [];
const run = (name, args) => {
  const t = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' }, timeout: 120000 });
  const ok = r.status === 0;
  results.push({ name, ok, ms: Date.now() - t });
  console.log(`${ok ? '✓' : '✗'} ${name} (${Date.now() - t} ms)`);
  if (!ok) console.log(((r.stdout || '') + (r.stderr || '') + (r.error ? String(r.error) : '')).trim().split('\n').slice(0, 25).map((l) => '    ' + l).join('\n'));
};

for (const f of ['public/app.js', 'public/lib.js', 'public/print.js', 'public/theme.js', 'public/teilen/teilen.js', 'public/teilen/team.js', 'public/teilen/show.js', 'public/showlive.js', 'public/showcaller.js', 'public/help.js', 'core.js', 'server.js']) run('Syntax ' + f, ['--check', f]);
for (const f of fs.readdirSync(__dirname).filter((x) => x.endsWith('.test.js')).sort()) run(f, [path.join('tests', f)]);

const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} bestanden${bad.length ? ' – FEHLER: ' + bad.map((r) => r.name).join(', ') : ''}`);
process.exit(bad.length ? 1 : 0);
