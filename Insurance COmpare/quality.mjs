import { readFileSync } from 'node:fs';

export const load = name => JSON.parse(readFileSync(new URL(`./data/${name}.json`, import.meta.url)));
const insurers = load('insurers');
const links = load('insurer-links');

const SPECIALISED = /Agriculture Insurance|ECGC|General Insurance Corporation/;
// Names people use, matched against the Handbook's legal names.
const COMMON = [
  [/Star Health/, 'Star Health'], [/Star Union/, 'SUD Life'], [/HDFC ERGO/, 'HDFC Ergo'], [/HDFC Life|HDFC Standard/, 'HDFC Life'],
  [/ICICI Lombard/, 'ICICI Lombard'], [/ICICI Prudential/, 'ICICI Pru'], [/New India/, 'New India'], [/Oriental/, 'Oriental'],
  [/United India/, 'United India'], [/^National/, 'National Insurance'], [/Bajaj.*Life/, 'Bajaj Life'], [/Bajaj/, 'Bajaj General'],
  [/Tata AIG/, 'Tata AIG'], [/Tata AIA/, 'Tata AIA'], [/SBI Life/, 'SBI Life'], [/SBI General/, 'SBI General'], [/LIC|Life Insurance Corporation/, 'LIC'],
  [/Niva Bupa/, 'Niva Bupa (Max Bupa)'], [/Care Health/, 'Care (Religare)'], [/Aditya Birla Health/, 'Aditya Birla Health'],
  [/IFFCO/, 'IFFCO Tokio'], [/Cholamandalam/, 'Chola MS'], [/Go ?Digit/i, 'Digit'], [/Max Life|Axis Max/, 'Axis Max Life (Max Life)'],
];
COMMON.push([/Acko/, 'Acko'], [/Future Generali/, 'Future Generali'], [/Galaxy/, 'Galaxy Health'], [/Liberty/, 'Liberty'], [/Magma/, 'Magma'],
  [/ManipalCigna/, 'ManipalCigna'], [/Narayana/, 'Narayana Health'], [/Navi/, 'Navi'], [/Raheja/, 'Raheja QBE'], [/Reliance General/, 'Reliance General (IndusInd)'],
  [/Royal Sundaram/, 'Royal Sundaram'], [/Shriram/, 'Shriram'], [/Universal Sompo/, 'Universal Sompo'], [/Zuno/, 'Zuno (Edelweiss)'], [/Zurich Kotak/, 'Zurich Kotak'], [/Kshema/, 'Kshema']);
const commonName = (name, life) => {
  const common = COMMON.find(([re]) => re.test(name))?.[1] ?? null;
  // The Handbook shortens some life insurers to the group name alone.
  return life ? common?.replace('Bajaj General', 'Bajaj Life').replace('Shriram', 'Shriram Life') ?? null : common;
};
const MERGED = [
  /^Bharti AXA General/, /^HDFC ERGO Health/, /^Exide Life/, /^Sahara India Life/, /^Reliance Health/,
];

export function website(name) {
  const hit = Object.entries(links.insurers).find(([k]) => name.toLowerCase().includes(k.toLowerCase()));
  return hit ? { url: hit[1][0], checked: hit[1][1] } : null;
}

const ratio = (x, category) => {
  if (category === 'health') return x.health_incurred_claim_ratio_pct?.total ?? x.incurred_claim_ratio_pct?.health;
  if (category === 'motor') return x.incurred_claim_ratio_pct?.motor;
  if (category === 'travel') return x.overseas_travel_incurred_claim_ratio_pct?.value;
  if (category === 'accident') return x.personal_accident_incurred_claim_ratio_pct?.value;
  return x.incurred_claim_ratio_pct?.all;
};

function row(x, category) {
  const life = x.type === 'life';
  const claims = life ? x.individual_death_claims?.claims : x.claims_all_lines?.intimated;
  const grievances = life ? x.grievances?.reported : x.grievances?.reported_including_opening;
  const solvency = x.solvency_ratio?.value ?? null;
  const incurred = ratio(x, category) ?? null;
  const notes = [];
  if (solvency != null && solvency < 0) notes.push('Negative solvency: it owes more than the assets counted for this ratio.');
  else if (solvency != null && solvency < 1.5) notes.push('Solvency is below the 1.50 minimum IRDAI requires.');
  if (incurred != null && incurred < 0) notes.push('Negative claim ratio: an accounting reversal, not money paid back by customers.');
  if (claims > 0 && claims < 1000) notes.push('Very few claims this year, so the ratios can swing widely.');
  return {
    name: x.name,
    common: commonName(x.name, life),
    website: website(x.name),
    settlement: (life ? x.individual_death_claims?.settlement_ratio_pct : x.claims_all_lines?.paid_share_pct) ?? null,
    within3: (life ? x.claims_within_3_months?.pct_of_settled : x.claims_all_lines?.paid_within_3_months_pct_of_paid) ?? null,
    incurred,
    grievances: claims > 0 && grievances != null ? Math.round(grievances / claims * 1e5) / 10 : null,
    grievanceCount: grievances ?? null,
    claimCount: claims ?? null,
    solvency,
    notes,
    premium: null,
  };
}

export const QUALITY_SOURCE = { basis: 'published', source_url: insurers.source_url, checked_on: insurers.checked_on };

// An insurer is listed for a product only if the Handbook shows it doing that business.
const SELLS = {
  motor: x => x.incurred_claim_ratio_pct?.motor != null,
  health: x => ratio(x, 'health') != null,
  travel: x => ratio(x, 'travel') != null,
  accident: x => ratio(x, 'accident') != null,
  term: x => x.individual_death_claims != null,
};

// priced maps an insurer name to the premium this page could work out for it.
export function quality(category, priced = {}) {
  const life = category === 'term';
  return insurers.insurers
    .filter(x => (x.type === 'life') === life && !SPECIALISED.test(x.name) && !MERGED.some(re => re.test(x.name)))
    .filter(x => priced[x.name] != null || SELLS[category](x))
    .map(x => ({ ...row(x, category), premium: priced[x.name] ?? null }));
}
