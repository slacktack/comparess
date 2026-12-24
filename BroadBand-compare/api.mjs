import { fetchJSON, fetchText, UserError } from '../shared/http.mjs';
import { locate } from '../shared/geo.mjs';
import { data, coverage, search, unlisted, filters, STREAMS } from './solver.mjs';
import { bsnlTariff } from './bsnl.mjs';

const EXCITEL = 'https://www.excitel.com/wp-json/excitel/v1/plans';
const TIMBL = 'https://www.timbl.co.in/priceplan/GetAmplSmplPlansByCity';
const DAY = { ttl: 86400, timeout: 8000 };
const MONTHS = { Monthly: 1, Quarterly: 3, 'Half Yearly': 6, Yearly: 12 };

export function parseExcitel(feed, stored, checked_on) {
  return (feed.plans ?? []).flatMap(p => Object.entries(p.prices ?? {}).map(([n, [perMonth, total]]) => ({
    ...stored, plan: `${p.name || `${p.speed} Mbps ${p.label}`} ${n}M`, speed_mbps: p.speed, price_inr: perMonth, term: { months: Number(n) },
    term_total_ex_gst: total, ott_note: p.label, checked_on, basis: 'live',
  }))).filter(r => r.price_inr > 0 && r.term_total_ex_gst > 0 && r.speed_mbps > 0);
}

export function parseTimbl(feed, stored, checked_on) {
  return (feed.PlanList ?? []).filter(p => MONTHS[p.PlanDurationString] && p.Mrp > 0 && p.IncMrp > 0 && p.Speed > 0).map(p => ({
    ...stored, plan: p.PlanName, speed_mbps: p.Speed, price_inr: p.Mrp, term: { months: MONTHS[p.PlanDurationString] },
    term_total_inc_gst: p.IncMrp, deposit_inr: p.securityDeposit ?? null, checked_on, basis: 'live',
    notes: /Plus\d+M/.test(p.planCode ?? '') ? 'The provider plan code suggests bonus time, which is not counted here.' : null,
  }));
}

const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&#8226;|•/g, '. ').replace(/\s+/g, ' ').replace(/ \./g, '.').trim();

export function parseHathway(page, stored, checked_on) {
  const live = page.replace(/<!--[\s\S]*?-->/g, '');
  return live.split('class="bussinesPlanWrapper"').slice(1).map(card => {
    const pick = re => text(card.match(re)?.[1] ?? '');
    const speed = pick(/<h3>([^<]*Mbps)/), price = pick(/class="planPrice">([\s\S]*?)<\/div>/);
    return {
      ...stored, plan: `${pick(/class="head">([^<]*)/)} ${speed}`.trim(), speed_mbps: parseInt(speed, 10),
      price_inr: Number(price.replace(/[^\d]/g, '')), notes: pick(/class="planFooter">([\s\S]*?)<\/div>/) || null, checked_on, basis: 'live',
    };
  }).filter(r => r.price_inr > 0 && r.speed_mbps > 0);
}

// Returns the provider's rows from today's feed, or the stored ones with a note.
async function refresh(provider, place, today) {
  const mine = data.plans.filter(r => r.provider === provider);
  if (provider === 'BSNL') {
    try { return { rows: await bsnlTariff(place, today), provider }; } catch (err) {
      console.error('broadband/BSNL', err.message);
      return { rows: mine, provider, note: `BSNL's live prices did not load. Those shown are from ${mine[0]?.checked_on ?? 'an earlier check'}.` };
    }
  }
  const cover = mine.map(r => coverage(r, place)).find(Boolean);
  if (!cover) return { rows: mine };
  let note;
  try {
    let fresh;
    if (provider === 'Excitel') {
      const city = data.excitelPins[place.pincode] ?? cover.city ?? '';
      // The feed only knows the older spelling, and answers unknown cities with a general list.
      const slug = city.toLowerCase().replace('gurugram', 'gurgaon').replaceAll(' ', '-');
      const feed = await fetchJSON(`${EXCITEL}?city=${encodeURIComponent(slug)}`, DAY);
      if (!feed.city) note = `Excitel has no price list for ${city || 'your city'}, so its general prices are shown.`;
      fresh = parseExcitel(feed, mine[0], today);
    } else if (provider === 'Hathway') {
      const stored = mine.find(r => r.source_url === cover.url);
      fresh = parseHathway(await fetchText(cover.url, DAY), stored, today);
    } else {
      const feed = await fetchJSON(TIMBL, { ...DAY, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ city: cover.city }) });
      fresh = parseTimbl(feed, { ...mine[0], cities: [cover.city] }, today);
    }
    if (!fresh.length) throw new Error('feed had no plans');
    return { rows: fresh, note, provider };
  } catch (err) {
    console.error(`broadband/${provider}`, err.message);
    const warning = provider === 'Excitel' ? ' and may differ in your city' : '';
    return { rows: mine, note: `${provider}'s live prices did not load. Those shown are from ${mine[0].checked_on}${warning}.`, provider };
  }
}

export default {
  async plans(params) {
    const f = filters(params);
    const q = String(params.q ?? '');
    if (q.length > 300) throw new UserError('That location is too long.');
    const place = await locate(q);
    const today = new Date().toISOString().slice(0, 10);
    const live = ['Excitel', 'Timbl', 'Hathway', 'BSNL'];
    const fresh = await Promise.all(live.map(p => refresh(p, place, today)));
    const found = search([...data.plans.filter(r => !live.includes(r.provider)), ...fresh.flatMap(r => r.rows)], place, f);
    return {
      place: { label: place.label, pincode: place.pincode, city: place.city, district: place.district, state: place.state },
      ...found,
      // A feed problem matters only if that provider is on screen.
      notes: fresh.filter(r => r.note && found.table.columns.some(c => c.provider === r.provider)).map(r => r.note),
      unavailable: unlisted(place),
      streams: STREAMS,
    };
  },
};
