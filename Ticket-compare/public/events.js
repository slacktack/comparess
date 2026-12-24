import { $, api, run, badge, esc, link, rupees, source, notice } from '/shared/ui.js';
import { pickEvents, cheapest, dayOf } from './when.js';

const host = $('#events'), dialog = $('#event');
const state = { data: null, kind: '', when: '', price: '', order: 'soon', text: '', shown: 24 };
const money = n => rupees(n).replace(/\.00$/, '');
const today = dayOf(new Date());
const date = s => new Date(s).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', ...(s.slice(0, 4) === today.slice(0, 4) ? {} : { weekday: undefined, year: 'numeric' }) });
const time = s => (s?.length > 10 && !s.includes('T00:00') ? new Date(s).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }) : '');
const when = e => (!e.starts ? 'Date on the site' : e.ends?.slice(0, 10) > today && e.starts.slice(0, 10) < today ? `On until ${date(e.ends)}` : e.ends?.slice(0, 10) > dayOf(new Date(new Date(e.starts).getTime() + 864e5)) ? `${date(e.starts)} to ${date(e.ends)}` : [date(e.starts), time(e.starts)].filter(Boolean).join(', '));
const low = e => { const n = cheapest(e); return n == null ? 'Price on the site' : n === 0 ? 'Free' : money(n); };
const picture = e => (e.image ? `<img src="${esc(e.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-name="${esc(e.name)}">` : `<span class="noart">${esc(e.name)}</span>`);

const card = e => `<li><button type="button" data-event="${esc(e.id)}"><span class="art">${picture(e)}</span>
    <span class="what"><small class="day">${esc(when(e))}</small><b>${esc(e.name)}</b><small>${esc([e.venue ?? e.area, e.km == null ? '' : `${e.km} km`].filter(Boolean).join(', '))}</small>
    <span class="cost"><b>${esc(low(e))}</b>${cheapest(e) > 0 ? '<small>onwards</small>' : ''}<span class="sites">${e.listings.map(l => badge(l.name)).join('')}</span></span>
    ${e.listings.length > 1 ? `<small class="gap">Compare ${e.listings.length} sites</small>` : ''}</span></button></li>`;

const select = (name, label, options) => `<select name="${name}" aria-label="${label}">${options.map(([v, t]) => `<option value="${v}"${v === state[name] ? ' selected' : ''}>${t}</option>`).join('')}</select>`;

function draw() {
  if (!$('#eventlist', host)) return;
  const list = $('#eventlist', host);
  if (!list) return;
  const found = pickEvents(state.data.events, state, dayOf(new Date()));
  $('#eventcount', host).textContent = found.length ? `${found.length} ${found.length === 1 ? 'event' : 'events'}` : 'Nothing matches. Change the date or price.';
  list.innerHTML = found.slice(0, state.shown).map(card).join('');
  $('#eventmore', host).hidden = found.length <= state.shown;
}

const gap = u => `<div class="gapbox"><p>${/answered (401|403|429)/.test(u.reason) ? `${esc(u.name)} does not let this site read its events, so they are missing here. They open fine on ${esc(u.name)}.` : `${esc(u.name)}: ${esc(u.reason)}`}</p>
  <a class="cta" href="${esc(u.url)}" target="_blank" rel="noopener noreferrer">See events on ${esc(u.name)}</a></div>`;

export async function showEvents(form, kind, kinds) {
  if (kind != null) state.kind = kind;
  const key = JSON.stringify(form);
  if (state.key === key && state.data) { state.shown = 24; draw(); return; }
  state.key = key;
  state.data = null;
  const mine = state.turn = {};
  await run(host, 'Looking on every ticket site', async () => {
    const data = await api('tickets/events', form);
    if (mine !== state.turn) return host.innerHTML;
    state.data = data;
    kinds(data.kinds);
    const sites = [...new Map(data.events.flatMap(e => e.listings).map(l => [l.name, l])).keys()];
    const missing = data.unavailable.filter(u => !/^Not compared|lists no events/.test(u.reason));
    if (!data.events.length) return missing.length ? missing.map(gap).join('') : notice(`No events listed for ${data.city_name ?? 'this city'} right now. Pick a bigger city near you above.`);
    return `<div class="eventhead"><h2>In ${esc(data.city_name ?? 'your city')}</h2><p id="eventcount" role="status"></p></div>
      <div class="shelf tune"><input type="search" name="text" placeholder="Artist, show or venue" aria-label="Search these events" autocomplete="off">
      ${select('when', 'When', [['', 'Any date'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['weekend', 'This weekend'], ['week', 'Next 7 days']])}
      ${select('price', 'Price', [['', 'Any price'], ['free', 'Free'], ['500', 'Under ₹500'], ['1000', 'Under ₹1,000'], ['2500', 'Under ₹2,500']])}
      ${select('order', 'Order', [['soon', 'Soonest'], ['cheap', 'Cheapest'], ['near', 'Nearest']])}</div>
      <ul class="events" id="eventlist"></ul><button type="button" class="quiet" id="eventmore">Show more</button>
      ${missing.map(gap).join('')}
      ${data.unavailable.some(u => /^Not compared/.test(u.reason)) ? `<details><summary>Sites we could not compare</summary><ul>${data.unavailable.filter(u => /^Not compared/.test(u.reason)).map(u => `<li>${link(u.url, u.name)}: ${esc(u.reason.replace('Not compared. ', ''))}</li>`).join('')}</ul></details>` : ''}
      <small class="foot">${sites.length ? `Read from ${esc(sites.join(', '))}. ` : ''}Prices are the lowest each site shows. Most add a booking fee at checkout.</small>`;
  });
  draw();
}

const tier = t => `<tr><th scope="row">${esc(t.label)}</th><td>${t.sold_out ? 'Sold out' : t.price == null ? 'On the site' : t.price === 0 ? 'Free' : money(t.price)}</td></tr>`;
const site = l => `<li><div class="siterow">${badge(l.name)}<b>${esc(l.name)}</b><span class="amt">${l.sold_out ? 'Sold out' : l.free ? 'Free' : l.price_from == null ? 'Price on the site' : `from ${money(l.price_from)}`}</span></div>
  <div data-tiers="${esc(l.platform)}"></div><a class="cta" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Book on ${esc(l.name)}</a></li>`;

async function open(id) {
  const e = state.data.events.find(x => x.id === id);
  if (!e) return;
  dialog.innerHTML = `<form method="dialog"><button class="shut" aria-label="Close">×</button></form>
    <div class="cover">${picture(e)}</div><h2 id="event-name">${esc(e.name)}</h2>
    <p class="meta"><b>${esc(when(e))}</b><br>${esc([e.venue, e.area].filter(Boolean).join(', ') || 'Venue on the site')}${e.km == null ? '' : `, ${e.km} km away`}</p>
    <p class="meta" id="extra">${esc([e.languages?.join(', '), e.age].filter(Boolean).join('. '))}</p>
    <ul class="sitelist">${e.listings.map(site).join('')}</ul>${e.listings.length > 1 ? '<small>Each site’s lowest price can be for a different ticket, such as a kids’ or guestlist entry. Compare the same type before you book.</small>' : ''}<div id="eventnote" role="status">${notice('Reading ticket types')}</div>`;
  dialog.dataset.id = id;
  dialog.showModal();
  dialog.scrollTop = 0;
  try {
    const d = await api('tickets/event', { id });
    if (dialog.dataset.id !== id) return;
    for (const t of d.tickets) {
      const box = dialog.querySelector(`[data-tiers="${CSS.escape(t.platform)}"]`);
      if (box) box.innerHTML = `${t.tiers.length ? `<table class="tiers">${t.tiers.map(tier).join('')}</table>` : ''}<small>${esc(t.fee_note ?? 'Any booking fee is added at checkout.')} ${source(t.source)}</small>`;
    }
    $('#eventnote', dialog).innerHTML = d.unavailable.map(u => notice(/answered 4/.test(u.reason) ? `${u.name} does not let this site read its ticket types. Open it to see them.` : `${u.name}: ${u.reason}`, 'warn')).join('');
  } catch (err) { if (dialog.dataset.id === id) $('#eventnote', dialog).innerHTML = notice(err.message, 'warn'); }
}

host.onclick = e => {
  const id = e.target.closest('[data-event]')?.dataset.event;
  if (id) open(id);
  else if (e.target.closest('#eventmore')) { state.shown += 24; draw(); }
};
host.oninput = e => {
  if (!(e.target.name in state)) return;
  state[e.target.name] = e.target.value;
  state.shown = 24;
  draw();
};
dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
// A picture that fails to load becomes a titled tile.
document.addEventListener('error', e => {
  if (e.target.matches?.('.art > img, .cover > img')) e.target.outerHTML = `<span class="noart">${esc(e.target.dataset.name)}</span>`;
}, true);
