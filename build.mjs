// Collects the files a browser may see into dist/, so data and server code are never published.
import { cpSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import { DEPARTMENTS, TYPES } from './server.mjs';

const dist = join(import.meta.dirname, 'dist');
const copy = (from, to) => cpSync(join(import.meta.dirname, from), join(dist, to), { recursive: true, filter: f => !extname(f) || extname(f) in TYPES });
rmSync(dist, { recursive: true, force: true });
copy('shared', 'shared');
copy('shared/index.html', 'index.html');
for (const [slug, folder] of Object.entries(DEPARTMENTS)) copy(`${folder}/public`, slug);
