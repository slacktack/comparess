import { bill, percent, round } from '../shared/money.mjs';

// Base <= 100 is 5% (inclusive <= 105); base > 100 is 18% (inclusive > 118). Nothing lands in between.
export function gstSplit(inclusive) {
  const rate = inclusive <= 105 ? 5 : inclusive > 118 ? 18 : null;
  if (rate === null) return null;
  const base = round(inclusive * 100 / (100 + rate));
  return { rate, base, gst: round(inclusive - base) };
}

const PLATFORM = { district: 'District', bookmyshow: 'BookMyShow', pvrinox: 'PVR INOX' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const platformName = p => PLATFORM[p] ?? p;
const KIND = { percent: o => `${o.percent}% off tickets`, voucher: () => 'milestone ticket voucher', flat: o => (o.cap_scope === 'one time' ? 'welcome offer' : 'monthly offer') };
export function offerNames(offers) {
  const plain = o => `${o.provider} ${o.instrument.replace(/ \(paid variants\)/, '')}`;
  return new Map(offers.map(o => [o.id, offers.filter(x => plain(x) === plain(o)).length > 1 && KIND[o.type] ? `${plain(o)}, ${KIND[o.type](o)}` : plain(o)]));
}
// One short line for the card picture.
export function benefit(o) {
  const cap = o.max_discount_inr ? `₹${o.max_discount_inr}` : null;
  if (o.type === 'bogo') return `Buy 1 get 1${cap ? `, up to ${cap}` : ''}`;
  if (o.type === 'percent') return `${o.percent}% off${cap ? `, up to ${cap}` : ''}`;
  if (o.type === 'free_tickets') return `Free tickets, up to ${cap}`;
  if (o.type === 'voucher') return `${cap} ticket voucher`;
  return `Up to ${cap} off${o.cap_scope === 'one time' ? ', once' : ''}`;
}
export const liveOffers = (offers, today) => offers.filter(o => o.type !== 'flat_fnb' && !(o.valid_until && o.valid_until < today));

// Mixed prices: one-ticket offers count against the cheapest ticket.
function saving(o, prices) {
  const cap = o.max_discount_inr;
  const sorted = [...prices].sort((a, b) => a - b);
  const sum = list => round(list.reduce((t, p) => t + p, 0));
  if (o.type === 'percent' && o.percent) return Math.min(percent(sum(sorted), o.percent), cap ?? Infinity);
  if (cap == null) return null;
  if (o.type === 'bogo' || o.type === 'voucher') return Math.min(sorted[0], cap);
  if (o.type === 'flat' || o.type === 'free_tickets') return Math.min(cap, sum(sorted.slice(0, o.max_tickets ?? sorted.length)));
  return null;
}

export function judge(o, { platform, prices, date, today }) {
  const no = reason => ({ offer: o, saving: null, reason });
  if (o.platform !== platform) return no(`Only on ${platformName(o.platform)}`);
  if (o.valid_from && o.valid_from > today) return no(`Starts ${o.valid_from}`);
  if (o.valid_until && date > o.valid_until) return no(`Ends ${o.valid_until}, before this show`);
  if (o.days && !o.days.includes(DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()])) return no(`Only on ${o.days.join(', ')}`);
  const need = o.min_tickets ?? (o.type === 'bogo' ? 2 : 1);
  if (prices.length < need) return no(`Needs ${need} tickets`);
  const s = saving(o, prices);
  return s > 0 ? { offer: o, saving: round(s), reason: null } : no('The saving is not published');
}

export function bestOffer(offers, ctx) {
  const rows = offers.map(o => judge(o, ctx));
  const best = rows.reduce((a, b) => (b.saving > (a?.saving ?? 0) ? b : a), null);
  for (const r of rows) if (r !== best && r.saving) r.reason = `Saves less than ${best.offer.instrument} (one offer per booking)`;
  return { best, rows };
}

// items: [{ label, price, count, tax? }]. fee is what the user typed from checkout, or null. It is never guessed.
export function quote({ items, fee = null, offers, platform, date, today, names = offerNames(offers) }) {
  const tickets = items.map(i => {
    const slab = gstSplit(i.price);
    const published = i.tax == null ? null : round(i.tax);
    return { ...i, slab, published, gst: published ?? slab?.gst ?? null };
  });
  const prices = items.flatMap(i => Array(i.count).fill(i.price));
  const publishedFee = items.length && items.every(i => Number.isFinite(i.fee)) ? round(items.reduce((s, i) => s + i.fee * i.count, 0)) : null;
  const feeSource = fee !== null ? 'typed' : publishedFee !== null ? 'published' : null;
  const feeAmount = fee !== null ? fee : publishedFee;
  const { best, rows } = bestOffer(offers, { platform, prices, date, today });
  const gstLines = new Map();
  const lines = tickets.map(t => {
    if (t.gst === null) return { label: `${t.count} x ${t.label}, GST included`, amount: t.price * t.count, note: 'No GST slab produces this price, so the split is unknown' };
    const label = t.published === null ? `GST at ${t.slab.rate}%` : 'GST on tickets';
    const line = gstLines.get(label) ?? { label, amount: 0,
      note: t.published === null ? `Our split: price x ${t.slab.rate} / ${100 + t.slab.rate} per ticket` : 'CGST and SGST as the cinema reports them' };
    line.amount = round(line.amount + t.gst * t.count);
    gstLines.set(label, line);
    return { label: `${t.count} x ${t.label} before GST`, amount: round(t.price - t.gst) * t.count };
  });
  lines.push(...gstLines.values());
  if (feeAmount !== null) lines.push({
    label: feeSource === 'published' ? 'Convenience fee, including GST' : 'Booking fee, including its GST', amount: feeAmount,
    note: feeSource === 'published' ? 'Published per ticket by the cinema' : 'The figure you typed from checkout',
  });
  if (best) lines.push({ label: `${names.get(best.offer.id)} offer`, amount: -best.saving, note: 'If you qualify' });
  const slip = bill(lines);
  const total = list => round(list.reduce((s, t) => s + t, 0));
  return {
    slip, final: feeSource !== null, total_label: feeSource !== null ? 'You pay' : "Before the app's booking fee",
    fee_source: feeSource, published_fee: publishedFee,
    ticket_incl_gst: total(prices), ticket_excl_gst: tickets.some(t => t.gst === null) ? null : total(tickets.map(t => round(t.price - t.gst) * t.count)),
    offers: rows.map(r => ({ id: r.offer.id, name: names.get(r.offer.id), applied: r === best, saving: r.saving,
      reason: r.reason, condition: r.offer.spend_condition, note: r.offer.notes, source_url: r.offer.source_url, checked_on: r.offer.checked_on, basis: r.offer.basis })),
  };
}
