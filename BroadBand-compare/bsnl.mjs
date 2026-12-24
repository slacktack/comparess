import { readFileSync } from 'node:fs';
import { norm } from '../shared/places.mjs';

export const BSNL_PAGE = 'https://bsnl.co.in/en/pricing-plans/ftth';
export const BSNL_TARIFF = 'https://bsnl.co.in/api/bsnl-proxy/myBsnlApp/rest/cofetchtariffnew';
const UA = 'COMPARE/0.1 (local prototype)';
const { circles } = JSON.parse(readFileSync(new URL('./data/bsnl-circles.json', import.meta.url), 'utf8'));

const STATE_ALIAS = { uttarakhand: 'uttaranchal', andamanandnicobarislands: 'andamanandnicobar', puducherry: 'puducherryut', lakshadweep: 'lakshdweeput' };
const UP_WEST = new Set(['agra', 'aligarh', 'amroha', 'baghpat', 'bareilly', 'bijnor', 'budaun', 'bulandshahr', 'etah', 'etawah',
  'firozabad', 'gautambuddhanagar', 'noida', 'greaternoida', 'ghaziabad', 'hapur', 'hathras', 'kasganj', 'mainpuri', 'mathura',
  'meerut', 'moradabad', 'muzaffarnagar', 'pilibhit', 'rampur', 'saharanpur', 'sambhal', 'shahjahanpur', 'shamli']);

export function bsnlCircleOf(place) {
  const state = norm(place.state), city = norm(place.city), district = norm(place.district);
  if (state === 'tamilnadu' && (city === 'chennai' || district === 'chennai')) return 'CH';
  if (state === 'westbengal' && (city === 'kolkata' || district === 'kolkata')) return 'KOL';
  if (state === 'uttarpradesh') return UP_WEST.has(city) || UP_WEST.has(district) ? 'UW' : 'UE';
  const wanted = STATE_ALIAS[state] ?? state;
  return circles.find(c => norm(c.name) === wanted)?.code ?? null;
}

const termOf = value => {
  const m = /^(\d+)\s*(months?|days?)$/i.exec(String(value ?? '').trim());
  if (!m) return null;
  return /^day/i.test(m[2]) ? { days: Number(m[1]) } : { months: Number(m[1]) };
};

const numberAfter = (text, unit) => {
  const m = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${unit}`, 'i').exec(text);
  return m ? Number(m[1]) : null;
};

export function parseBsnl(data, circle, today) {
  if (!Array.isArray(data?.PLANS)) throw new Error('BSNL tariff list changed shape.');
  const out = new Map();
  for (const row of data.PLANS) {
    if (row.STATUS && row.STATUS !== 'SUCCESS') continue;
    const speedText = String(row.SPEED ?? '').replace(/\s+/g, ' ').trim();
    const gbps = numberAfter(speedText, 'Gbps'), mbps = numberAfter(speedText, 'Mbps');
    const speed = gbps != null ? gbps * 1000 : mbps;
    const term = termOf(row.FMC_PERIOD), price = Number(row.FMC);
    if (!(speed > 0) || !term || !(price > 0)) continue;
    const cap = numberAfter(speedText, 'GB');
    const after = /(\d+(?:\.\d+)?)\s*Mbps\s*(?:beyond|after)/i.exec(speedText);
    const plan = String(row.PLAN_NAME ?? '').replace(/\s+/g, ' ').trim();
    const notes = String(row.VOICE_QUOTA ?? '').trim();
    const item = {
      provider: 'BSNL', plan, technology: 'ftth', connection: null, speed_mbps: speed,
      data_cap_gb: cap, unlimited: cap == null ? null : false, post_fup_mbps: after ? Number(after[1]) : null,
      ott: null, ott_note: String(row.ELIGIBLE_OTTS ?? '').trim() || null,
      price_inr: price, price_unit: 'per_term', term, gst: null, installation_inr: null, deposit_inr: null, router: null,
      cities: null, circle, notes: notes || null, eligibility: null,
      source_url: BSNL_PAGE, checked_on: today, basis: 'live', read_by: 'BSNL public tariff page',
    };
    out.set(`${plan}|${JSON.stringify(term)}|${price}|${row.ELIGIBLE_OTTS ?? ''}`, item);
  }
  return [...out.values()];
}

let session = null, sessionUntil = 0;
async function publicSession() {
  if (session && sessionUntil > Date.now()) return session;
  const res = await fetch(BSNL_PAGE, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`bsnl.co.in answered ${res.status}`);
  const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? ''];
  await res.text();
  session = cookies.map(c => c.split(';')[0]).find(c => c.startsWith('bsnl_session=')) ?? null;
  if (!session) throw new Error('BSNL did not start its public tariff session.');
  sessionUntil = Date.now() + 30 * 60 * 1000;
  return session;
}

async function tariffRequest(cookie, circle) {
  return fetch(BSNL_TARIFF, {
    method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { 'user-agent': UA, cookie, 'content-type': 'application/json', origin: 'https://bsnl.co.in', referer: BSNL_PAGE },
    body: JSON.stringify({ svctype: 'BHARAT FIBER Broadband', circle }),
  });
}

const cache = new Map();
export async function bsnlTariff(place, today) {
  const circle = bsnlCircleOf(place);
  if (!circle) throw new Error('BSNL has no circle for this state.');
  const hit = cache.get(circle);
  if (hit && hit.until > Date.now()) return hit.rows;
  let res = await tariffRequest(await publicSession(), circle);
  if (res.status === 401 || res.status === 403) {
    session = null; sessionUntil = 0;
    res = await tariffRequest(await publicSession(), circle);
  }
  if (!res.ok) throw new Error(`bsnl.co.in answered ${res.status}`);
  const rows = parseBsnl(await res.json(), circle, today);
  if (!rows.length) throw new Error('BSNL sent no plans for this circle.');
  cache.set(circle, { rows, until: Date.now() + 60 * 60 * 1000 });
  return rows;
}
