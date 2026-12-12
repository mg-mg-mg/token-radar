import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildDossier } from './vendor/makefun-board.ts';

const { parseSnapshot, buildRadar } = createRequire(import.meta.url)('./dashboard/radar.js');
const { values } = parseArgs({ options: { input: { type: 'string', default: '/input' } } });
const input = values.input;
const path = statSync(input).isDirectory() ? join(input, 'snapshot.json') : input;
const snapshot = parseSnapshot(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)));
const { rows } = buildRadar(snapshot);

const ranked = new Set<string>();
let previous = Infinity;
for (const row of rows) {
  assert(!ranked.has(row.slug) && row.rank === ranked.size + 1, `Invalid rank for ${row.slug}`);
  assert(Number.isSafeInteger(row.implied_value_usd) && row.implied_value_usd > 0 &&
    row.implied_value_usd <= previous, `Invalid valuation for ${row.slug}`);
  ranked.add(row.slug);
  previous = row.implied_value_usd;
}
for (const slug of snapshot.watchlist) assert(ranked.has(slug), `Missing watchlist entry ${slug}`);

const board = JSON.stringify({ rows }) + '\n';
const data = 'window.RADAR=' + JSON.stringify({ ...snapshot, rows }) + ';\n';
const output = process.env.MAKEFUN_OUTPUT_DIR || '/output';
mkdirSync(output, { recursive: true });
writeFileSync(join(output, 'board.json'), board);
writeFileSync(join(output, 'data.js'), data);
for (const folder of ['dashboard', 'screenshots']) {
  cpSync(join(import.meta.dirname, folder), join(output, folder), { recursive: true });
}
writeFileSync(join(output, 'dossier.json'), buildDossier(output, { text_max_bytes: 65536 }));
