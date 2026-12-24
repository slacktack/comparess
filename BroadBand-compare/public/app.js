import { $, api, run, esc, link, logo, badge, rupees, source, billSlip, notice } from '/shared/ui.js';
import { FIELDS, clean, fromQuery, toQuery, speedFor } from './state.js';

const form = $('#ask'), out = $('#out'), box = $('#providers'), tray = $('#tray'), dialog = $('#compare');
const input = $('#q');
const KEY = 'broadband';

let saved = {};
try { saved = clean(JSON.parse(localStorage.getItem(KEY))); } catch { /* storage off or damaged */ }
const state = fromQuery(location.search) ?? clean(saved);
let where = state.pin ?? '', last = null, turn = 0;

function remember() {
  countFilters();
  history.replaceState(null, '', `?${toQuery(state)}`);
  try { localStorage.setItem(KEY, JSON.stringify(clean(state))); } catch { /* storage off */ }
}

const both = (it, get, low) => (it.low
  ? `${rupees(low)} if GST is included, ${rupees(get)} if 18% is extra` : rupees(get));
const stated = v => (v == null ? 'Not stated' : v);
const money = v => (v == null ? 'Not stated' : rupees(v));

const slug = v => String(v).replace(/[^a-z0-9]+/gi, '-').toLowerCase();
// Falls back to the parent brand's logo; the name is always printed beside it.
const brand = name => logo(name) || logo(name.replace(/ (Play Fiber|Fibernet|AirFiber|Fiber|Broadband)$/, '')) || badge(name);
const appList = apps => apps.map(a => `<span class="app">${logo(a.replace(/ (Basic|Premium|Lite)$/, ''))}${esc(a)}</span>`).join('');
const tick = it => `<label class="tick"><input type="checkbox" data-pick="${esc(it.id)}"${state.picked.includes(it.id) ? ' checked' : ''}>Compare plans</label>`;

function chips(it) {
  const chip = text => `<span class="chip">${esc(text)}</span>`;
  return [
    it.data !== 'Not stated' && chip(it.cap ? it.data : 'Unlimited data'),
    it.calls && chip(it.calls),
    it.features.router.state !== 'unknown' && chip(it.features.router.state === 'yes' ? 'Free router' : 'No free router on monthly plans'),
    it.apps.length ? appList(it.apps) : it.ott && chip(it.ott),
    chip(it.term === '1 month' ? 'Paid monthly' : `${it.term} paid ahead`),
  ].filter(Boolean).join('');
}

const card = it => `<li class="plan${it.best ? ' best' : ''}" id="c-${slug(it.id)}" tabindex="-1">
  <h3>${esc(it.plan)}</h3>
  <p class="price"><b>${rupees(it.monthly.total)}</b> a month${it.best ? `, ${esc(it.best.charAt(0).toLowerCase() + it.best.slice(1))}` : ''}</p>
  <p class="speed">${esc(it.speed)} <span>Mbps</span></p>
  <p class="chips">${chips(it)}</p>
  <p class="pay"><span><small>You pay today</small><b>${rupees(it.today.total)}</b></span><span><small>Then every ${esc(it.term.replace(/^1 /, ''))}</small><b>${rupees(it.regular.total)}</b></span></p>
  ${it.from ? `<small><strong>${esc(it.from)}</strong></small>` : ''}
  ${it.eligibility ? `<small><strong>${esc(it.eligibility)}</strong></small>` : ''}
  ${it.low ? `<small>GST not stated: ${rupees(it.low.monthly)} a month if included, ${rupees(it.monthly.total)} if 18% is extra</small>` : ''}
  <p class="acts">${tick(it)}${link(it.page, `Check your address at ${it.provider}`)}</p>
  <details><summary>Itemised bill</summary>
    ${billSlip(it.today, 'Cash today')}
    ${it.low ? `<small>If GST is included, cash today is ${rupees(it.low.today)}.</small>` : ''}
    ${billSlip(it.regular, `Regular bill, every ${it.term}`)}
    ${billSlip(it.monthly, 'Cost a month')}
    <small>Over 1 year ${rupees(it.year.total)}. Over 2 years ${rupees(it.two.total)}. ${rupees(it.perMbps)} per Mbps a month.</small>
    ${it.leftOut.length ? `<small>Not stated, so not in these totals: ${esc(it.leftOut.join(', '))}.</small>` : ''}
    ${it.notes.map(n => `<small>${esc(n)}</small>`).join('')}
    ${source(it)}</details></li>`;

// One card a speed; other ways to buy that speed sit under it.
function group([provider, plans]) {
  const speeds = new Map();
  for (const it of plans) speeds.set(it.speed, [...(speeds.get(it.speed) ?? []), it]);
  const blocks = [...speeds].map(([speed, [first, ...rest]]) => `<div><ul class="plans">${card(first)}</ul>${rest.length
    ? `<details class="more"><summary>${rest.length} more ${rest.length > 1 ? 'ways' : 'way'} to get ${esc(speed)} Mbps</summary><ul class="plans">${rest.map(card).join('')}</ul></details>` : ''}</div>`);
  const where = [...new Set(plans.map(it => it.coverage))];
  return `<section id="p-${slug(provider)}" tabindex="-1"><h2>${brand(provider)}${esc(provider)}</h2><small>${esc(where.join('. '))}</small>
    <div class="deck">${blocks.slice(0, 3).join('')}</div>${blocks.length > 3
    ? `<details class="more"><summary>${blocks.length - 3} more speeds from ${esc(provider)}</summary><div class="deck">${blocks.slice(3).join('')}</div></details>` : ''}</section>`;
}

const SIGN = { yes: ['✓', 'Yes'], no: ['✕', 'No'] };
function cell(key, c, column) {
  if (!SIGN[c.state]) return `<span class="${c.state}">${esc(c.text)}</span>`;
  const [sign, word] = SIGN[c.state];
  const it = key === 'streaming' && last.plans.find(p => p.id === column.id);
  const extra = it && it.apps.length ? appList(it.apps) : c.text === word ? '' : esc(c.text);
  return `<span class="sign ${c.state}" aria-hidden="true">${sign}</span><span class="sr">${word}. </span>${extra}`;
}

const points = list => (list.length ? `<ul>${list.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : '<span class="unknown">Nothing stated</span>');

function compareTable({ rows, columns }) {
  if (!columns.length) return '';
  const head = c => `<th scope="col"${c.id ? '' : ' class="nop"'}>
    <span class="mark">${brand(c.provider)}</span>${c.id ? `<button type="button" class="name" data-go="p-${slug(c.provider)}">${esc(c.provider)}</button>` : `<span class="name">${esc(c.provider)}</span>`}
    ${c.id ? `<small class="plan-name">${esc(c.plan)}</small><b class="cost${c.labels.some(l => l.top) ? ' low' : ''}">${rupees(c.monthly)}</b><small>a month</small>
      ${c.from ? `<strong class="flag">${esc(c.from)}</strong>` : ''}
      ${c.labels.map(l => `<button type="button" class="badge${l.top ? ' top' : ''}" data-go="c-${slug(l.id)}">${esc(l.text)}</button>`).join('')}
      ${tick(c)}`
    : `<strong class="flag">No full price</strong>${c.from ? `<small>${esc(c.from)}</small>` : ''}<small>${esc(c.reason)}.</small><small>${link(c.url, `Open ${c.provider}`)}</small>`}</th>`;
  const body = [
    ['good', 'Good', c => points(c.good)], ['watch', 'Watch out', c => points(c.watch)],
  ].map(([key, label, draw]) => `<tr class="${key}"><th scope="row">${label}</th>${columns.map(c => `<td>${c.id ? draw(c) : ''}</td>`).join('')}</tr>`)
    .concat(rows.map(r => `<tr${r.same ? ' class="same"' : ''}><th scope="row">${r.label}</th>${columns.map(c => `<td>${cell(r.key, c.cells[r.key], c)}</td>`).join('')}</tr>`));
  return `<h2 id="side">Cheapest plan from each provider</h2>
    <label class="tick"><input type="checkbox" id="diff">Show only the differences</label>
    <div class="scroll vs" tabindex="0" role="region" aria-labelledby="side"><table><thead><tr><th scope="col"><span class="sr">What you get</span></th>${columns.map(head).join('')}</tr></thead>
    <tbody>${body.join('')}</tbody></table></div>
    <details><summary>How the labels are worked out</summary><small>Monthly price is the bill plus installation, divided by the months paid for; where GST is not stated, 18% is added. Lowest monthly price is the first column, and the label says what is not stated. Lowest with every fee stated shows only when within 25% of it. Lowest cost over a year counts one-off fees once. Fastest for the money (cost per Mbps) and Cheapest with streaming need GST and installation stated. Third-party and rural prices never get a label.</small></details>`;
}

function results(r) {
  const groups = new Map();
  for (const it of r.plans) groups.set(it.provider, [...(groups.get(it.provider) ?? []), it]);
  const at = [r.place.city, r.place.pincode].filter(Boolean).join(' ') || r.place.label;
  const parts = [`<p>${r.plans.length} ${r.plans.length === 1 ? 'plan is' : 'plans are'} priced for ${esc(at)}. These are provider tariffs: a state or national listing is not a check of your address.</p>`, ...r.notes.map(n => notice(n, 'warn'))];
  if (!r.plans.length) parts.push(notice(r.total ? 'No plan matches these choices. Raise the budget, lower the speed or clear a filter.' : 'We have no checked plan for this place. Try the providers below.', 'warn'));
  parts.push(compareTable(r.table));
  if (r.plans.length) parts.push('<h2>All listed plans</h2><small>Monthly cost spreads installation over the first term. Deposits are only in cash today. GST is not added to installation fees. Offers are not deducted, so these are the prices after them.</small>', ...[...groups].map(group));
  if (r.startingAt.length) parts.push('<details class="more"><summary>Monthly figures without a full bill</summary><ul>',
    ...r.startingAt.map(s => `<li>${esc(s.provider)}, ${esc(s.plan)}: ${esc(s.speed)} Mbps, ${rupees(s.price)} a month${s.withGst ? ` plus 18% GST, so ${rupees(s.withGst)}` : ', GST not stated'}. ${
      s.from ? `<strong>${esc(s.from)}.</strong> ` : ''}${s.note ? `${esc(s.note)} ` : ''}${source(s)}</li>`), '</ul></details>');
  return parts.join('');
}

const ROWS = [
  ['Cash today', it => both(it, it.today.total, it.low?.today)],
  ['Regular bill', it => `${both(it, it.regular.total, it.low?.regular)}, every ${esc(it.term)}`],
  ['Cost a month', it => both(it, it.monthly.total, it.low?.monthly)],
  ['Cost over 1 year', it => both(it, it.year.total, it.low?.year)],
  ['Cost over 2 years', it => both(it, it.two.total, it.low?.two)],
  ['Refundable deposit', it => money(it.deposit)],
  ['Speed', it => `${esc(it.speed)} Mbps${it.handles ? `<small>${esc(it.handles)}</small>` : ''}`],
  ['Data limit', it => esc(it.data)],
  ['Full-speed hours the limit allows', it => esc(it.hours?.formula ?? 'No limit stated')],
  ['Speed after the limit', it => (it.after ? `${esc(it.after)} Mbps` : 'Not stated')],
  ['OTT', it => esc(it.ott ?? 'None listed')],
  ['Contract', it => `${esc(it.term)} paid ahead`],
  ['Prepaid or postpaid', it => esc(stated(it.connection))],
  ['Calls', it => esc(stated(it.calls))],
  ['Who can buy', it => esc(it.eligibility ?? 'No restriction stated')],
  ['Coverage', it => esc(it.coverage)],
  ['Not stated', it => esc(it.notStated.join(', ') || 'Nothing')],
  ['Source', it => `${it.from ? `${esc(it.from)}<br>` : ''}${source(it)}`],
];

function drawTray() {
  tray.hidden = !state.picked.length;
  $('#count').textContent = `${state.picked.length} of 4 plans ticked`;
  for (const c of out.querySelectorAll('[data-pick]')) {
    c.checked = state.picked.includes(c.dataset.pick);
    c.disabled = !c.checked && state.picked.length >= 4;
  }
}

function drawCompare() {
  const items = last?.picked ?? [];
  dialog.innerHTML = `<form method="dialog"><button autofocus>Close</button></form>
    ${items.length ? `<div class="scroll" tabindex="0"><table class="grid"><thead><tr><th scope="col">What you get</th>${
      items.map(it => `<th scope="col">${esc(it.provider)}<small>${esc(it.plan)}</small></th>`).join('')}</tr></thead><tbody>${
      ROWS.map(([name, cell]) => `<tr><th scope="row">${name}</th>${items.map(it => `<td>${cell(it)}</td>`).join('')}</tr>`).join('')
    }</tbody></table></div>` : notice('The ticked plans are not sold at this location. Clear the ticks and tick again.', 'warn')}`;
}

function drawProviders(names) {
  box.hidden = !names.length;
  const sig = names.join('|');
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.innerHTML = `<legend>Providers (none ticked means all)</legend>${names.map(n =>
      `<label><input type="checkbox" value="${esc(n)}">${esc(n)}</label>`).join('')}`;
  }
  for (const c of box.querySelectorAll('input')) c.checked = state.providers.includes(c.value);
}

async function fetchPlans() {
  return api('broadband/plans', {
    q: where, ...Object.fromEntries(FIELDS.map(k => [k, state[k]])),
    providers: state.providers.join(','), picked: state.picked.join('\n'),
  });
}

async function show() {
  if (!where) return;
  const mine = ++turn;
  await run(out, 'Finding plans', async () => {
    let r;
    try {
      r = await fetchPlans();
    } catch (err) {
      if (mine !== turn) return out.innerHTML;
      last = null;
      box.hidden = true;
      throw err;
    }
    // A slower, older search must not overwrite a newer one.
    if (mine !== turn) return out.innerHTML;
    last = r;
    state.pin = r.place.pincode ?? undefined;
    state.providers = state.providers.filter(p => r.providers.includes(p));
    state.picked = r.picked.map(it => it.id);
    drawProviders(r.providers);
    remember();
    return results(r);
  });
  drawTray();
}

function readForm() {
  const data = new FormData(form);
  for (const k of FIELDS) state[k] = data.get(k) || undefined;
}

form.onsubmit = event => {
  event.preventDefault();
  readForm();
  const next = input.value.trim();
  if (next !== where) Object.assign(state, { providers: [], picked: [] });
  where = next;
  show();
};
form.onchange = event => {
  if (!FIELDS.includes(event.target.name)) return;
  readForm();
  remember();
  show();
};
box.onchange = () => {
  state.providers = [...box.querySelectorAll('input:checked')].map(c => c.value);
  remember();
  show();
};
const narrow = matchMedia('(max-width: 40rem)');
const filters = $('#filters');
const openFilters = () => { filters.open = !narrow.matches; };
narrow.onchange = openFilters;
function countFilters() {
  const on = FIELDS.filter(k => k !== 'sort' && state[k]).length + (state.providers.length ? 1 : 0);
  $('#on').textContent = on ? ` (${on})` : '';
}

out.onclick = ({ target }) => {
  const id = target.closest('[data-go]')?.dataset.go;
  const to = id && document.getElementById(id);
  if (!to) return;
  for (let d = to.parentElement; d; d = d.parentElement) if (d.tagName === 'DETAILS') d.open = true;
  to.scrollIntoView({ block: 'start' });
  to.focus({ preventScroll: true });
};

out.onchange = async ({ target }) => {
  if (target.id === 'diff') { $('.vs', out).classList.toggle('diff', target.checked); return; }
  const id = target.dataset.pick;
  if (!id) return;
  state.picked = target.checked ? [...state.picked, id].slice(0, 4) : state.picked.filter(p => p !== id);
  if (!last) return;
  const all = new Map([...last.plans, ...last.picked].map(it => [it.id, it]));
  last.picked = state.picked.map(p => all.get(p)).filter(Boolean);
  remember();
  drawTray();
};
$('#open').onclick = () => { drawCompare(); dialog.showModal(); };
$('#clear').onclick = () => { state.picked = []; if (last) last.picked = []; remember(); drawTray(); };

const helper = () => {
  const people = Math.min(20, Math.max(1, Math.round(Number($('#people').value)) || 1)), mbps = Number($('#activity').value);
  return { people, mbps, speed: speedFor(people, mbps) };
};
const showRule = () => {
  const h = helper();
  const [url, who] = $('#activity').selectedOptions[0].dataset.src === 'zoom'
    ? ['https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0060748', "Zoom's"] : ['https://help.netflix.com/en/node/306', "Netflix's"];
  $('#rule').innerHTML = `Rule of thumb: ${h.people} x ${h.mbps} Mbps = ${Math.round(h.people * h.mbps * 10) / 10} Mbps, so pick ${h.speed} Mbps. The ${h.mbps} Mbps figure is ${link(url, who)}. Wi-Fi lowers real speed.`;
};
$('.helper').oninput = showRule;
$('#suggest').onclick = () => {
  form.elements.speed.value = String(helper().speed);
  readForm();
  remember();
  show();
};

for (const k of FIELDS) if (state[k]) form.elements[k].value = state[k];
input.value = where;
openFilters();
countFilters();
showRule();
show();
