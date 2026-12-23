// Rebuilds pincodes.txt from GeoNames (CC BY 4.0). Run: node shared/refresh.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const res = await fetch('https://download.geonames.org/export/zip/IN.zip', { headers: { 'user-agent': 'New-Compares/0.1 (local prototype)' } });
if (!res.ok) throw new Error(`GeoNames answered ${res.status}`);
const zip = join(mkdtempSync(join(tmpdir(), 'pins-')), 'IN.zip');
writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
const pins = new Map();
for (const line of execFileSync('unzip', ['-p', zip, 'IN.txt'], { encoding: 'utf8', maxBuffer: 1e8 }).trim().split('\n')) {
  const [, pin, name, state, , district] = line.split('\t');
  if (!pins.has(pin)) pins.set(pin, { district, state, names: new Set() });
  pins.get(pin).names.add(name.replaceAll('|', ' ').replaceAll(';', ',').trim());
}
if (pins.size < 19000) throw new Error(`Only ${pins.size} pincodes came back, so the old list was kept.`);
writeFileSync(join(import.meta.dirname, 'pincodes.txt'), `${[...pins].sort(([a], [b]) => a - b)
  .map(([pin, p]) => [pin, p.district, p.state, [...p.names].join(';')].join('|')).join('\n')}\n`);
console.log(`${pins.size} pincodes written`);
