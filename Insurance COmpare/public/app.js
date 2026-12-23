import { $, api, run, esc, link, rupees, source, billSlip, notice, badge } from '/shared/ui.js';
import { SORTS, sortRows } from './sort.js';
import { METRICS, MAX_PICKS, matches } from './compare.js';
import { found, plain, LEVELS } from './pick.js';

// The zone can be chosen by hand, so the shared location box is optional here.
$('#q').required = false;

const notReported = v => (v == null ? 'Not reported' : esc(v));
const pct = v => (v == null ? 'Not reported' : `${v.toFixed(2)}%`);
const site = w => (w ? `${link(w.url, 'Website')}${w.checked ? '' : '<small>Link not checked, the site refused our request</small>'}` : '');

function table(rows, category) {
  const life = category === 'term', motor = category === 'motor';
  const all = life ? '' : '<small>all lines, including motor</small>';
  return `<div class="scroll" tabindex="0" role="region" aria-label="Insurer records"><table class="grid"><thead><tr>
    <th scope="col">Insurer</th>${motor ? '' : '<th scope="col" class="num">Premium</th>'}
    <th scope="col" class="num">Claim settlement<small>2024-25</small></th><th scope="col" class="num">Paid within 3 months<small>2024-25</small></th>
    <th scope="col" class="num">Incurred claim ratio<small>2024-25</small></th><th scope="col" class="num">Grievances per 10,000 claims<small>2024-25</small></th>
    <th scope="col" class="num">Solvency<small>31 March 2025</small></th></tr></thead><tbody>${rows.map(r => `<tr>
    <th scope="row">${badge(r.name)}${esc(r.name)}<small>${site(r.website)}</small>${r.notes.map(n => `<small class="flag">${esc(n)}</small>`).join('')}</th>
    ${motor ? '' : `<td class="num">${rupees(r.premium)}</td>`}
    <td class="num">${pct(r.settlement)}${r.settlement == null ? '' : all}</td>
    <td class="num">${pct(r.within3)}${r.within3 == null ? '' : all}</td>
    <td class="num">${pct(r.incurred)}</td>
    <td class="num">${notReported(r.grievances)}${r.grievances == null ? '' : `<small>${esc(r.grievanceCount)} grievances, ${esc(r.claimCount)} claims</small>${all}`}</td>
    <td class="num">${notReported(r.solvency)}</td></tr>`).join('')}</tbody></table></div>`;
}

function explain(category) {
  const life = category === 'term';
  const items = [
    ['Claim settlement', life ? 'Individual death claims paid out of all individual death claims, by number.' : 'Claims paid divided by claims open at the start of the year plus claims received, worked out by us.'],
    ['Paid within 3 months', life ? 'Of the individual death claims settled, the share settled within 90 days.' : 'Of the claims paid, the share paid within 3 months.'],
    ['Incurred claim ratio', life ? 'Not published for life insurers.' : 'Claim money the insurer incurred for every 100 rupees of premium it earned, for this kind of cover; it is not how often claims are paid.'],
    ['Grievances per 10,000 claims', life ? 'All complaints divided by individual death claims, times 10,000, worked out by us; complaints are not only about claims.' : 'Complaints (including ones carried over) divided by claims received, times 10,000, worked out by us.'],
    ['Solvency', 'Assets available compared with the minimum required; IRDAI requires at least 1.50.'],
  ];
  return `<details><summary>What the columns mean</summary><dl>${items.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>`;
}

const sortBox = (keys, current) => `<label class="sort">Sort by<select data-sort>${keys.map(k =>
  `<option value="${k}"${k === current ? ' selected' : ''}>${SORTS[k][0]}</option>`).join('')}</select></label>
  <small>Sorted by the field you choose. Unknown values go last. We do not rank or recommend.</small>`;

const unavailable = list => (list?.length ? `<h2>Not priced here</h2>${list.map(u => `<p class="notice notice-warn">${esc(u.name)}: ${esc(u.reason)}. ${u.url ? link(u.url, 'Check it yourself') : ''}</p>`).join('')}` : '');

const NOT_FOUND = 'Not found in the documents we read';
const coverText = o => (o.currency === 'USD' ? `USD ${o.cover.toLocaleString('en-US')}` : rupees(o.cover));
const docLine = d => `<small>${esc(d.title)}. ${source(d)}</small>`;

function detailList(details, name) {
  const d = details.plans[name];
  if (!d) return '';
  return `<details><summary>What it covers and leaves out</summary><dl>${details.labels.map(k => `<dt>${esc(k)}</dt><dd>${esc(d.values[k] ?? NOT_FOUND)}</dd>`).join('')}</dl>${docLine(d)}</details>`;
}

const optionRow = (o, details) => `<li class="option"><div><h3>${badge(o.name)}${esc(o.name)}</h3><span class="facts">${esc(o.plan)}, cover ${coverText(o)}</span></div>
  <div class="amount"><b>${o.premium == null ? 'Not priced' : rupees(o.premium)}</b></div>
  <div>${o.bill ? `<details open><summary>Itemised bill</summary>${billSlip(o.bill, 'Total')}</details>` : `<small>${esc(o.reason)}</small>`}${detailList(details, o.name)}${source(o)}</div></li>`;

const cell = v => (typeof v === 'object' ? rupees(v.rupees) : esc(v));
const changeTables = r => (r.change?.length ? `<h2>How the premium changes</h2>${r.change.map(t => `<h3>${esc(t.title)}</h3><div class="scroll"><table class="grid"><thead><tr>${t.head.map((h, i) => `<th scope="col"${i ? ' class="num"' : ''}>${esc(h)}</th>`).join('')}</tr></thead>
  <tbody>${t.rows.map(row => `<tr>${row.map((v, i) => (i ? `<td class="num">${cell(v)}</td>` : `<th scope="row">${cell(v)}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`).join('')}${source(r.changeSource)}` : '');

// Priced options that are not in the Handbook (government schemes) can be ticked too.
const pickable = r => [...r.quality, ...(r.options ?? []).filter(o => !r.quality.some(q => q.name === o.insurer)).map(o => ({ name: o.insurer, premium: o.premium, notes: [] }))];
const label = r => (r.common ? `${r.common} (${r.name})` : r.name);

function picker(r, category, picks) {
  return `<h2>Compare insurers side by side</h2>
    <label>Find an insurer<input type="search" data-search placeholder="Star, HDFC Ergo, LIC" autocomplete="off"></label>
    <fieldset class="picks"><legend>Tick up to ${MAX_PICKS}</legend>${sortRows(pickable(r), 'name').map(x =>
      `<label data-name="${esc(x.name)}"><input type="checkbox" data-pick value="${esc(x.name)}"${picks.has(x.name) ? ' checked' : ''}>${badge(x.name)}${esc(label(x))}</label>`).join('')}</fieldset>
    <div data-compare>${compareTable(r, category, picks)}</div>`;
}

function compareTable(r, category, picks) {
  const rows = pickable(r).filter(x => picks.has(x.name));
  if (!rows.length) return '<p>Tick insurers above to compare them here.</p>';
  const value = (m, x) => {
    const v = x[m.key];
    if (m.key === 'premium') {
      if (category === 'motor') return 'Third-party price is set by the government and is the same everywhere. Own damage: not published.';
      return v == null ? 'No price chart for what you entered' : rupees(v);
    }
    if (v == null) return 'Not reported';
    if (!m.bar) return esc(v);
    return `${v.toFixed(2)}%<span class="bar" style="--v:${Math.max(0, Math.min(100, v))}" aria-hidden="true"></span>`;
  };
  const line = (title, hint, cells) => `<tr><th scope="row">${esc(title)}${hint ? `<small>${esc(hint)}</small>` : ''}</th>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  const general = category === 'term' ? '' : '<p><small>Claims and grievance figures cover all of an insurer\'s lines, including motor, not just this product.</small></p>';
  return `<div class="scroll" tabindex="0" role="region" aria-label="Side by side"><table class="grid compare"><thead><tr><th scope="col">What</th>${rows.map(x => `<th scope="col">${badge(x.name)}${esc(x.common ?? x.name)}${(x.notes ?? []).map(n => `<small class="flag">${esc(n)}</small>`).join('')}</th>`).join('')}</tr></thead><tbody>
    ${METRICS.map(m => line(m.label, m.better, rows.map(x => value(m, x)))).join('')}
    ${line('Website', '', rows.map(x => (x.website ? site(x.website) : 'Not found')))}
    ${(r.details.labels ?? []).map(k => line(k, '', rows.map(x => esc(r.details.plans[x.name]?.values[k] ?? NOT_FOUND)))).join('')}
    ${r.details.labels ? line('Read from', '', rows.map(x => (r.details.plans[x.name] ? docLine(r.details.plans[x.name]) : NOT_FOUND))) : ''}
    </tbody></table></div>${general}${source(r.qualitySource)}`;
}

const records = (r, category, key) => `<details data-records><summary>All insurer records</summary>${sortBox(Object.keys(SORTS).filter(k => k !== { motor: 'premium', term: 'incurred' }[category]), key)}
  ${table(sortRows(r.quality, key), category)}${explain(category)}${source(r.qualitySource)}</details>`;

function quoteView(r, category, key, picks) {
  // An option borrows its insurer's record so the same sort applies to both lists.
  const options = r.options.map(o => ({ ...r.quality.find(q => q.name === o.insurer), ...o, name: o.insurer, currency: category === 'travel' ? 'USD' : 'INR' }));
  return [
    r.zone ? notice(`Zone ${r.zone} for New India: ${r.zone === '1' ? 'Maharashtra and Gujarat' : 'rest of India'}. ${r.how}`) : '',
    r.notes.map(n => notice(n)).join(''),
    `<ul class="options">${sortRows(options, key).map(o => optionRow(o, r.details)).join('')}</ul>`,
    changeTables(r),
    picker(r, category, picks),
    records(r, category, key),
    unavailable(r.unavailable),
  ].join('');
}

function motorView(r, key, picks) {
  const policies = r.policies.map(p => `<h2>${p.years === 1 ? 'One-year' : `${p.years}-year`} third-party policy</h2>
    <p>Band: ${esc(p.band)}.${p.years > 1 ? ` That is ${rupees(p.perYear)} for each year (our estimate: total divided by ${p.years}).` : ''}</p>
    ${billSlip(p.bill, 'Third-party only, with GST')}${source(p)}`).join('');
  const idv = !r.idv ? '' : r.idv.amount == null ? `<p>Insured value (IDV): ${esc(r.idv.reason)}</p>`
    : `<p>Insured value (IDV): <b>${rupees(r.idv.amount)}</b>. ${esc(r.idv.formula)}. ${source(r.idv)}</p>`;
  return [
    policies, r.notes.map(n => notice(n, 'warn')).join(''),
    `<h2>What third-party cover does not pay for</h2><ul>${r.notPaid.list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>${source(r.notPaid)}`,
    '<h2>Parts with no published price</h2>',
    `<p>Accident cover for the owner-driver: ${rupees(r.accidentCover.premium)}. ${esc(r.accidentCover.status)}</p>`,
    `<p>Own damage: not published. No-claim discount on this part: ${r.ncb.pct}% for ${r.ncb.claimFree} claim-free years. It is lost after a claim unless you bought protection for it. ${source(r.ncb)}</p>`,
    idv,
    `<p>Get own damage quotes at ${link(r.bimaSugam.url, 'Bima Sugam')} or from an insurer below. ${esc(r.bimaSugam.note)}</p>`,
    picker(r, 'motor', picks),
    records(r, 'motor', key),
  ].join('');
}

for (const form of document.querySelectorAll('form[data-category]')) {
  const category = form.dataset.category, out = $(`#${category}-out`);
  const picks = new Set();
  let result, key = category === 'motor' ? 'name' : 'premium';
  const view = () => (category === 'motor' ? motorView(result, key, picks) : quoteView(result, category, key, picks));
  const limit = () => {
    for (const box of out.querySelectorAll('[data-pick]')) box.disabled = !box.checked && picks.size >= MAX_PICKS;
  };
  form.onsubmit = event => {
    event.preventDefault();
    const params = Object.fromEntries(new FormData(form));
    if (category === 'health') params.ages = new FormData(form).getAll('age').join(',');
    if (category === 'health' && params.zone === 'auto' && !params.q?.trim()) {
      out.innerHTML = notice('Enter where you live, or choose the zone.', 'error');
      return;
    }
    run(out, 'Working it out', async () => { result = await api(`insurance/${category}`, params); return view(); }).then(limit);
  };
  out.oninput = ({ target }) => {
    if (!target.matches('[data-search]')) return;
    for (const item of out.querySelectorAll('[data-name]')) item.hidden = !matches(pickable(result).find(x => x.name === item.dataset.name), target.value);
  };
  out.onchange = ({ target }) => {
    if (target.matches('[data-pick]')) {
      if (target.checked) picks.add(target.value); else picks.delete(target.value);
      $('[data-compare]', out).innerHTML = compareTable(result, category, picks);
      limit();
    } else if (target.matches('[data-sort]')) {
      key = target.value;
      out.innerHTML = view();
      $('[data-records]', out).open = true;
      limit();
      $('[data-sort]', out).focus();
    }
  };
}

const motorForm = $('#motor form');
const adjustMotor = () => {
  const { type, fuel, vehicle, size, age_months: age } = motorForm;
  const bike = type.value === 'two_wheeler';
  for (const option of fuel.options) option.hidden = option.disabled = bike && ['diesel', 'hybrid'].includes(option.value);
  if (fuel.selectedOptions[0].disabled) fuel.value = 'petrol';
  const electric = fuel.value === 'electric';
  const unit = electric ? 'Motor power in kW' : 'Engine size in cc';
  // A cc figure means nothing as kW, so switching unit clears it.
  if ($('#size-label').textContent !== unit) size.value = '';
  $('#size-label').textContent = unit;
  age.disabled = age.closest('label').hidden = vehicle.value === 'new';
};
motorForm.onchange = adjustMotor;
adjustMotor();

const healthForm = $('#health form'), people = $('#people');
const numberPeople = () => {
  const rows = people.querySelectorAll('.person');
  rows.forEach((row, i) => {
    $('span', row).textContent = `Age of person ${i + 1}`;
    $('button', row).hidden = rows.length === 1;
    $('button', row).setAttribute('aria-label', `Remove person ${i + 1}`);
  });
  $('#add-person').disabled = rows.length >= 6;
};
$('#add-person').onclick = () => {
  const row = $('.person', people).cloneNode(true);
  $('input', row).value = '';
  people.append(row);
  numberPeople();
  $('input', row).focus();
};
people.onclick = ({ target }) => {
  if (!target.matches('button')) return;
  target.closest('.person').remove();
  numberPeople();
  $('#add-person').focus();
};
numberPeople();
const adjustZone = () => {
  const host = $('[data-location]', healthForm);
  host.hidden = healthForm.zone.value !== 'auto';
  $('input', host).disabled = host.hidden;
};
healthForm.zone.onchange = adjustZone;
adjustZone();

const list = $('#list'), find = $('#find'), panels = $('#panels'), kindBox = $('#kind');
let entries = [], claims, who = 'me';

const bullets = items => `<ul>${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
const fieldHtml = f => {
  if (f.type === 'checkbox') return `<label><input type="checkbox" name="${f.name}" value="yes">${esc(f.label)}</label>`;
  const control = f.type === 'select' ? `<select name="${f.name}">${f.options.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select>`
    : `<input name="${f.name}" type="number" min="${f.min}" max="${f.max}" step="${f.step ?? 1}" required>`;
  return `<label>${esc(f.label)}${control}</label>`;
};

const priceView = r => [
  r.results.length ? `<ul class="options">${r.results.map(o => `<li class="option"><div><h3>${esc(o.name)}</h3><span class="facts">${/^(The New India|Life Insurance)/.test(r.insurer) ? badge(r.insurer.split(',')[0]) : ''}${esc(r.insurer)}</span></div>
    <div class="amount"><b>${o.bill ? rupees(o.bill.total) : 'Not priced'}</b></div>
    <div>${o.bill ? `<details open><summary>How it is worked out</summary>${billSlip(o.bill, o.totalLabel)}</details>` : ''}<small>${esc(o.reason ?? o.note ?? '')}</small></div></li>`).join('')}</ul>` : '',
  r.table ? `<h3>${esc(r.table.title)}</h3><div class="scroll" tabindex="0" role="region" aria-label="Options"><table class="grid"><thead><tr>${r.table.head.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${r.table.rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td class="num">${cell(v)}</td></tr>`).join('')}</tbody></table></div>` : '',
  r.formula ? `<p><small>Worked out as: ${esc(r.formula)}</small></p>` : '',
  r.notes.map(n => notice(n)).join(''),
  source(r.source), `<p><small>${esc(r.source.title)}</small></p>`,
].join('');

function showKind(e) {
  const claim = claims.lines[e.claims];
  kindBox.innerHTML = [
    `<p><b>${LEVELS[e.level][0]}.</b> ${LEVELS[e.level][1]}</p>`,
    e.fields ? `<form class="ask">${e.fields.map(fieldHtml).join('')}<button>Work it out</button></form><div data-price aria-live="polite"></div>` : '',
    e.facts.length ? `<h3>Terms from official documents</h3><dl>${e.facts.map(f => `<dt>${esc(f.label)}</dt><dd>${esc(f.text)}<small> ${link(f.source.source_url, f.source.title)}, checked ${esc(f.source.checked_on)}</small></dd>`).join('')}</dl>` : '',
    claim ? `<h3>Regulator's claims figure, 2024-25</h3><p>${esc(claim[0])}: claims incurred were ${claim[1]} for every 100 rupees of premium earned, all insurers together. It is not how often claims are paid, and not about one product.</p><p><small>${link(claims.source_url, claims.title)}, checked ${esc(claims.checked_on)}</small></p>` : '',
    `<h3>What sets the price</h3><p>${esc(e.sets_price)}</p>`,
    `<h3>Have ready</h3>${bullets(e.ready.map(plain))}`,
    `<h3>Check in the policy wording</h3>${bullets(e.check)}`,
    `<h3>Official pages</h3><ul>${e.links.map(l => `<li>${link(l.url, l.name)}</li>`).join('')}</ul>`,
  ].join('');
  const form = $('form', kindBox);
  if (!form) return;
  // Hidden inputs are disabled so they are never sent.
  const adjust = () => {
    for (const f of e.fields.filter(x => x.showIf)) {
      const on = Object.entries(f.showIf).every(([name, values]) => !form[name].disabled && values.includes(form[name].value));
      form[f.name].disabled = form[f.name].closest('label').hidden = !on;
    }
  };
  form.onchange = adjust;
  adjust();
  const out = $('[data-price]', kindBox);
  form.onsubmit = event => {
    event.preventDefault();
    run(out, 'Working it out', async () => priceView(await api('insurance/price', { kind: e.id, ...Object.fromEntries(new FormData(form)) })));
  };
}

// The panel opens inside the list item that was picked.
function open(button) {
  const was = button.getAttribute('aria-expanded') === 'true';
  for (const b of list.querySelectorAll('[aria-expanded=true]')) b.setAttribute('aria-expanded', 'false');
  for (const panel of list.querySelectorAll('.panel')) panels.append(panel);
  if (was) return;
  const entry = entries.find(e => e.id === button.dataset.id);
  if (!entry.panel) showKind(entry);
  button.setAttribute('aria-expanded', 'true');
  button.after($(`#${entry.panel ?? 'kind'}`));
  button.scrollIntoView({ block: 'start' });
}

function filter() {
  const query = find.value.trim();
  for (const item of list.querySelectorAll('li[data-id]')) {
    const e = entries.find(x => x.id === item.dataset.id);
    // A search looks through both lists.
    item.hidden = query ? !found(e, query) : !e.audience.includes(who);
  }
  for (const group of list.querySelectorAll('[data-group]')) group.hidden = !group.querySelector('li[data-id]:not([hidden])');
  $('#none', list).hidden = !!list.querySelector('li[data-id]:not([hidden])');
}

find.oninput = filter;
for (const button of document.querySelectorAll('[data-who]')) button.onclick = () => {
  who = button.dataset.who;
  find.value = '';
  for (const b of document.querySelectorAll('[data-who]')) b.setAttribute('aria-pressed', String(b === button));
  filter();
};
list.onclick = ({ target }) => {
  const button = target.closest('button[data-id]');
  if (button) open(button);
};

const GROUPS = { 'Specialized Health': 'Health', 'Commercial Motor': 'Vehicles', 'Life & Savings': 'Life and savings', 'Travel & Accident': 'Travel and accident', 'Personal Property & Assets': 'Home and belongings',
  'Commercial Property': 'Property and goods', 'Marine & Logistics': 'Property and goods', 'Engineering & Industrial': 'Property and goods', Liability: 'Liability and staff', 'Liability & Employee Benefits': 'Liability and staff',
  'Cyber & Specialty': 'Cyber, events and credit', 'Financial & Credit': 'Cyber, events and credit', 'Rural & Agriculture': 'Farming' };

api('insurance/catalog', {}).then(r => {
  ({ entries, claims } = r);
  const groupOf = e => GROUPS[e.category] ?? e.category;
  const groups = [...new Set(entries.map(groupOf))];
  // "Pet Insurance (Dogs & Cats)" becomes a name and a smaller line.
  const title = label => { const [, name, extra] = label.match(/^(.*?)(?: \((.+)\))?$/); return `<span><b>${esc(name)}</b>${extra ? `<small>${esc(extra)}</small>` : ''}</span>`; };
  list.innerHTML = groups.map(g => `<section data-group><h2>${esc(g)}</h2><ul class="kinds">${entries.filter(e => groupOf(e) === g).map(e =>
    `<li data-id="${e.id}"><button type="button" data-id="${e.id}" data-level="${e.level}" aria-expanded="false">${title(e.label)}<small>${LEVELS[e.level][0]}</small></button></li>`).join('')}</ul></section>`).join('')
    + '<p id="none" hidden>Nothing matches. Try a simpler word.</p>';
  filter();
}, error => { list.innerHTML = notice(error.message, 'error'); });
