// Turns a compare result into one buy list with one total. No DOM, so it is tested.
export const shortRupees = n => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const per = billing => (billing === '12 months' ? 'a year' : billing === '1 month' ? 'a month' : `for ${billing}`);
const names = list => new Intl.ListFormat('en-IN', { type: 'conjunction' }).format(list);

const traits = covers => [
  covers.some(c => c.tv === false) && 'phone or tablet only',
  covers.some(c => c.ads) ? 'has ads' : covers.every(c => c.ads === false) && 'no ads',
].filter(Boolean).join(', ');

// `titles` maps a title's key to what search returned, for names and listing bases.
export function buyList(r, titles = new Map()) {
  const sure = r.confirmed[0];
  const covered = o => new Set(o.items.flatMap(i => i.covers.map(c => c.need)));
  // Something confirmed covers leave out may still be coverable, unconfirmed.
  const full = r.check[0] && (!sure || covered(r.check[0]).size > covered(sure).size) ? r.check[0] : sure ?? r.check[0];
  if (!full) return null;
  const item = need => r.items.find(i => i.label === need);
  const title = need => titles.get(item(need)?.key);
  const nameOf = need => title(need)?.name ?? need;
  const confirmed = new Set(sure ? [...covered(sure)] : []);
  const lines = full.items.filter(i => i.covers.length).map(i => {
    const needs = i.covers.map(c => c.need);
    const sold = needs.filter(n => confirmed.has(n)), doubt = needs.filter(n => !confirmed.has(n));
    const trait = traits(i.covers);
    const price = `${shortRupees(i.price)} ${per(i.billing)}${i.billing === '1 month' ? '' : ` (${shortRupees(i.monthly)} a month)`}`;
    const about = trait ? ` ${trait[0].toUpperCase()}${trait.slice(1)}.` : '';
    let sentences;
    if (sold.length) {
      sentences = [`Buy ${i.name}, ${price}.`, `It has ${names(sold.map(nameOf))}.${about}`];
      for (const n of doubt) sentences.push(`Check that ${nameOf(n)} plays on it in India before you count on it.`);
    } else {
      sentences = doubt.map(n => {
        const listing = title(n)?.listings.find(l => l.name === i.provider);
        return `${nameOf(n)} ${!listing ? `may be on ${i.provider}` : listing.basis === 'page' ? `has a page on ${i.provider}` : `is linked to ${i.provider} by a public database`}. Open it to check it plays in India.`;
      });
      sentences.push(`If it does, add ${i.name} at ${price}.${about}`);
    }
    return { name: i.name, provider: i.provider, needs, maybe: !sold.length, sentences, warnings: i.warnings ?? [], source_url: i.source_url };
  }).sort((a, b) => a.maybe - b.maybe);
  return { lines, monthly: full.monthly.total, today: full.today.total, estimated: full.monthlyBasis === 'estimated', needs: [...covered(full)], option: full };
}
