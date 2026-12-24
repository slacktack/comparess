import { $, api, run, esc, link, rupees, source, billSlip, notice, badge } from '/shared/ui.js';
import { showMap } from '/shared/map.js';
import { filterStations, orderStations, verdict, groupStations, brandCounts, pinText, readSaved } from './pick.js';

const KEY = 'fuel-saved', PAGE = 25;
const fill = $('#fill'), list = $('#list');
let options, data, shown = PAGE, picked = null, selectPin = null, mapRun = 0, charger = null, lastFill = false, repriceTimer, priceRun = 0, brand = '';

const opt = (value, text) => `<option value="${esc(value)}">${esc(text)}</option>`;
const vehicle = () => options.vehicles.find(v => v.id === $('#v').value);
const fuel = () => vehicle()?.fuel ?? $('#cfuel').value;
const ticked = () => [...document.querySelectorAll('#mycards input:checked')].map(i => i.value);

function save() {
  try { localStorage.setItem(KEY, JSON.stringify({ v: $('#v').value, cards: ticked(), km: $('#km').value })); } catch { /* storage may be off */ }
}

function fillMakes() {
  const makes = [...new Set(options.vehicles.filter(v => v.type === $('#vtype').value).map(v => v.make))];
  $('#make').innerHTML = makes.map(m => opt(m, m)).join('') + opt('custom', 'My vehicle is not listed');
  fillModels();
}
function fillModels() {
  const make = $('#make').value;
  $('#v').innerHTML = make === 'custom' ? opt('custom', 'My own figures')
    : options.vehicles.filter(v => v.type === $('#vtype').value && v.make === make)
      .map(v => opt(v.id, `${v.model}${/^all variants$/i.test(v.variant) ? '' : `, ${v.variant}`}${v.fuel === 'electric' ? '' : `, ${v.fuel === 'cng' ? 'CNG' : v.fuel}`}`)).join('');
  vehicleChanged();
}

function vehicleChanged() {
  const v = vehicle(), custom = !v, unit = fuel() === 'cng' ? 'kg' : 'litre', electric = fuel() === 'electric';
  $('#customfuel').hidden = !custom;
  $('#cfuel').disabled = !custom;
  for (const [id, hide] of [['#liquid', electric], ['#ev', !electric]]) { $(id).hidden = hide; $(id).disabled = hide; }
  for (const id of ['#eff', '#tank', '#battery', '#range']) $(id).value = '';
  const range = Array.isArray(v?.range_km) ? v.range_km.join(' to ') : v?.range_km;
  $('#eff').placeholder = v?.efficiency ? `${v.efficiency} published` : 'Type yours';
  $('#tank').placeholder = v?.tank ? `${v.tank} published` : 'Type yours';
  $('#battery').placeholder = v?.battery_kwh ? `${v.battery_kwh} published` : 'Type yours';
  $('#range').placeholder = range ? `${range} claimed` : 'Type yours';
  for (const el of fill.querySelectorAll('[data-unit]')) el.textContent = unit;
  for (const el of fill.querySelectorAll('[data-units]')) el.textContent = el.tagName === 'OPTION' ? (unit === 'kg' ? 'Kg' : 'Litres') : unit === 'kg' ? 'kg' : 'litres';
  modeChanged();
  const missing = v ? (electric ? [['range', v.range_km], ['battery size', v.battery_kwh]] : [['mileage', v.efficiency], ['tank size', v.tank]]).filter(([, x]) => !x).map(([name]) => name) : [];
  $('#vinfo').innerHTML = v ? `${badge(v.make)}<strong>${esc(v.make)} ${esc(v.model)}</strong><small>${missing.length ? `${esc(v.make)} does not publish the ${missing.join(' or ')} for this model, so type yours. ` : ''}${
    missing.length < 2 ? 'Makers’ figures are usually better than real driving. Type your own to replace them. ' : ''}${v.range_type ? `Range is ${esc(v.range_type)}. ` : ''}${link(v.source_url, `${v.make}’s page`)}</small>` : '';
  if (v?.efficiency) $(`#e_${v.fuel}`).value = v.efficiency;
  if (electric && v?.range_km) $('#e_ev').value = ((Array.isArray(v.range_km) ? v.range_km[0] : v.range_km) / v.battery_kwh).toFixed(1);
  // A typed price survives a change of model, not a change of fuel.
  if ($('#price').dataset.fuel !== fuel()) $('#price').dataset.auto = '1';
  $('#price').dataset.fuel = fuel();
  applyPrice();
  $('#fillout').innerHTML = '';
  lastFill = false;
  if (picked) pick(picked);
}

function applyPrice() {
  const station = data?.fuel === fuel() ? data.stations.find(s => s.id === picked)?.price : null;
  if (station?.price && $('#price').dataset.auto === '1') {
    $('#price').value = station.price;
    $('#pricesource').innerHTML = `${esc(station.label)}. ${source(station)}`;
    return;
  }
  const input = $('#price'), note = $('#pricesource'), found = data?.prices[fuel()];
  if (input.dataset.auto !== '1') return;
  input.value = found?.price ?? '';
  note.innerHTML = !data ? 'Find your location to look it up, or type it.'
    : found?.price ? `${esc(found.label)}. ${source(found)}`
      : `${esc(found?.reason ?? 'No price found. Type it.')} ${found?.url ? link(found.url, 'Check the source') : ''}`;
}

function modeChanged() {
  const mode = $('#mode').value;
  $('#amountlabel').textContent = mode === 'rupees' ? 'Rupees to spend' : `${fuel() === 'cng' ? 'Kg' : 'Litres'} to fill`;
  $('#amountbox').hidden = mode === 'full';
  $('#leftbox').hidden = mode !== 'full';
}
function evChanged() {
  const where = $('#where').value, mode = $('#evmode').value;
  for (const el of fill.querySelectorAll('[data-where]')) el.hidden = el.dataset.where !== where;
  for (const el of fill.querySelectorAll('[data-ev]')) el.hidden = !el.dataset.ev.split(' ').includes(mode);
  $('#unitsbox').hidden = where !== 'home' || $('#plan').value === 'custom';
  $('#custombox').hidden = where === 'home' ? $('#plan').value !== 'custom' : $('#tariff').value !== 'custom';
}
function tariffs() {
  const usable = options.tariffs.filter(t => !charger || t.brand === charger);
  $('#tariff').innerHTML = usable.map(t => opt(t.id, `${t.name}, ₹${t.rate} plus GST`)).join('') + opt('custom', 'I will type the rate');
  $('#operatornote').innerHTML = charger ? `For the ${esc(charger)} charger you picked. ${usable.length ? '' : 'No published tariff, type the rate shown on it.'} <button type="button" class="quiet" id="anyop">Show all operators</button>` : 'A rate applies only at that operator’s chargers.';
  evChanged();
}

function usedFields() {
  const old = Object.fromEntries([...document.querySelectorAll('#usedbox input')].map(i => [i.name, i.value]));
  const field = (id, key, label) => `<label>${label}<input name="u_${id}_${key}" inputmode="decimal" value="${esc(old[`u_${id}_${key}`])}"></label>`;
  $('#usedbox').innerHTML = options.cards.filter(c => ticked().includes(c.id)).map(c => `<fieldset><legend>${esc(c.name)}, already used this month</legend>
    ${c.waiverCap ? field(c.id, 'w', 'Waiver in rupees') : ''}${field(c.id, 'r', c.rewardUnit === 'points' ? 'Reward points' : 'Cashback in rupees')}
    ${c.spendCap ? field(c.id, 's', 'Eligible fuel spend in rupees') : ''}
    ${c.firstMonths ? `<label><input type="checkbox" name="newcard" value="1">Card is under 6 months old</label>` : ''}</fieldset>`).join('');
}

function fillParams(extra = {}) {
  const form = new FormData(fill), params = {};
  for (const [k, value] of form) if (!k.startsWith('u_')) params[k] = value;
  if (fuel() !== 'electric') {
    params.cards = ticked().join(',');
    for (const id of ticked()) params[`used_${id}`] = ['w', 'r', 's'].map(k => form.get(`u_${id}_${k}`) ?? '').join(',');
  } else if (charger && params.where === 'public') params.operator = charger;
  return { ...params, ...extra };
}

const names = id => (id === 'none' ? 'paying with no surcharge' : options.cards.find(c => c.id === id)?.name);

function cardTable(c) {
  return `<h3>Every card for this fill</h3><p>${c.rows.some(r => r.mine && r.id !== 'none') ? '' : 'Tick the cards you hold to rank yours first. '}${c.rows.some(r => r.mine && r.id !== 'none') ? 'Best for you' : 'Cheapest of all cards'}: <strong>${esc(names(c.best))}</strong>.</p>
  <div class="scroll"><table class="grid"><thead><tr><th>Card</th><th class="num">Paid at the pump</th><th class="num">Comes back later</th><th class="num">Net</th><th>Why</th></tr></thead><tbody>${
  c.rows.map(r => `<tr class="${r.id === c.best ? 'best' : ''}"><th scope="row">${esc(r.name)}${r.mine && r.id !== 'none' ? '<small>Yours</small>' : ''}${r.fee != null ? `<small>Yearly fee ${rupees(r.fee)} plus GST</small>` : ''}</th>
    <td class="num">${rupees(r.atPump)}</td><td class="num">${r.known ? rupees(r.later) : `${rupees(r.waiver)} plus ${r.points} points`}</td>
    <td class="num">${r.known ? rupees(r.bill.total) : 'Not ranked'}</td>
    <td>${r.notes.map(n => `<small>${esc(n)}</small>`).join('')}${r.source_url ? `<details><summary>Bill and source</summary>${billSlip(r.bill, 'Net cost')}<small>${esc(r.caveat)}</small>${source(r)}</details>` : ''}</td></tr>`).join('')
  }</tbody></table></div>`;
}

function fillResult(r) {
  if (r.kind === 'ev') return `${billSlip(r.bill, 'This charge costs')}
    <p><strong>${r.added} kWh</strong> into the battery (${r.billed} kWh billed), about <strong>${r.rangeKm}${r.rangeHighKm ? ` to ${r.rangeHighKm}` : ''} km</strong> added${r.perKm != null ? `, ${rupees(r.perKm)} a km` : ''}. Range basis: ${esc(r.rangeType ?? 'your own figure')}.</p>
    ${r.pack ? notice(`The pack costs ${rupees(r.pack.total)} with GST for ${r.pack.kwh} kWh over ${r.pack.days} days, ${rupees(r.pack.perKwh)} per kWh. You pay for the whole pack up front.`, 'warn') : ''}
    ${r.notes.map(n => `<small>${esc(n)}</small>`).join('')}${r.source ? source(r.source) : ''}`;
  const best = r.cards.rows.find(x => x.id === r.cards.best);
  return `<p><strong>${r.quantity} ${r.unit}</strong> for ${rupees(r.amount)}, about <strong>${r.rangeKm} km</strong> at ${r.efficiency} km a ${r.unit === 'kg' ? 'kg' : 'litre'}, ${rupees(r.perKm)} a km.
    ${r.brand ? `At a ${esc(r.brand)} pump` : 'At a pump of unknown brand'}, your best net is <strong>${rupees(best.bill.total)}</strong> with ${esc(names(best.id))}.</p>
    ${billSlip(best.bill, 'Net cost')}${r.notes.map(n => `<small>${esc(n)}</small>`).join('')}${cardTable(r.cards)}`;
}

async function workOut() {
  lastFill = true;
  await run($('#fillout'), 'Working it out', async () => fillResult(await api('fuel/fill', fillParams())));
}

// What opens inside the row that was picked.
async function detail(s, box) {
  const maps = `https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lon}#map=18/${s.lat}/${s.lon}`;
  const facts = [s.connectors.map(c => `${c.type}${c.count ? ` x${c.count}` : ''}${c.power ? `, ${c.power}` : ''}`).join('; '),
    s.kind === 'charger' ? `Power: ${s.power ?? 'Not listed'}. Connectors: ${s.connectors.length ? 'above' : 'Not listed'}` : `CNG: ${s.cng ? 'marked as sold' : 'Not listed'}`,
    `Hours: ${s.hours ?? 'Not listed'}`, `From ${s.from}`].filter(Boolean);
  const head = `${facts.map(f => `<small>${esc(f)}</small>`).join('')}<p>${link(maps, 'Open on the map')}, ${link(`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}`, 'Directions')}</p>`;
  if (s.kind === 'charger') {
    const t = options.tariffs.filter(x => x.brand === s.brand);
    box.innerHTML = `${head}<p>${t.length ? `Published ${esc(s.brand)} rates: ${t.map(x => `₹${x.rate} plus GST (${esc(x.name)})`).join('; ')}.` : 'No published tariff for this charger.'} Session and idle fees are not published.</p>`;
    return;
  }
  const c = s.cost, unit = unitName();
  if (!c) { box.innerHTML = `${head}<p>${esc(s.price?.label ?? 'Electric vehicles are not priced at pumps.')}</p>`; return; }
  box.innerHTML = `${head}${reportedKind(s) && s.price.note ? `<p>${esc(s.price.note)}</p>` : ''}<p>${c.quantity.toFixed(2)} ${unit === 'kg' ? 'kg' : 'litres'}: pay ${rupees(c.net + c.saving)} at the pump${c.saving ? `, ${rupees(c.saving)} comes back with ${esc(names(c.card))}` : ''}. ${
    c.detour == null ? 'Add your mileage to count the fuel used getting there.' : `Going there and back burns about ${rupees(c.detour)}, from straight-line distance.`} <strong>${rupees(c.total)}</strong> in all, ${rupees(c.perUnit)} a ${unit}.</p>
    <p>${esc(s.price.label)}: ${rupees(s.price.price)}. ${source(s.price)}</p><p><a href="#fill">Change the vehicle, amount or cards</a></p>`;
}

async function pick(id, fromMap) {
  picked = id;
  selectPin?.(id);
  const s = data.stations.find(x => x.id === id);
  for (const li of list.querySelectorAll('li[data-id]')) {
    const on = li.dataset.id === id;
    li.classList.toggle('on', on);
    $('button', li).setAttribute('aria-expanded', on);
    $('.detail', li).innerHTML = '';
    if (on && fromMap) {
      const group = li.closest('details');
      if (group) group.open = true;
      li.scrollIntoView({ block: 'nearest' });
    }
  }
  applyPrice();
  if (s.kind === 'fuel') {
    $('#brand').value = [...$('#brand').options].some(o => o.value === s.brand) ? s.brand : '';
    if (lastFill && fuel() !== 'electric') workOut();
  } else {
    charger = s.brand === 'Not listed' ? 'unlisted operator' : s.brand;
    tariffs();
    $('#where').value = 'public';
    evChanged();
  }
  await detail(s, $(`[data-id="${id}"] .detail`, list));
}

async function drawMap(points) {
  const mine = ++mapRun, host = document.createElement('div');
  selectPin = null;
  $('#maphost').replaceChildren(host);
  try {
    const select = await showMap(host, data.place, points, id => mine === mapRun && pick(id, true));
    if (mine !== mapRun) return;
    selectPin = select;
    if (picked) select(picked);
  } catch (err) {
    if (mine === mapRun) $('#maphost').innerHTML = notice(err.message, 'warn');
  }
}

// The list follows what you need, even when the vehicle below runs on something else.
const TYPES = { petrol: 'fuel', diesel: 'fuel', cng: 'cng', electric: 'charger' };
const unitName = () => (data.fuel === 'cng' ? 'kg' : 'litre');
const reportedKind = s => s.price?.kind === 'reported' || s.price?.kind === 'estimate';
const dearer = s => (s.price.gap ? `${rupees(Math.abs(s.price.gap))} a ${unitName()} ${s.price.gap > 0 ? 'above' : 'below'} state-run pumps here` : '');

const stationRow = s => {
  const c = s.cost, fuelPump = s.kind === 'fuel', known = s.brand !== 'Not listed';
  const facts = [fuelPump ? 'Fuel pump' : 'EV charger', known ? (s.name.includes(s.brand) ? '' : s.brand) : s.name.startsWith('Pump,') ? '' : 'brand not known', `${s.km} km`].filter(Boolean).join(', ');
  let amount = '', more = '';
  if (reportedKind(s)) {
    amount = `<b>${s.price.kind === 'estimate' ? 'about ' : ''}${rupees(s.price.price)}</b><small>a ${unitName()}, ${s.price.kind === 'estimate' ? 'our estimate' : 'reported'}</small>`;
    more = `<small>${esc([s.price.label, dearer(s)].filter(Boolean).join('. '))}.</small>`;
  } else if (s.price?.price) {
    amount = `<b>${rupees(s.price.price)}</b><small>a ${unitName()}</small>`;
    if (c && Math.abs(c.total - c.amount) >= 0.01) more = `<small>${rupees(c.total)} for this fill, counting cards and the drive</small>`;
  } else if (fuelPump && s.price) more = `<small>${esc(s.price.label)}</small>`;
  else if (!fuelPump) {
    const t = options.tariffs.filter(x => x.brand === s.brand).map(x => x.rate);
    amount = t.length ? `<b>${t.length > 1 ? 'from ' : ''}${rupees(Math.min(...t))}</b><small>a unit, before GST</small>` : '<small>No published rate</small>';
  }
  return `<li class="option${s.id === data.best ? ' best' : ''}" data-id="${esc(s.id)}">
    <div>${known ? badge(s.brand) : ''}<button type="button" class="quiet name" aria-expanded="false">${esc(s.name)}</button>
    <span class="facts">${esc(facts)}</span>${more}</div>
    <div class="amount">${amount}</div><div class="detail"></div></li>`;
};

const groupBlock = (title, note, rows) => `<li class="group"><h3>${title}</h3>${note ? `<small>${note}</small>` : ''}
  <ul class="options">${rows.slice(0, 3).map(stationRow).join('')}</ul>
  ${rows.length > 3 ? `<details><summary>Show ${rows.length - 3} more</summary><ul class="options">${rows.slice(3).map(stationRow).join('')}</ul></details>` : ''}</li>`;

function groupedList(all) {
  const { area, own, other } = groupStations(all);
  const blocks = area.map(g => {
    const first = g.rows[0];
    return groupBlock(`${rupees(g.price)} a ${unitName()} at ${g.rows.length} ${esc(g.brands.join(', '))} pump${g.rows.length > 1 ? 's' : ''}`,
      `${esc(first.price.label)}. ${source(first.price)}`, g.rows);
  });
  if (own.length) blocks.splice(Math.min(1, blocks.length), 0, groupBlock(`Private pumps: ${esc(brandCounts(own).map(([b, n]) => `${b} ${n}`).join(', '))}`, 'They set their own price. These are the latest reported figures, not live ones.', own));
  if (other.length) blocks.push(groupBlock(other.some(s => s.kind === 'charger') ? 'Chargers and pumps without a price' : 'Pumps without a price', '', other));
  return blocks.join('');
}

// What actually moves the bill: cards, the drive, private prices and a cheaper district.
function changes() {
  const best = data.stations.find(s => s.id === data.best);
  if (!best?.cost) return '';
  const unit = unitName(), lines = [];
  for (const c of data.brandCards) {
    const near = data.stations.filter(s => s.brand === c.brand && s.cost).sort((a, b) => a.km - b.km)[0];
    if (near) lines.push(`${badge(c.brand)}${c.held ? '' : 'With the '}${esc(c.card)}${c.held ? ', which you hold,' : ','} <strong>saves ${rupees(c.saving)}</strong> on this fill against cash at ${esc(c.brand)} pumps, after the card surcharge. Nearest: ${near.km} km.`);
  }
  if (data.eff) lines.push(`Each extra km to a pump burns about ${rupees(2 / data.eff * best.price.price)}, there and back. The cheapest for you is ${best.km} km away.`);
  for (const [name] of brandCounts(data.stations.filter(reportedKind))) {
    const s = data.stations.filter(x => x.brand === name && reportedKind(x)).sort((a, b) => a.km - b.km)[0];
    if (s.price.gap > 0) lines.push(`${badge(name)}${esc(name)} was ${s.price.kind === 'estimate' ? 'likely about ' : ''}${rupees(s.price.price)}: ${esc(dearer(s))}, about <strong>${rupees(s.price.gap * best.cost.quantity)} more</strong> on this fill. ${esc(s.price.label)}.`);
  }
  const e = data.elsewhere;
  if (e) lines.push(e.saving >= 5 ? `${esc(e.district)} district is cheaper at ${rupees(e.price)} a ${unit}, ${e.km} km away. It saves about <strong>${rupees(e.saving)}</strong> on this fill${e.counted ? ' after the drive' : ', before the fuel to get there'}.`
    : `${esc(e.district)} district is cheaper at ${rupees(e.price)} a ${unit}, but it is ${e.km} km away and the drive costs as much as it saves.`);
  return lines.length ? `<h3>What changes your bill</h3><ul>${lines.map(l => `<li>${l}</li>`).join('')}</ul>` : '';
}

function renderList() {
  if (!data) return;
  const typed = filterStations(data.stations, { type: TYPES[data.fuel] });
  if (brand && !typed.some(s => s.brand === brand)) brand = '';
  $('#brands').hidden = brandCounts(typed).length < 2;
  $('.split').hidden = !typed.length;
  $('#brands').innerHTML = [['', typed.length], ...brandCounts(typed)].map(([name, n]) =>
    `<button type="button" class="pill" data-brand="${esc(name)}" aria-pressed="${name === brand}">${name && name !== 'Not listed' ? badge(name) : ''}${esc(name === '' ? 'All brands' : name === 'Not listed' ? 'Brand not known' : name)} ${n}</button>`).join('');
  const all = orderStations(filterStations(typed, { brand }), $('#order').value);
  const call = verdict(all);
  data.best = call.best?.id ?? null;
  const grouped = $('#order').value === 'cheap' && all.some(s => s.cost);
  const page = grouped ? all : all.slice(0, shown);
  if (!page.some(s => s.id === picked)) picked = null;
  $('#count').textContent = all.length ? `${data.radius > data.asked ? `None marked within ${data.asked} km, so we looked further. ` : ''}${all.length} within ${data.radius} km` : 'None on the map we use, even 60 km out.';
  $('#verdict').textContent = !call.best ? '' : `Fill at ${call.best.name}, ${call.best.km} km away: ${rupees(call.best.price.price)} a ${unitName()}.${call.close ? ' Other state-run pumps here cost about the same, so do not drive further.' : ''}`;
  $('#changes').innerHTML = changes();
  list.innerHTML = grouped ? groupedList(all) : page.map(stationRow).join('');
  $('#more').hidden = page.length >= all.length;
  const prices = all.filter(s => s.price?.kind === 'area').map(s => s.price.price);
  const usual = prices.sort((a, b) => prices.filter(x => x === b).length - prices.filter(x => x === a).length)[0];
  const byKm = [...all].sort((a, b) => a.km - b.km);
  const pinned = [...new Set([...byKm.slice(0, 80), ...byKm.filter(reportedKind).slice(0, 40), ...(call.best ? [call.best] : [])])];
  drawMap(pinned.map(s => ({ id: s.id, lat: s.lat, lon: s.lon, kind: s.kind, best: s.id === data.best, title: `${s.name}, ${s.km} km${s.price?.price ? `, ${rupees(s.price.price)}` : ''}`, text: pinText(s, usual) })));
  if (picked) pick(picked);
}

const nearParams = () => ({ ...($('#need').value === fuel() ? fillParams() : { v: 'custom', fuel: $('#need').value, mode: 'rupees', amount: 2000, cards: ticked().join(',') }), ...Object.fromEntries(new FormData($('#near'))) });

// Station prices and costs are worked out on the server, so ask again when the vehicle, amount or cards change.
function reprice() {
  clearTimeout(repriceTimer);
  if (!data) return;
  repriceTimer = setTimeout(async () => {
    const mine = ++priceRun, held = data;
    try {
      const next = await api('fuel/near', nearParams());
      if (mine !== priceRun || data !== held) return;
      data = next;
      renderList();
    } catch (err) { if (mine === priceRun) $('#verdict').textContent = err.message; }
  }, 500);
}

function savingLine(what, x) {
  if (!x) return '';
  return `<p>${x.saving >= 20 ? `<strong>${rupees(x.saving)} saved</strong> against buying the same fuel ${what}, at ${rupees(x.price)}.`
    : `Against buying the same fuel ${what} the saving is ${rupees(Math.max(0, x.saving))}. Too small to plan around.`}${x.fits === false ? ' Your tank cannot take it all at the start, so this compares prices only.' : ''}</p>`;
}

function tripResult(r) {
  const unit = r.unit, step = (s, i) => `<li class="option"><div>${s.brand === 'Not listed' ? '' : badge(s.brand)}<strong>${i + 1}. ${esc(s.name)}</strong> <span class="facts">km ${s.at} from the start, ${esc(s.district)}. ${esc(s.label)}: ${rupees(s.price)}. ${link(`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}`, 'Directions')}</span></div>
    <div class="amount"><b>${rupees(s.rupees)}</b><small>${s.litres} ${unit}</small></div></li>`;
  return `<p><strong>${r.km} km</strong>, about ${Math.floor(r.minutes / 60)} h ${r.minutes % 60} min without traffic. ${r.steps.length ? `Buy ${rupees(r.spend)} of fuel in ${r.steps.length} stop${r.steps.length > 1 ? 's' : ''} and arrive with ${r.arrive} ${unit}.` : ''}</p>
    ${r.steps.length ? `<ol class="options">${r.steps.map(step).join('')}</ol>` : ''}
    ${savingLine('at the start', r.start)}${savingLine(`at the dearest place on the way${r.dearest ? `, ${esc(r.dearest.district)}` : ''}`, r.dearest)}
    ${r.topUp ? `<p>If you still want to top up, this is the cheapest place for up to ${rupees(r.budget)}:</p><ol class="options">${step(r.topUp, 0)}</ol>${r.topUp.saving >= 20 ? `<p>${rupees(r.topUp.saving)} less than at the start.</p>` : '<p>The difference from filling at the start is too small to matter.</p>'}` : ''}
    ${r.notes.map(n => `<small>${esc(n)}</small>`).join('')}
    <small>Left out: ${r.leavesOut.map(esc).join('; ')}.</small>${source(r.route_source)}`;
}

async function planTrip(event) {
  event.preventDefault();
  const own = fillParams(), params = { ...Object.fromEntries(new FormData(event.target)), v: own.v, fuel: own.fuel, eff: $('#eff').value, tank: $('#tank').value };
  $('#tripmap').replaceChildren();
  $('#tripcredit').hidden = true;
  let r;
  await run($('#tripout'), 'Finding the road and the pumps along it', async () => tripResult(r = await api('fuel/trip', params)));
  if (!r) return;
  $('#tripcredit').hidden = false;
  const host = document.createElement('div');
  $('#tripmap').replaceChildren(host);
  const stops = r.topUp ? [r.topUp] : r.steps;
  const cheapest = Math.min(...stops.map(s => s.price));
  const points = [...stops.map((s, i) => ({ id: s.id, lat: s.lat, lon: s.lon, kind: 'fuel', best: s.price === cheapest, title: `${s.name}, ${rupees(s.price)}`, text: `${i + 1}. ₹${s.price.toFixed(2)}` })),
    { id: 'finish', lat: r.to.lat, lon: r.to.lon, kind: 'charger', title: r.to.label, text: 'Finish' }];
  try { await showMap(host, { ...r.from, text: 'Start' }, points, () => {}, { line: r.line }); } catch (err) { host.innerHTML = notice(err.message, 'warn'); }
}

function regionTable(r) {
  const here = r?.places.find(p => p.here);
  if (!r || r.places.length < 2) return '';
  const row = p => `<tr class="${p.here ? 'best' : ''}"><th scope="row">${esc(p.name)}${p.here ? '<small>You are here</small>' : ''}</th><td class="num">${rupees(p.petrol)}</td><td class="num">${rupees(p.diesel)}</td></tr>`;
  const low = r.places[0], gap = here && here.petrol - low.petrol;
  return `<details class="region"><summary>Compare petrol and diesel across ${esc(r.state)}</summary>
    <p>${gap > 0 ? `Petrol is cheapest in ${esc(low.name)}, ${rupees(gap)} a litre less than ${esc(here.name)}.` : `Petrol is cheapest in ${esc(low.name)}, at ${rupees(low.petrol)}.`}</p>
    <div class="scroll"><table class="grid"><thead><tr><th>Place</th><th class="num">Petrol</th><th class="num">Diesel</th></tr></thead><tbody>${r.places.map(row).join('')}</tbody></table></div>${source(r)}</details>`;
}

const NAMES = { petrol: 'Petrol', diesel: 'Diesel', cng: 'CNG' };
function priceTiles() {
  const known = Object.keys(NAMES).filter(f => data.prices[f]?.price);
  return `<ul class="prices">${Object.keys(NAMES).map(f => {
    const p = data.prices[f];
    return `<li${f === data.fuel ? ' class="on"' : ''}><h3>${NAMES[f]}</h3>${p?.price ? `<b>${rupees(p.price)}</b><small>a ${f === 'cng' ? 'kg' : 'litre'}</small>` : '<small>Not published here</small>'}</li>`;
  }).join('')}</ul>
  <details class="fine"><summary>Where these prices come from</summary>${known.map(f => `<small>${NAMES[f]}: ${esc(data.prices[f].label)}. ${source(data.prices[f])}</small>`).join('')}
    <small>These are district prices. Private pumps such as Shell, Nayara and Jio-bp may charge differently.</small>${data.notes.map(n => `<small>${esc(n)}</small>`).join('')}</details>`;
}

// The same Rs 2,000 fill in every district around, and whether the drive eats the saving.
function districtTable() {
  const rows = data.districts, here = data.prices[data.fuel]?.price;
  if (!here || rows.length < 2) return '';
  const unit = unitName(), litres = 2000 / here, eff = data.eff ?? 15, top = Math.max(here, ...rows.map(d => d.price)), low = rows[0].price;
  const home = data.place.district ?? data.place.city, save = d => litres * (here - d.price);
  const best = rows.map(d => ({ d, net: save(d) - 2 * d.km / eff * d.price })).sort((a, b) => b.net - a.net)[0], cheap = rows[0];
  const call = best.net > 0 ? `Worth the drive: ${best.d.district} saves about ${rupees(best.net)} on a ₹2,000 fill after the fuel to get there.`
    : low < here - 0.05 ? `${cheap.district} is cheapest, ${rupees(here - low)} a ${unit} less. That is ${rupees(save(cheap))} on a ₹2,000 fill, so top up if you are passing. A special trip costs more than it saves.`
      : 'You are already at the cheapest price around.';
  return `<section class="around"><h2>${esc(NAMES[data.fuel])} around ${esc(data.place.label.split(',')[0].replace(/^\d{6}$/, home ?? 'you'))}</h2><p class="call">${esc(call)}</p>
    <ol>${rows.map(d => {
      const gap = d.price - here, mine = Math.abs(gap) < 0.005;
      return `<li${d.price === low ? ' class="low"' : ''}><span><b>${esc(d.district)}</b><small>${esc(d.state)}, ${Math.round(d.km)} km away</small></span>
        <span class="track" style="--v:${Math.round(20 + 80 * (d.price - low) / Math.max(top - low, 0.01))}"></span>
        <span class="amt"><b>${rupees(d.price)}</b><small>${mine ? 'Same as here' : `${rupees(Math.abs(gap))} ${gap < 0 ? 'less' : 'more'}`}</small></span></li>`;
    }).join('')}</ol><small>State-run pump prices for each district. ${source(rows[0])}. Drive worked out in a straight line at ${eff} km a ${unit}${data.eff ? '' : ', our assumption'}.</small></section>`;
}

$('#near').onsubmit = async event => {
  event.preventDefault();
  $('#found').hidden = true;
  $('#regionout').innerHTML = '';
  clearTimeout(repriceTimer);
  priceRun++;
  data = null;
  await run($('#nearout'), 'Looking around you', async () => {
    data = await api('fuel/near', nearParams());
    shown = PAGE; picked = null; charger = null; brand = '';
    for (const f of ['petrol', 'diesel', 'cng']) $(`#p_${f}`).value = data.prices[f]?.price ?? '';
    $('#price').dataset.auto = '1';
    applyPrice();
    tariffs();
    $('#regionout').innerHTML = regionTable(data.region);
    return `${priceTiles()}${districtTable()}${data.unavailable.map(u => `<p class="notice notice-warn">${esc(u.name)} did not answer. ${u.url ? link(u.url, 'Check it yourself') : ''}</p>`).join('')}`;
  });
  if (data) { $('#found').hidden = false; renderList(); }
};
document.addEventListener('click', e => { if (e.target.closest('a[href="#fill"]')) $('#billbox').open = true; });
$('#radius').onchange = $('#need').onchange = () => data && $('#near').requestSubmit();
$('#order').onchange = () => { shown = PAGE; renderList(); };
$('#brands').onclick = ({ target }) => {
  const chip = target.closest('button');
  if (!chip) return;
  brand = chip.dataset.brand;
  shown = PAGE;
  renderList();
};
$('#more').onclick = () => { shown += PAGE; renderList(); };
list.onclick = ({ target }) => { const b = target.closest('button.name'); if (b) pick(b.closest('li').dataset.id); };

fill.addEventListener('change', reprice);
$('#trip').onsubmit = planTrip;
fill.onsubmit = event => { event.preventDefault(); workOut(); };
$('#vtype').onchange = () => { fillMakes(); save(); };
$('#make').onchange = () => { fillModels(); save(); };
$('#v').onchange = $('#cfuel').onchange = () => { vehicleChanged(); save(); };
for (const id of ['#vtype', '#make', '#v', '#cfuel']) $(id).addEventListener('change', () => { $('#need').value = fuel(); });
$('#mode').onchange = () => { $('#amount').value = $('#mode').value === 'rupees' ? '2000' : '20'; modeChanged(); };
$('#where').onchange = $('#evmode').onchange = $('#plan').onchange = $('#tariff').onchange = evChanged;
$('#price').oninput = () => { $('#price').dataset.auto = ''; $('#pricesource').textContent = 'Your own price.'; };
$('#price').onchange = () => { if (picked) pick(picked); };
$('#mycards').onchange = () => { usedFields(); save(); if (lastFill) workOut(); };
$('#brand').onchange = () => { if (lastFill) workOut(); };
$('#km').onchange = save;
fill.onclick = ({ target }) => { if (target.id === 'anyop') { charger = null; tariffs(); } };
$('#running').onsubmit = event => {
  event.preventDefault();
  save();
  const params = Object.fromEntries(new FormData(event.target));
  run($('#runout'), 'Comparing', async () => {
    const r = await api('fuel/running', params);
    const top = Math.max(...r.rows.map(x => x.month ?? 0));
    return `<div class="scroll"><table class="grid"><thead><tr><th>Way of running</th><th class="num">A km</th><th class="num">A month, ${esc(r.km)} km</th><th>Share of the costliest</th></tr></thead><tbody>${
      r.rows.map(x => `<tr><th scope="row">${esc(x.name)}</th>${x.month == null ? '<td colspan="3">Add a price and mileage to compare</td>'
        : `<td class="num">${rupees(x.perKm)}</td><td class="num">${rupees(x.month)}</td><td><span class="bar" style="--v:${top ? Math.round(x.month / top * 100) : 0}"></span></td>`}</tr>`).join('')
    }</tbody></table></div><small>Our estimate: price divided by mileage, times km. EV rows include the charging loss. Home rows leave out fixed charges and duty. Purchase price, servicing and insurance are not counted.</small>`;
  });
};

try {
  options = await api('fuel/options');
  const saved = readSaved((() => { try { return localStorage.getItem(KEY); } catch { return null; } })(), options.vehicles.map(v => v.id), options.cards.map(c => c.id));
  $('#rate').value = options.surchargeRate;
  $('#km').value = saved.km;
  $('#plan').insertAdjacentHTML('beforeend', options.homePlans.map(p => opt(p.id, p.name)).join(''));
  $('#mycards').insertAdjacentHTML('beforeend', options.cards.map(c => `<label><input type="checkbox" value="${esc(c.id)}"${saved.cards.includes(c.id) ? ' checked' : ''}>${esc(c.name)}</label>`).join(''));
  usedFields();
  const mine = options.vehicles.find(v => v.id === saved.v);
  if (mine) $('#vtype').value = mine.type;
  fillMakes();
  if (mine) { $('#make').value = mine.make; fillModels(); $('#v').value = mine.id; vehicleChanged(); $('#need').value = fuel(); }
  tariffs();
  modeChanged();
} catch (err) { $('#fillout').innerHTML = notice(err.message, 'error'); }
if ($('#q').value) $('#near').requestSubmit();
