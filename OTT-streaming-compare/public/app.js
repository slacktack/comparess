import { $, api, run, esc, link, rupees, source, billSlip, notice, badge } from '/shared/ui.js';
import { readState, writeState } from './state.js';
import { buyList, shortRupees, per } from './answer.js';

const form = $('#settings'), out = $('#out'), input = $('#title'), menu = $('#q-titles'), hint = $('#hint');
const titles = new Map(), sports = new Set(), services = new Set();
const info = new Map();
const STORE = 'ott-search', MAX = 24;
const FIELDS = ['screens', 'res', 'ads', 'maxmonths', 'network', 'recharge', 'every', 'card'];
const UNKNOWN = "We don't know who streams this";
let opts, last;

const names = list => new Intl.ListFormat('en-IN', { type: 'conjunction' }).format(list);
const quality = r => (r === 2160 ? '4K' : r ? `${r}p` : 'Not stated');
const screensText = n => (n ? `${n} screen${n > 1 ? 's' : ''}` : 'screens not stated');
const adsText = a => (a == null ? 'ads not stated' : a ? 'has ads' : 'no ads');
const tvText = t => (t == null ? 'TV support not stated' : t ? 'works on TV' : 'phone or tablet only');
const renewal = a => (a == null ? 'Not stated' : a ? 'On' : 'Off');
const serviceName = id => opts.services.find(s => s.id === id)?.name ?? id;
const competition = id => opts.competitions.find(c => c.id === id);
const chip = name => `<span>${badge(name)}${esc(name)}</span>`;
const kindName = t => ({ film: 'Film', series: 'Series', serial: 'TV serial' })[t] ?? 'Title';
const about = t => [t.year, kindName(t.type), t.lang].filter(Boolean).join(', ');

// Where there is no picture: a poster-shaped card, coloured from the title.
const tile = (name, sub = '') => `<span class="art tile" style="--hue:${[...name].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 360, 7)}" role="img" aria-label="${esc(name)}"><b aria-hidden="true">${esc(name)}</b><small aria-hidden="true">${esc(sub)}</small></span>`;
const art = (name, url, sub) => (/^https:\/\//.test(url ?? '')
  ? `<img class="art" src="${esc(url)}" alt="${esc(name)}" data-sub="${esc(sub ?? '')}" width="160" height="90" loading="lazy" referrerpolicy="no-referrer">`
  : tile(name, sub));
document.addEventListener('error', ({ target }) => {
  if (target.matches?.('img.art')) target.outerHTML = tile(target.alt, target.dataset.sub);
}, true);

const imageOf = t => info.get(t.key)?.image ?? t.image;
const poster = t => art(t.name, imageOf(t), t.year);
// A trailer's picture plays on click, from YouTube's privacy-enhanced player.
const player = t => {
  const id = info.get(t.key)?.video;
  return id ? `<button type="button" class="play" data-video="${esc(id)}" aria-label="Play the trailer of ${esc(t.name)}">${poster(t)}<span>Play trailer</span></button>` : poster(t);
};
document.addEventListener('click', ({ target }) => {
  const b = target.closest('.play');
  if (b) b.outerHTML = `<iframe class="art" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(b.dataset.video)}?autoplay=1" title="Trailer" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
});

// Pictures and facts arrive after the cards are on screen.
async function enrich(list, redraw) {
  const keys = list.map(t => t.key).filter(k => !info.has(k)).slice(0, MAX);
  if (!keys.length) return;
  for (const k of keys) info.set(k, {});
  try {
    for (const d of (await api('ott/details', { keys: keys.join(',') })).results) info.set(d.key, d);
    redraw();
  } catch { for (const k of keys) info.delete(k); }
}

function factRows(t) {
  const f = info.get(t.key)?.facts ?? {}, credit = info.get(t.key)?.credit;
  const rows = [
    ['Running time', f.minutes && `${f.minutes} minutes`], ['Seasons', f.seasons], ['Genre', f.genres && names(f.genres)],
    ['Director', f.director && names(f.director)], ['Cast includes', f.cast && names(f.cast)], ['Age rating', f.rating],
    ['Channel', f.network], ['In the same series', f.related && names(f.related)],
  ].filter(([, v]) => v).map(([k, v]) => `<small><b>${k}:</b> ${esc(v)}</small>`);
  const where = t.listings.map(l => `<small>${esc(l.how)}. ${link(l.url, `Open on ${l.name}`)}</small>`);
  if (!t.listings.length) where.push(`<small>${UNKNOWN}. ${link(t.source, 'Source')}</small>`);
  return [...rows, ...where, credit ? `<small>${link(credit.url, credit.text)}</small>` : ''].join('');
}

const logos = t => `<span class="logos">${t.listings.length ? t.listings.map(l => chip(l.name)).join('') : UNKNOWN}</span>`;
const remove = (kind, id, name) => `<button type="button" class="quiet small" data-kind="${kind}" data-remove="${esc(id)}" aria-label="Remove ${esc(name)}">Remove</button>`;

const titleCard = t => `<li>${player(t)}<div class="body"><b>${esc(t.name)}</b><small>${esc([t.year, kindName(t.type)].filter(Boolean).join(', '))}</small>${logos(t)}
  <details data-key="${esc(t.key)}"><summary>More about it</summary><small>${esc(t.lang ?? '')}</small>${factRows(t)}</details></div>${remove('title', t.key, t.name)}</li>`;

const plainCard = (kind, id, name, sub, list) => `<li>${tile(name)}<div class="body"><b>${esc(name)}</b><small>${esc(sub)}</small>
  <span class="logos">${list}</span></div>${remove(kind, id, name)}</li>`;

const size = () => titles.size + sports.size + services.size;

function chips() {
  const open = new Set([...document.querySelectorAll('#chips details[open]')].map(d => d.dataset.key));
  $('#chips').innerHTML = [...titles.values()].map(titleCard).join('')
    + [...sports].map(id => { const c = competition(id); return plainCard('sport', id, c.name, `Sport, ${c.sport}`, c.platforms.length ? c.platforms.map(chip).join('') : UNKNOWN); }).join('')
    + [...services].map(id => plainCard('service', id, serviceName(id), 'Whole service', chip(serviceName(id)))).join('');
  for (const d of document.querySelectorAll('#chips details')) d.open = open.has(d.dataset.key);
  $('#count').textContent = `${size()} in your list`;
  $('#listbar').hidden = !size();
  $('#browse').hidden = !!size();
  $('.lede').hidden = !!size();
  $('#title-label').textContent = size() ? 'Add another film, series, serial or sport' : 'Search films, series, serials or sports';
  input.placeholder = size() ? 'Type a name' : 'Try Dangal, Anupamaa or cricket';
  for (const el of document.querySelectorAll('#services input')) el.checked = services.has(el.value);
}

function changed() {
  chips();
  save();
  clearTimeout(changed.timer);
  changed.timer = setTimeout(compare, 250);
}

function add(kind, value) {
  const has = kind === 'title' ? titles.has(value.key) : (kind === 'sport' ? sports : services).has(value);
  const name = kind === 'title' ? value.name : kind === 'sport' ? competition(value).name : serviceName(value);
  if (!has && size() >= MAX) { hint.textContent = `${MAX} is the most. Remove something first.`; chips(); return; }
  if (kind === 'title') titles.set(value.key, value);
  else (kind === 'sport' ? sports : services).add(value);
  hint.textContent = `${has ? 'Already in your list:' : 'Added'} ${name}.`;
  changed();
  // Redraw the answer too, so its cards get the pictures.
  if (kind === 'title') enrich([value], () => { chips(); draw(); });
}

$('#chips').onclick = ({ target }) => {
  const { remove: id, kind } = target.dataset;
  if (!id) return;
  ({ title: titles, sport: sports, service: services })[kind].delete(id);
  changed();
  input.focus();
};
$('#clear').onclick = () => { titles.clear(); sports.clear(); services.clear(); hint.textContent = 'List cleared.'; changed(); input.focus(); };
$('#services').onchange = ({ target }) => {
  if (target.checked) add('service', target.value);
  else { services.delete(target.value); changed(); }
};

// Suggestions, grouped by kind.
let active = -1, timer, latest = 0, found = [];
const rows = () => [...menu.querySelectorAll('[role=option]')];
const close = () => { menu.hidden = true; active = -1; latest++; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
const move = step => {
  active = (active + step + found.length) % found.length;
  rows().forEach((li, i) => li.setAttribute('aria-selected', i === active));
  rows()[active].scrollIntoView({ block: 'nearest' });
  input.setAttribute('aria-activedescendant', `t-${active}`);
};
function pick(i) {
  const item = found[i];
  if (!item) return;
  input.value = '';
  close();
  if (item.sport) add('sport', item.sport.id);
  else add('title', item.title);
  input.focus();
}
// Rows stay in the order the search ranked them.
function suggest() {
  menu.innerHTML = found.map((x, i) => `<li id="t-${i}" data-i="${i}" class="option-row" role="option" aria-selected="false">${x.sport
    ? `${tile(x.sport.name)}<span><b>${esc(x.sport.name)}</b><small>${esc(x.sport.via ? `Sport, ${x.sport.via} plays in this` : x.sport.priced ? `Sport, ${x.sport.sport}` : x.sport.note)}</small></span>`
    : `${poster(x.title)}<span><b>${esc(x.title.name)}</b><small>${esc([kindName(x.title.type), x.title.year, x.title.lang].filter(Boolean).join(', '))}. ${x.title.listings.length ? x.title.listings.map(l => chip(l.name)).join(' ') : UNKNOWN}</small></span>`}</li>`).join('');
}
input.oninput = () => {
  clearTimeout(timer);
  close();
  const mine = latest, q = input.value.trim();
  if (q.length < 2) { hint.textContent = ''; return; }
  timer = setTimeout(async () => {
    let r;
    try { r = await api('ott/titles', { q }); } catch (err) { hint.textContent = err.message; return; }
    if (mine !== latest) return;
    // A tournament or team typed by name comes first; otherwise titles lead.
    const sportRows = r.sports.map(sport => ({ sport }));
    const titleRows = r.results.map(title => ({ title }));
    const all = r.sports.length && !r.results.some(t => t.listings.length) ? [...sportRows, ...titleRows] : [...titleRows, ...sportRows];
    found = all;
    hint.textContent = all.length ? `${all.length} match${all.length > 1 ? 'es' : ''}.` : `Nothing by that name in what we could read. Not read: ${names(opts.unread.map(u => u.name))}.`;
    if (!all.length || document.activeElement !== input) return;
    const show = () => { suggest(); menu.hidden = false; input.setAttribute('aria-expanded', 'true'); };
    show();
    enrich(r.results.filter(t => !t.image), () => { if (mine === latest && active < 0) show(); });
  }, 200);
};
input.onkeydown = e => {
  if (e.key === 'Enter') e.preventDefault();
  if (menu.hidden) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(active < 0 ? 0 : -1); }
  else if (e.key === 'Escape') close();
  else if (e.key === 'Enter') pick(Math.max(active, 0));
};
input.onblur = close;
menu.onmousedown = e => e.preventDefault();
menu.onclick = e => { const li = e.target.closest('[role=option]'); if (li) pick(Number(li.dataset.i)); };

// The buy list.
const titleOf = need => titles.get(last.r.items.find(i => i.label === need)?.key);
const picture = need => (titleOf(need) ? poster(titleOf(need)) : tile(need));

const buyCard = line => {
  const url = line.needs.map(n => titleOf(n)?.listings.find(l => l.name === line.provider)?.url).find(Boolean) ?? line.source_url;
  return `<div class="buy${line.maybe ? ' maybe' : ''}"><div class="pics">${line.needs.map(picture).join('')}</div>
    <div><p>${badge(line.provider)}${line.sentences.map(esc).join(' ')}</p>
    ${line.warnings.map(w => `<p><small>${esc(w)}</small></p>`).join('')}
    <a class="go" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open ${esc(line.provider)}</a></div></div>`;
};

const uncovered = r => r.unavailable.map(x => {
  const more = /telecom packs/.test(x.reason) && !form.elements.network.value ? '. Give your mobile network under More options to see packs' : '';
  return `<p class="notice notice-warn">${esc(x.name)}: not covered. ${esc(x.reason)}${more}. ${x.url ? link(x.url, 'Source') : ''}</p>`;
}).join('');

const bills = o => `${billSlip(o.today, 'Paid today')}${billSlip(o.monthly, 'Monthly equivalent')}${billSlip(o.year, 'Total over 12 months')}
  ${o.cashbackLater ? `<small>Includes ${rupees(o.cashbackLater)} card cashback that arrives later, not off today's payment.</small>` : ''}<small>${esc(o.tax)}.</small>`;

const answer = buy => `<section class="answer" aria-labelledby="buy-h"><h2 id="buy-h">What to buy</h2>${buy.lines.map(buyCard).join('')}
  <div class="total"><p>${buy.lines.length === 2 ? 'Both together' : 'In total'}: <b>${shortRupees(buy.monthly)}</b> a month${buy.estimated ? ', our estimate' : ''}. Today: <b>${shortRupees(buy.today)}</b>.</p></div>
  <details><summary>Itemised bill and price sources</summary>${bills(buy.option)}${buy.option.items.map(i => `<small>${esc(i.name)}: ${source(i)}</small>`).join('')}</details></section>`;

// Alternatives, each named by the reason to pick it.
const planSet = o => o.items.map(i => i.name).sort().join();
function alternatives(buy, extra) {
  const seen = new Set([planSet(buy.option)]);
  const cards = extra.filter(([, o]) => o && !seen.has(planSet(o)) && seen.add(planSet(o))).slice(0, 3).map(([reason, o]) => {
    const diff = o.monthly.total - buy.monthly;
    const lost = buy.needs.filter(n => !o.items.some(i => i.covers.some(c => c.need === n)));
    return `<div class="alt"><h3><span>${esc(reason)}</span><span>${Math.abs(diff) < 0.005 ? 'same price' : `${shortRupees(Math.abs(diff))} a month ${diff > 0 ? 'more' : 'less'}`}</span></h3>
      <p>${o.items.map(i => `${badge(i.provider)}${esc(i.name)}, ${shortRupees(i.price)} ${esc(per(i.billing))}`).join('<br>')}</p>
      <small>${shortRupees(o.monthly.total)} a month, ${shortRupees(o.today.total)} today.${lost.length ? ` Does not cover ${esc(names(lost))}.` : ''}${o.unknowns.length ? ' Not all of it is confirmed.' : ''}</small></div>`;
  });
  return cards.length ? `<h2>Or, for a reason</h2>${cards.join('')}` : '';
}

const MARK = { yes: ['✓', 'Yes'], check: ['?', 'Check first'], no: ['✕', 'No'] };
function matrix(r) {
  const shown = r.items.filter(i => Object.keys(i.platforms).length);
  const columns = [...new Set(shown.flatMap(i => Object.keys(i.platforms)))];
  return `<h3>Which service has what</h3><div class="scroll"><table class="grid matrix"><thead><tr><th scope="col">Your list</th>${columns.map(s => `<th scope="col">${badge(serviceName(s))}<small>${esc(serviceName(s))}</small></th>`).join('')}</tr></thead><tbody>${
    shown.map(i => `<tr><th scope="row">${esc(i.label)}</th>${columns.map(s => {
      const [mark, word] = MARK[i.platforms[s] ?? 'no'];
      return `<td><span aria-hidden="true">${mark}</span><span class="sr">${word}</span></td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div><small>A tick means the service lists it. A question mark means a public database says so, but not for India.</small>`;
}

const optionName = o => names(o.items.map(i => `${i.name}, ${i.billing}`));

// Distinct plan sets that cover something.
const columnsOf = r => [r.answer, ...r.confirmed, ...r.check, r.direct].filter(o => o?.items.some(i => i.covers.length))
  .filter((o, i, all) => all.findIndex(x => optionName(x) === optionName(o)) === i);

function table(r, cols, shown) {
  const show = cols.filter((_, i) => shown.has(i));
  // A row that says nothing about any of them is left out.
  const row = (head, cell) => {
    const cells = show.map(cell);
    return cells.every(c => c === '') ? '' : `<tr><th scope="row">${esc(head)}</th>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  };
  const cover = need => o => {
    const i = o.items.find(x => x.covers.some(c => c.need === need));
    if (!i) return '';
    const c = i.covers.find(x => x.need === need);
    return `<b>${esc(i.name)}</b><br>${esc([c.screens && screensText(c.screens), c.res && quality(c.res), c.ads != null && adsText(c.ads), c.tv != null && tvText(c.tv)].filter(Boolean).join(', '))}${
      c.unstated.length ? `<small>Not stated: ${esc(names(c.unstated))}</small>` : ''}`;
  };
  return `<div class="scroll"><table class="grid"><thead><tr><th scope="col">Compare</th>${show.map(o => `<th scope="col">${esc(optionName(o))}</th>`).join('')}</tr></thead><tbody>
    ${row('A month', o => `${rupees(o.monthly.total)}${o.monthlyBasis === 'estimated' ? '<small>our estimate</small>' : ''}`)}
    ${row('Paid today', o => rupees(o.today.total))}
    ${row('Over 12 months', o => `${rupees(o.year.total)}${o.year.lines.map(l => `<small>${esc(l.label)}: ${esc(l.note)}</small>`).join('')}`)}
    ${r.needs.map(n => row(n, cover(n))).join('')}
    ${row('Auto-renewal', o => (o.items.every(i => i.autoRenew == null) ? '' : o.items.map(i => `${esc(i.name)}: ${renewal(i.autoRenew).toLowerCase()}`).join('<br>')))}
    ${row('Mobile data', o => esc(o.data.join('; ')))}
  </tbody></table></div>`;
}

function compareAll(r) {
  const cols = columnsOf(r);
  if (!last.shown) last.shown = new Set(cols.map((_, i) => i).slice(0, 2));
  Object.assign(last, { cols });
  return `<details id="all"><summary>Compare all plans</summary>${cols.length > 1 ? `<fieldset id="cols"><legend>Put up to 4 side by side</legend>${cols.map((o, i) =>
    `<label><input type="checkbox" data-col="${i}"${last.shown.has(i) ? ' checked' : ''}>${esc(optionName(o))}, ${shortRupees(o.monthly.total)} a month</label>`).join('')}</fieldset>` : ''}
    <div id="side">${table(r, cols, last.shown)}</div>${matrix(r)}</details>`;
}

function savings(r) {
  const parts = [];
  if (r.without.length) parts.push('<h2>What each one adds to the bill</h2><ul>', ...r.without.map(w => `<li>Without ${esc(w.label)} you would pay ${shortRupees(w.saving)} less a month.</li>`), '</ul>');
  if (r.fewer) parts.push('<h2>Most of your list for less</h2>', `<p class="notice">Leave out ${esc(names(r.fewer.without))} and pay ${shortRupees(r.fewer.monthly)} a month, ${shortRupees(r.fewer.saving)} less.</p>`);
  if (r.turns) parts.push('<h2>Watch in turn</h2>', `<p class="notice">Take one service at a time, a month each: ${shortRupees(r.turns.turn)} over 12 months instead of ${shortRupees(r.turns.together)} for all at once, ${shortRupees(r.turns.saving)} less.<small>${esc(r.turns.formula)}</small></p>`);
  return parts.join('');
}

// Draws the last answer again, keeping what was opened.
function draw() {
  if (!last) return;
  if (last.error) { out.innerHTML = notice(last.error, 'error'); return; }
  const { r, extra } = last;
  const open = [...out.querySelectorAll('details')].map(d => d.open);
  const buy = buyList(r, titles);
  const parts = (r.notes ?? []).map(n => notice(n, 'warn'));
  if (buy) parts.push(answer(buy));
  for (const f of r.free) parts.push(`<p class="notice">${esc(f.name)} is free on ${esc(f.where.replace(' (free)', ''))}. ${source(f)}</p>`);
  parts.push(uncovered(r));
  if (buy) parts.push(alternatives(buy, extra), savings(r), compareAll(r));
  out.innerHTML = parts.join('') || notice('Nothing matched. Loosen a setting and try again.');
  out.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; });
}

out.onchange = ({ target }) => {
  if (target.dataset.col == null) return;
  const { r, cols, shown } = last, i = Number(target.dataset.col);
  if (target.checked && shown.size >= 4) { target.checked = false; return; }
  shown[target.checked ? 'add' : 'delete'](i);
  $('#side').innerHTML = table(r, cols, shown);
};

// State in the address and in localStorage.
function state() {
  const data = new FormData(form);
  return {
    ...Object.fromEntries(FIELDS.map(k => [k, data.get(k)])), tv: data.get('tv') ?? '',
    services: [...services], sports: [...sports], titles: [...titles.keys()],
  };
}
function save() {
  const q = writeState(state());
  history.replaceState(null, '', q ? `?${q}` : location.pathname);
  try { localStorage.setItem(STORE, q); } catch { /* storage is off */ }
}

let asked = 0;
async function compare() {
  const s = state(), mine = ++asked;
  // A blank "every" with an amount means the usual 28 days, shown as the placeholder.
  if (s.recharge && !s.every) s.every = '28';
  if (!size()) { last = null; out.innerHTML = ''; return; }
  // Telecom packs only come into it once the user names their network.
  const params = { ...s, network: s.network || 'none', services: s.services.join(','), sports: s.sports.join(','), titles: s.titles.join(',') };
  if (!out.innerHTML) out.innerHTML = notice('Comparing plans');
  out.setAttribute('aria-busy', 'true');
  const ask = more => api('ott/compare', { ...params, ...more });
  const answerOf = r => r && buyList(r, titles)?.option;
  let next;
  try {
    const [r, tv, noAds] = await Promise.all([ask(), s.tv ? null : ask({ tv: 'yes' }).catch(() => null), s.ads === 'no' ? null : ask({ ads: 'no' }).catch(() => null)]);
    const pack = s.network ? [...r.confirmed, ...r.check].find(o => o.items.some(i => i.kind === 'base')) : null;
    next = { r, extra: [['Watch on a TV', answerOf(tv)], ['No ads', answerOf(noAds)], ['Comes with a recharge you would buy anyway', pack]] };
  } catch (err) { next = { error: err.message }; }
  // Only the newest answer is shown; earlier ones may arrive late.
  if (mine !== asked) return;
  last = next;
  draw();
  out.removeAttribute('aria-busy');
}
form.onsubmit = e => e.preventDefault();
form.onchange = e => { if (!e.target.closest('#services')) changed(); };

// Shelf of titles to start from.
let shelf = [], shelfSports = [];
const drawShelf = () => {
  $('#shelf').innerHTML = shelfSports.map(s => `<li>${tile(s.name)}<div class="body"><b>${esc(s.name)}</b><small>Cricket</small><span class="logos">${s.platforms.map(chip).join('')}</span>
    <button type="button" class="quiet" data-sport="${esc(s.id)}" aria-label="Add ${esc(s.name)}">Add</button></div></li>`).join('') + shelf.map((t, i) => `<li>${poster(t)}<div class="body"><b>${esc(t.name)}</b><small>${esc(about(t))}</small>${logos(t)}
    <button type="button" class="quiet" data-add="${i}" aria-label="Add ${esc(t.name)}">Add</button></div></li>`).join('')
    || '<li><div class="body">Nothing with a picture for that choice.</div></li>';
  $('#browse-h').textContent = $('#lang').value || $('#by-service').value ? 'Newest for that choice' : 'Or pick from these';
};
async function browse() {
  try { const r = await api('ott/browse', { lang: $('#lang').value, service: $('#by-service').value }); shelf = r.results; shelfSports = r.sports; drawShelf(); enrich(shelf.filter(t => !t.image), drawShelf); } catch (err) { $('#shelf').innerHTML = `<li>${notice(err.message, 'error')}</li>`; }
}
$('#lang').onchange = $('#by-service').onchange = browse;
$('#shelf').onclick = ({ target }) => {
  const { add: i, sport } = target.dataset;
  if (i == null && !sport) return;
  if (sport) add('sport', sport);
  else add('title', shelf[i]);
  input.focus();
};

// Plan browser.
const planRows = (list, caption) => (list.length ? `<h3>${caption}</h3><div class="scroll"><table class="grid"><thead><tr>${
  ['Plan', 'Price', 'For', 'A month', 'Screens', 'Quality', 'Ads', 'TV'].map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${list.map(p => `<tr>
  <th scope="row">${esc(p.name)}${p.addon ? '<small>add-on</small>' : ''}${p.data ? `<small>${esc(p.data)}</small>` : ''}${p.notes.map(n => `<small>${esc(n)}</small>`).join('')}${p.warnings.map(w => `<small>${esc(w)}</small>`).join('')}${source(p)}</th>
  <td>${rupees(p.price)}</td><td>${esc(p.billing)}</td><td>${rupees(p.monthly)}${p.formula ? `<small>${esc(p.formula)}</small>` : ''}</td>
  <td>${p.screens ?? 'Not stated'}</td><td>${quality(p.res)}</td><td>${p.ads == null ? 'Not stated' : p.ads ? 'Yes' : 'No'}</td><td>${p.tv == null ? 'Not stated' : p.tv ? 'Yes' : 'No'}</td></tr>`).join('')}</tbody></table></div>` : '');

$('#planform').onsubmit = e => e.preventDefault();
$('#service').onchange = ({ target }) => {
  if (!target.value) { $('#plans').innerHTML = ''; return; }
  run($('#plans'), 'Reading plans', async () => {
    const r = await api('ott/plans', { service: target.value });
    return r.notes.map(n => notice(n, 'warn')).join('') + planRows(r.direct, `${esc(r.name)} sold directly`) + planRows(r.packs, `Telecom packs that include ${esc(r.name)}`)
      || notice(`We have no price for ${r.name}, directly or inside a pack.`, 'warn');
  });
};

const AVAIL = { packs: 'only inside telecom packs', none: 'no price available' };
const option = (value, text) => `<option value="${esc(value)}">${esc(text)}</option>`;

try {
  opts = await api('ott/options');
  $('#services').insertAdjacentHTML('beforeend', opts.services.map(s => `<label><input type="checkbox" value="${esc(s.id)}">${badge(s.name)}${esc(s.name)}${AVAIL[s.availability] ? ` <small>${AVAIL[s.availability]}</small>` : ''}</label>`).join(''));
  $('#card').insertAdjacentHTML('beforeend', opts.cards.map(c => option(c.id, c.name)).join(''));
  for (const id of ['#service', '#by-service']) $(id).insertAdjacentHTML('beforeend', opts.services.map(s => option(s.id, s.name)).join(''));
  $('#lang').insertAdjacentHTML('beforeend', opts.languages.map(l => option(l, l)).join(''));

  let saved = '';
  try { saved = localStorage.getItem(STORE) ?? ''; } catch { /* storage is off */ }
  const s = readState(location.search.slice(1) || saved, { services: opts.services.map(x => x.id), competitions: opts.competitions.map(x => x.id), cards: opts.cards.map(x => x.id) });
  // An old link may say "none", which is now the same as not saying.
  if (s.network === 'none') s.network = '';
  for (const k of FIELDS) form.elements[k].value = s[k];
  form.elements.tv.checked = s.tv === 'yes';
  if (s.recharge || s.card || s.network || s.maxmonths !== '12') $('#more').open = true;
  for (const id of s.services) services.add(id);
  for (const id of s.sports) sports.add(id);
  if (s.titles.length) for (const t of (await api('ott/titles', { keys: s.titles.join(',') })).results) titles.set(t.key, t);
  chips();
  if (size()) { save(); compare(); enrich([...titles.values()], () => { chips(); draw(); }); }
  await browse();
} catch (err) { out.innerHTML = notice(err.message, 'error'); }
