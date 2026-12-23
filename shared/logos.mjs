// Downloads brand logos from Wikimedia Commons into shared/logos/. Run: node shared/logos.mjs
// Brand marks remain trademarks; use them only to name the brand.
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const DIR = join(import.meta.dirname, 'logos');
export const MAX_BYTES = 30 * 1024;
export const MAX_RASTER_BYTES = 80 * 1024;
const UA = 'NewCompares-logo-fetch/0.1 (local prototype script)';

// [Wikidata item, ...names as the data files spell them]. Each item was checked by its description.
export const BRANDS = [
  ['Q4166311', 'Hathway'],
  ['Q3518953', 'Tata Play', 'Tata Play Fiber', 'Tata Play Binge'],
  ['Q18643672', 'Jio', 'Jio AirFiber'],
  ['Q854867', 'Airtel', 'Airtel Xstream'],
  ['Q1656673', 'Vi', 'Vodafone Idea'],
  ['Q907311', 'Netflix'],
  ['Q4740856', 'Prime Video', 'Amazon Prime'],
  ['Q18643737', 'YouTube Premium'],
  ['Q62446736', 'Apple TV'],
  ['Q55613841', 'Hoichoi'],
  ['Q693730', 'MUBI'],
  ['Q103813557', 'Discovery+'],
  ['Q1142035', 'Crunchyroll'],
  ['Q1289348', 'IndianOil', 'Indian Oil Corporation Limited'],
  ['Q1619375', 'HPCL', 'Hindustan Petroleum Corporation Limited', 'Hindustan Petroleum'],
  ['Q5399377', 'Nayara', 'Nayara Energy'],
  ['Q154950', 'Shell'],
  ['Q152057', 'BP'],
  ['Q2512333', 'GAIL (India) Limited', 'GAIL'],
  ['Q10910065', 'Bajaj'],
  ['Q1613763', 'Hero'],
  ['Q55931', 'Hyundai'],
  ['Q963718', 'Maruti Suzuki'],
  ['Q108337007', 'Ola'],
  ['Q188514', 'Tata'],
  ['Q804084', 'Bajaj Allianz General Insurance Co. Ltd.'],
  ['Q39086819', 'Care Health Insurance Ltd.'],
  ['Q5104279', 'Cholamandalam MS General Insurance Co. Ltd.'],
  ['Q6794622', 'Niva Bupa Health Insurance Co. Ltd.'],
  ['Q7311015', 'Reliance General Insurance Co. Ltd.'],
  ['Q106309795', 'Shriram General Insurance Co. Ltd.'],
  ['Q7600740', 'Star Health & Allied Insurance Co. Ltd.'],
  ['Q13118486', 'The New India Assurance Co. Ltd.'],
  ['Q791179', 'Aviva'],
  ['Q5629189', 'HDFC Life'],
  ['Q97235725', 'BookMyShow'],
  ['Q131561640', 'PVR INOX', 'PVR', 'INOX'],
  ['Q5686673', 'Cinepolis', 'Cinépolis'],
  ['Q13120398', 'RBL Bank'],
  ['Q2003549', 'Axis Bank'],
  ['Q190464', 'HSBC'],
  ['Q1653258', 'ICICI Bank'],
  ['Q22031467', 'IDFC FIRST Bank'],
];

export const freeLicence = name => /^(public domain|pd\b|cc0|cc[ -]by(-sa)?[ -]\d|gfdl|attribution$)/i.test(name ?? '') && !/\b(nc|nd)\b/i.test(name);

export function cleanSvg(svg) {
  if (!/<svg[\s>]/i.test(svg)) return false;
  if (/<(\w+:)?(script|foreignObject|iframe)\b|<!ENTITY|@import|[\s"'/]on[a-z]+\s*=|javascript:/i.test(svg)) return false;
  const links = [...svg.matchAll(/(?:\bhref|\bsrc)\s*=\s*["']\s*([^"']*)/gi), ...svg.matchAll(/url\(\s*["']?\s*([^"')]*)/gi)];
  return links.every(([, to]) => /^(#|data:image\/(png|jpe?g|gif);)/i.test(to));
}

const wait = ms => new Promise(r => setTimeout(r, ms));
// One request at a time; a single short Retry-After is honoured, anything more stops the run.
async function get(url, retry = true) {
  await wait(1500);
  const res = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
  const after = Number(res.headers.get('retry-after'));
  if (res.status === 429 && retry && after > 0 && after <= 120) {
    await wait(after * 1000);
    return get(url, false);
  }
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res;
}
const api = async (host, params) => (await get(`https://${host}/w/api.php?${new URLSearchParams({ ...params, format: 'json' })}`)).json();
const chunks = list => Array.from({ length: Math.ceil(list.length / 50) }, (_, i) => list.slice(i * 50, i * 50 + 50));
const plain = html => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const slug = s => s.toLowerCase().replace(/\+/g, ' plus ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// The current logo: preferred rank first, never deprecated or ended.
export const currentLogo = claims => (claims ?? [])
  .filter(c => c.rank !== 'deprecated' && !c.qualifiers?.P582 && c.mainsnak.datavalue)
  .sort((a, b) => (b.rank === 'preferred') - (a.rank === 'preferred'))[0]?.mainsnak.datavalue.value ?? null;

async function main() {
  const logos = new Map();
  for (const ids of chunks(BRANDS.map(b => b[0]))) {
    const { entities } = await api('www.wikidata.org', { action: 'wbgetentities', ids: ids.join('|'), props: 'claims' });
    for (const [id, e] of Object.entries(entities)) logos.set(id, currentLogo(e.claims?.P154));
  }
  const info = new Map();
  for (const names of chunks([...logos.values()].filter(Boolean))) {
    const { query } = await api('commons.wikimedia.org', { action: 'query', titles: names.map(n => `File:${n}`).join('|'),
      prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '160' });
    const renamed = new Map((query.normalized ?? []).map(n => [n.to, n.from]));
    for (const p of Object.values(query.pages)) if (p.imageinfo) info.set((renamed.get(p.title) ?? p.title).slice(5), p.imageinfo[0]);
  }

  await mkdir(DIR, { recursive: true });
  const index = {}, skipped = [];
  for (const [id, ...names] of BRANDS) {
    const file = logos.get(id), i = info.get(file);
    const licence = i?.extmetadata?.LicenseShortName?.value;
    if (!i || !freeLicence(licence) || i.extmetadata.NonFree) { skipped.push(`${names[0]}: ${licence ?? 'no Commons logo'}`); continue; }
    let body = null, ext = 'svg';
    if (i.mime === 'image/svg+xml' && i.size <= MAX_BYTES) {
      body = Buffer.from(await (await get(i.url)).arrayBuffer());
      if (!cleanSvg(body.toString('utf8'))) body = null;
    }
    if (!body) {
      const res = await get(i.thumburl ?? i.url);
      ext = { 'image/png': 'png', 'image/jpeg': 'jpg' }[res.headers.get('content-type')?.split(';')[0]];
      body = Buffer.from(await res.arrayBuffer());
      if (!ext || body.length > (ext === 'svg' ? MAX_BYTES : MAX_RASTER_BYTES)) { skipped.push(`${names[0]}: ${ext ? `${body.length} bytes` : 'not an image we keep'}`); continue; }
    }
    const saved = `${slug(names[0])}.${ext}`;
    await writeFile(join(DIR, saved), body);
    const credit = plain(i.extmetadata.Artist?.value || i.extmetadata.Credit?.value) || 'Wikimedia Commons';
    for (const name of names) index[name] = { file: saved, credit: credit.slice(0, 160), licence, source_url: i.descriptionurl };
  }
  const keep = new Set(['index.json', ...Object.values(index).map(e => e.file)]);
  for (const old of await readdir(DIR)) if (!keep.has(old)) await rm(join(DIR, old));
  await writeFile(join(DIR, 'index.json'), `${JSON.stringify(index, null, 1)}\n`);
  console.log(`${keep.size - 1} files, ${Object.keys(index).length} names`);
  if (skipped.length) console.log(`Skipped:\n${skipped.join('\n')}`);
}

if (process.argv[1] === import.meta.filename) await main();
