import { $, api, run, badge, esc, link, rupees, source, billSlip, notice } from '/shared/ui.js';
import { showMap } from '/shared/map.js';
import { showEvents } from './events.js';
import { time12, lowest, percentFull, sectionView, fromScreen, filterCinemas, filterOptions, seatRows, seatId, describe, bestSeats } from './seats.js';

const saved = (() => { try { return JSON.parse(localStorage.getItem('tickets')) ?? {}; } catch { return {}; } })();
const state = { fees: {}, count: Math.min(10, Math.max(1, Number(saved.count) || 2)), cards: new Set(saved.cards), pins: [], offers: [] };
const remember = () => { try { localStorage.setItem('tickets', JSON.stringify({ count: state.count, cards: [...state.cards] })); } catch { /* storage off */ } };
const movies = $('#movies'), shows = $('#shows'), bar = $('#bar'), find = $('#find');
const panel = Object.assign(document.createElement('div'), { className: 'panel' });

const day = d => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
const mins = n => (n ? `${Math.floor(n / 60)}h ${n % 60}m` : null);
const poster = (m, lazy = true) => (m.poster
  ? `<img class="poster" src="${esc(m.poster)}" alt="Poster of ${esc(m.name)}" width="160" height="240"${lazy ? ' loading="lazy"' : ''} referrerpolicy="no-referrer" data-name="${esc(m.name)}">`
  : `<span class="poster">${esc(m.name)}</span>`);
// A poster that fails to load becomes the plain titled tile.
document.addEventListener('error', e => {
  if (e.target.matches?.('img.poster')) e.target.outerHTML = `<span class="poster">${esc(e.target.dataset.name)}</span>`;
  else if (e.target.matches?.('img.logo')) e.target.remove();
}, true);

const missing = list => (list?.length ? list.map(u => notice(`${u.name}: ${u.reason}`, 'warn') + `<p>${link(u.url, `Open ${u.name}`)}</p>`).join('') : '');

api('tickets/cities').then(({ cities }) => find.elements.city.insertAdjacentHTML('beforeend',
  cities.map(c => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join(''))).catch(() => {});
api('tickets/offers').then(d => { state.offers = d.offers; drawBlocked(); if (panel.isConnected) drawSide(); if ($('#quick')) quick(); }).catch(() => {});

// The location box is optional once a city is picked.
find.elements.city.onchange = () => { $('#q').required = !find.elements.city.value; };

// Movies have seats and cinemas; everything else is one list from every ticket site.
const TABS = [['movies', 'Movies'], ['', 'All events'], ['comedy', 'Comedy'], ['music', 'Concerts'], ['theatre', 'Theatre'], ['festival', 'Festivals'], ['nightlife', 'Nightlife'], ['workshop', 'Workshops'], ['sport', 'Sport'], ['other', 'More']];
const wanted = new URLSearchParams(location.search).get('show');
state.tab = TABS.some(([id]) => id === wanted) ? wanted : wanted === 'all' ? '' : 'movies';
const tabs = $('#tabs');
function drawTabs(kinds) {
  if (kinds) state.kinds = new Map(kinds.map(k => [k.id, k.count]));
  const left = tabs.scrollLeft;
  tabs.innerHTML = TABS.filter(([id]) => !state.kinds || !id || id === 'movies' || id === state.tab || state.kinds.has(id))
    .map(([id, name]) => `<button type="button" class="pill" data-tab="${id}" aria-pressed="${id === state.tab}">${name}${state.kinds?.get(id) ? `<small>${state.kinds.get(id)}</small>` : ''}</button>`).join('');
  tabs.scrollLeft = left;
}
drawTabs();
tabs.onclick = e => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  const { tab } = b.dataset;
  state.tab = tab;
  history.replaceState(null, '', tab === 'movies' ? location.pathname : `?show=${tab || 'all'}`);
  drawTabs();
  $('[aria-pressed=true]', tabs).scrollIntoView({ block: 'nearest', inline: 'center' });
  bar.hidden = true;
  if (find.checkValidity()) search();
};

find.onsubmit = e => { e.preventDefault(); state.films = null; search(); };
async function search() {
  const form = Object.fromEntries(new FormData(find)), film = state.tab === 'movies';
  $('#films').hidden = !film;
  $('#events').hidden = film;
  if (!film) return showEvents(form, state.tab, drawTabs);
  const key = JSON.stringify(form);
  if (state.films === key) return;
  state.films = key;
  shows.innerHTML = '';
  closePanel();
  await run(movies, 'Finding movies', async () => {
    const data = await api('tickets/movies', form);
    Object.assign(state, { city: data.city, cityName: data.city_name, point: data.point, from: data.from, pins: [] });
    return `<h2>Movies in ${esc(data.city_name ?? '')}</h2>${data.movies.length > 3 ? '<input type="search" name="filter" autocomplete="off" aria-label="Filter movies" placeholder="Find a movie">' : ''}
      <ul class="posters">${data.movies.map(m => `<li data-title="${esc(m.name.toLowerCase())}"><button type="button" aria-pressed="false" data-movie="${esc(m.id)}">${poster(m)}<b>${esc(m.name)}</b><small>${
        esc([m.languages.join(', '), m.certificate, mins(m.minutes)].filter(Boolean).join(', '))}</small></button></li>`).join('')}</ul>
      <p class="none" hidden>No movie matches that name.</p>${data.movies.length ? missing(data.unavailable) : browseView(data.unavailable)}`;
  });
  if ($('#quick')) quick();
}

movies.oninput = e => {
  if (e.target.closest('#quick')) return;
  const want = e.target.value.trim().toLowerCase();
  let left = 0;
  for (const li of movies.querySelectorAll('[data-title]')) left += !(li.hidden = !li.dataset.title.includes(want));
  $('.none', movies).hidden = left > 0;
};

// District answers visitors but not every server, so its own page is shown and the price is typed.
function browseView(unavailable) {
  const u = unavailable.find(x => x.name === 'District');
  if (!u) return missing(unavailable);
  const today = new Date().toLocaleDateString('en-CA');
  return `<div class="cols browse"><div><h3>1. Pick your show and seats</h3><p>This is District's own page. ${link(u.url, 'Open it full size')}</p>
      <div class="live"><iframe src="${esc(u.url)}" title="Movies on District" referrerpolicy="no-referrer"></iframe></div></div>
    <form id="quick"><h3>2. See what your card saves</h3>
      <div class="pair"><label>Ticket price (₹)<input name="price" type="number" inputmode="decimal" min="1" max="10000" step="0.01" value="250"></label>
      <label>Show date<input name="date" type="date" min="${today}" value="${today}"></label></div>
      <div class="count" role="group" aria-label="Tickets"><b>Tickets</b><button type="button" class="quiet" data-step="-1" aria-label="One ticket fewer">−</button><output>${state.count}</output><button type="button" class="quiet" data-step="1" aria-label="One ticket more">+</button></div>
      <p id="quickout" role="status"></p><div class="deck"></div></form></div>`;
}

async function quick() {
  const form = $('#quick'), out = $('#quickout'), mine = state.quick = {};
  if (!form) return;
  try {
    const { total, cards } = await api('tickets/cards', { price: form.price.value, count: state.count, date: form.date.value });
    if (mine !== state.quick) return;
    const rows = cards.map(c => ({ ...c, offer: state.offers.find(o => o.id === c.id) })).filter(c => c.offer).sort((a, b) => (b.saving ?? 0) - (a.saving ?? 0));
    const best = rows.find(c => c.saving && state.cards.has(c.id));
    out.innerHTML = best ? `<b>${rupees(best.pay)}</b> with your ${esc(`${best.offer.bank} ${best.offer.card}`)} on ${esc(best.offer.platform)}, instead of ${rupees(total)}. Booking fee is extra.`
      : `<b>${rupees(total)}</b> for ${state.count} without a card offer. Booking fee is extra. Tick the cards you hold.`;
    $('.deck', form).innerHTML = rows.map(c => bankCard(c.offer)).join('');
    for (const c of rows) {
      const card = form.querySelector(`[data-offer="${CSS.escape(c.id)}"]`);
      card.classList.toggle('none', !c.saving);
      $('[data-saves]', card).textContent = `On ${c.offer.platform}. ${c.saving ? `Saves ${rupees(c.saving)}, you pay ${rupees(c.pay)}` : c.reason}`;
    }
  } catch (err) { if (mine === state.quick) out.textContent = err.message; }
}
movies.onsubmit = e => e.preventDefault();
movies.onchange = e => {
  const { name, value, checked } = e.target;
  if (!e.target.closest('#quick')) return;
  if (name === 'card') { state.cards[checked ? 'add' : 'delete'](value); remember(); }
  quick();
};

movies.onclick = async e => {
  const step = e.target.closest('[data-step]');
  if (step) {
    state.count = Math.min(10, Math.max(1, state.count + Number(step.dataset.step)));
    $('#quick output').textContent = state.count;
    remember();
    quick();
    return;
  }
  const b = e.target.closest('[data-movie]');
  if (!b) return;
  for (const x of movies.querySelectorAll('[data-movie]')) x.setAttribute('aria-pressed', x === b);
  state.movie = b.dataset.movie;
  state.pins = [];
  closePanel();
  await run(shows, 'Loading shows', async () => {
    state.data = await api('tickets/shows', { city: state.city, movie: state.movie, from: state.from, ...state.point });
    state.filter = { language: '', format: '', after: '', order: 'near' };
    return showsView();
  });
  drawList();
  drawBlocked();
  shows.scrollIntoView();
};

function hero() {
  const { movie, info } = state.data;
  const line = [info.certificate, info.running_time, info.languages?.join(', '), info.genres?.join(', ')].filter(Boolean).join(', ');
  return `<div class="hero">${poster({ name: movie.name, poster: info.poster ?? movie.poster }, false)}<div><h2>${esc(movie.name)}</h2>
    ${line ? `<p>${esc(line)}</p>` : ''}${info.release_date ? `<p>Released ${esc(day(info.release_date))}</p>` : ''}
    ${info.cast?.length ? `<p>Cast: ${esc(info.cast.join(', '))}</p>` : ''}
    ${info.ratings?.length ? `<p>${info.ratings.map(r => esc(`${r.source} rates it ${r.value} out of ${r.out_of}`)).join('. ')}.</p>` : ''}</div></div>`;
}

function showsView() {
  const { movie, cinemas, languages, unavailable, distance_note, source: src } = state.data;
  const all = cinemas.flatMap(c => c.shows);
  if (!all.length) return `${hero()}${notice('No shows listed for this date. Check District for later dates, or try another movie or city.', 'warn')}${missing(unavailable)}<div id="blocked"></div>`;
  const options = filterOptions(cinemas);
  const select = (name, label, first) => (options[name].length ? `<label>${label}<select name="${name}"><option value="${name === 'order' ? 'near' : ''}">${first}</option>${
    options[name].map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select></label>` : '');
  const other = languages.filter(l => !all.some(s => s.language === l));
  return `${hero()}<p><b>${esc([...new Set(all.map(s => s.date))].map(day).join(', '))}</b>. District's default language and format only. ${
    link(movie.url, `See other dates${other.length ? `, ${other.join(' and ')}` : ''} and formats on District`)}</p>
    <form class="ask filters">${select('language', 'Language', 'Any')}${select('format', 'Format', 'Any')}${select('after', 'Time', 'Any time')}${select('order', 'Order', 'Nearest first')}</form>
    ${distance_note ? `<p>${esc(distance_note)}</p>` : ''}<div id="map"></div><ul class="options" id="cinemas"></ul>${source(src)}
    <div id="pins"></div>${missing(unavailable)}<div id="blocked"></div>`;
}

function timeButton(s) {
  const full = percentFull(s.areas), low = lowest(s.areas);
  return `<button type="button" data-show="${esc(s.id)}" aria-pressed="${s.id === state.show}"><b>${time12(s.time)}</b><small>${esc(s.format ?? '')}</small><small>${
    low == null ? 'Price not published' : `from ${rupees(low).replace(/\.00$/, '')}`}</small><small>${full == null ? '' : full >= 80 ? `<span class="nearly">Nearly full</span>` : `${full}% full`}</small></button>`;
}

async function drawList() {
  const host = $('#cinemas');
  if (!host) return;
  const list = filterCinemas(state.data.cinemas, state.filter);
  host.innerHTML = list.length ? list.map(c => `<li class="option" data-cinema="${esc(c.id)}"><h3>${
    c.logo ? `<img class="logo" src="${esc(c.logo)}" alt="" width="28" height="28" loading="lazy" referrerpolicy="no-referrer">` : ''}${esc(c.name)}</h3>
    <span>${c.km == null ? '' : `${c.km} km away`}</span><ul class="times">${c.shows.map(s => `<li>${timeButton(s)}</li>`).join('')}</ul></li>`).join('')
    : `<li class="option">${notice('No shows match. Change a filter.', 'warn')}</li>`;
  const open = host.querySelector(`[data-show="${CSS.escape(state.show ?? '')}"]`);
  if (open) open.closest('[data-cinema]').append(panel);
  else closePanel();
  drawMap(list);
}

async function drawMap(list) {
  const box = $('#map');
  const places = list.filter(c => c.lat != null && c.lon != null);
  if (!places.length) { box.innerHTML = ''; return; }
  const host = document.createElement('div');
  const { origin } = state.data;
  host.classList.toggle('noyou', origin?.kind !== 'you');
  box.replaceChildren(host);
  try {
    state.select = await showMap(host, origin ?? places[0], places.map(c => {
      const low = lowest(c.shows.flatMap(s => s.areas));
      return { id: c.id, lat: c.lat, lon: c.lon, text: low == null ? 'No price' : `₹${low}`, title: `${c.name}${low == null ? '' : `, from ₹${low}`}` };
    }), id => {
      // The pin shows the lowest price, so open the show and section that have it.
      const priced = places.find(c => c.id === id).shows.map(s => ({ id: s.id, low: lowest(s.areas) })).filter(s => s.low != null);
      const show = priced.sort((a, b) => a.low - b.low)[0];
      if (show) openShow(show.id, show.low);
      else shows.querySelector(`[data-cinema="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' });
    });
  } catch (err) { box.innerHTML = notice(err.message, 'warn'); }
}

function drawBlocked() {
  const box = $('#blocked');
  if (!box || !state.data) return;
  const also = state.offers.filter(o => state.cards.has(o.id) && state.data.blocked.some(b => b.platform === o.key));
  box.innerHTML = `<h2>Not priced here</h2><p>${state.data.blocked.map(b => link(b.url, b.name)).join(', ')}. These sites do not let us read prices, so check them yourself.${
    also.length ? ` ${esc(`Offers also exist there for: ${also.map(o => `${o.name} on ${o.platform}`).join('; ')}.`)}` : ''}</p>`;
}

function closePanel() {
  panel.remove();
  Object.assign(state, { show: null, seats: null, bill: null, picked: [], section: null });
  bar.hidden = true;
}

async function openShow(id, wanted = null) {
  const li = shows.querySelector(`[data-show="${CSS.escape(id)}"]`)?.closest('[data-cinema]');
  if (!li) return;
  Object.assign(state, { show: id, seats: null, bill: null, picked: [], suggested: [], section: null, fees: {} });
  bar.hidden = true;
  for (const x of shows.querySelectorAll('.times [data-show]')) x.setAttribute('aria-pressed', x.dataset.show === id);
  state.select?.(li.dataset.cinema);
  const cinema = state.data.cinemas.find(c => c.id === li.dataset.cinema);
  li.append(panel);
  panel.innerHTML = `<div class="strip" role="group" aria-label="Other show times here">${cinema.shows.map(s => {
    const full = percentFull(s.areas);
    return `<button type="button" data-strip="${esc(s.id)}" aria-current="${s.id === id}"><b>${time12(s.time)}</b><small>${esc(s.format ?? '')}</small>${full >= 80 ? '<small class="nearly">Nearly full</small>' : ''}</button>`;
  }).join('')}</div><div class="cols"><div class="stage" aria-live="polite"></div><aside class="side"></aside></div>`;
  panel.scrollIntoView({ block: 'start' });
  $('[aria-current="true"]', panel)?.focus({ preventScroll: true });
  await run($('.stage', panel), 'Reading seats. A cinema’s own map can take 15 seconds.', async () => {
    const data = await api('tickets/seats', { city: state.city, movie: state.movie, show: id });
    if (state.show !== id) return '';
    state.seats = data;
    if (wanted != null && !data.map) state.section = data.sections.find(a => a.price === wanted)?.code ?? null;
    return stage();
  });
  if (state.show !== id) return;
  drawSide();
}

const SCREEN = side => `<div class="screen ${side}"><svg viewBox="0 0 300 30" preserveAspectRatio="none" aria-hidden="true"><path d="M8 4Q150 26 292 4L298 12Q150 40 2 12Z" fill="#b9c4e2" stroke="#1a2580" stroke-width="2"/></svg>Screen this way</div>`;

function seatButton(row, seat) {
  const id = seatId(row, seat);
  const words = { free: 'free', sold: 'sold', unknown: 'not known' }[seat.status];
  const picked = state.picked.includes(id);
  const face = picked ? esc(seat.n) : seat.status === 'sold' ? '×' : seat.status === 'unknown' ? '?' : esc(seat.n);
  return `<button type="button" tabindex="-1" class="seat ${seat.status}${state.suggested.includes(id) ? ' suggested' : ''}" style="grid-column:${seat.col - state.seats.map.min + 2}" data-seat="${id}" aria-pressed="${picked}"${
    seat.status === 'free' ? '' : ' aria-disabled="true"'} aria-label="Row ${esc(row.name)}, seat ${esc(seat.n ?? 'unnumbered')}, ${words}${row.section.price ? `, Rs ${row.section.price}` : ''}">${face}</button>`;
}

function hall() {
  const { map } = state.seats;
  const rows = seatRows(map);
  const at = new Date(map.read_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  const body = map.sections.map((section, s) => `<h4>${esc(section.label)}, ${section.price ? rupees(section.price) : 'price not published'}</h4>${
    section.rows.map((row, r) => {
      const space = '<div class="seatrow space" aria-hidden="true"></div>'.repeat(row.blank);
      if (!row.seats.length) return `${space}<div class="seatrow space" aria-hidden="true"></div>`;
      const tagged = { ...row, section, s, r };
      return `${space}<div class="seatrow"><span class="rowname" aria-hidden="true">${esc(row.name)}</span>${row.seats.map(x => seatButton(tagged, x)).join('')}</div>`;
    }).join('')}`).join('');
  const legend = [['free', '1', 'Free'], ['sold', '×', 'Sold'], ['picked', '1', 'Picked'], ['suggested', '1', 'Suggested'],
    ...(rows.some(r => r.seats.some(x => x.status === 'unknown')) ? [['unknown', '?', 'Not known']] : [])];
  return `<div class="tools"><button type="button" data-best>Find the best seats together</button><button type="button" class="quiet" data-take hidden>Pick the suggested seats</button></div>
    <small class="rule">Suggests free seats side by side in the middle of a row, about two thirds back from the screen.</small>
    <div class="hall" style="--cols:${map.max - map.min + 1}"><div class="inner" role="group" aria-label="Seat map. Use arrow keys to move between seats.">${map.screen === 'top' ? SCREEN('top') : ''}${body}${map.screen === 'top' ? '' : SCREEN('bottom')}</div></div>
    <ul class="legend">${legend.map(([cls, face, name]) => `<li><span class="seat ${cls}"${cls === 'picked' ? ' aria-pressed="true"' : ''}>${face}</span>${name}</li>`).join('')}</ul>
    <small>View only, read from ${esc(map.name.replace(' direct', ''))} at ${esc(at)}. Choose your seats again and pay on ${link(map.url, 'the cinema’s site')}.</small>`;
}

const counts = a => (a.left == null || a.total == null ? 'Seats left not published' : `${a.left} of ${a.total} left`);
const pinButton = a => `<button type="button" class="quiet" data-pin="${esc(a.code)}">Pin ${esc(a.label.toLowerCase())} to compare</button>`;

// District's page in the frame is loaded by the visitor's browser; we read nothing from it.
// Drawn when a cinema publishes counts per section but not seat positions.
function house() {
  const { sections, link: url } = state.seats;
  const { list, usual } = fromScreen(sectionView(sections));
  const chosen = list.find(a => a.code === state.section);
  return `<div class="house">${SCREEN('top')}${list.map((a, i) => `<button type="button" class="tier" data-section="${esc(a.code)}" aria-pressed="${a.code === state.section}"${a.price == null ? ' disabled' : ''}
      style="--w:${list.length > 1 ? Math.round(72 + 28 * i / (list.length - 1)) : 90}%;--h:${Math.min(9, 3.75 + (a.total ?? 40) / 40)}rem;--sold:${a.full ?? 0}%">
      <b>${esc(a.label)}</b><span>${a.price == null ? 'Price not published' : rupees(a.price).replace(/\.00$/, '')}</span><small>${counts(a)}${a.full >= 80 ? ', nearly full' : ''}</small></button>`).join('')}<small>Back of the hall</small></div>
    <small>Click a section to price it. The darker part shows how much is sold, not which seats. ${usual ? 'Sections are in the usual order for their names.' : 'Sections are in the order District lists them, which may not be front to back.'}</small>
    <p data-pinhost>${chosen ? pinButton(chosen) : ''}</p>
    ${/^https:/.test(url ?? '') ? `<div class="live"><h4>Live seats</h4><p>This is District's own page, so close its welcome message to see each seat. If it stays blank, ${link(url, 'open it in its own tab')}, and pay there too.</p>
    <iframe src="${esc(url)}" title="Live seat map on District" referrerpolicy="no-referrer" loading="lazy"></iframe></div>` : ''}`;
}

function blocks() {
  if (!state.seats.map) return house();
  return `<ul class="sections">${sectionView(state.seats.sections).map(a => `<li><b>${esc(a.label)}</b><div>${a.price == null ? 'Price not published' : rupees(a.price)}</div><small>${counts(a)}</small>
    ${a.full == null ? '' : `<span class="bar" style="--v:${a.full}"></span>`}${a.price == null ? '' : pinButton(a)}</li>`).join('')}</ul>`;
}

function stage() {
  const { map, sections, unavailable, source: src } = state.seats;
  return `${missing(unavailable)}${map ? `${hall()}<h4>District's counts for this show</h4>` : ''}${sections.length ? blocks() : ''}${src ? source(src) : ''}`;
}

const BANKS = { 'Axis Bank': '#8f1444', 'IDFC FIRST Bank': '#8e1b22', HSBC: '#3b3f46', 'ICICI Bank': '#a4381c', 'RBL Bank': '#1f3f8f', 'SBI Card': '#22557f', Kotak: '#a3141b' };
const drawnCard = o => `<span class="bank">${badge(o.bank)}${esc(o.bank)}</span><i aria-hidden="true"></i><b>${esc(o.card)}</b>`;
const bankCard = o => `<label class="bankcard" data-offer="${esc(o.id)}" style="--bank:${BANKS[o.bank] ?? '#1a2580'}"><span class="face">${
  o.image ? `<img src="${esc(o.image.url)}" alt="" loading="lazy" referrerpolicy="no-referrer" style="scale:${Number(o.image.zoom ?? 1)};transform-origin:${esc(o.image.at ?? 'center')}">` : drawnCard(o)}</span>
  <span class="deal"><input type="checkbox" name="card" value="${esc(o.id)}"${state.cards.has(o.id) ? ' checked' : ''}><span><b>${esc(`${o.bank} ${o.card}`)}</b>${esc(o.benefit)}<small data-saves></small></span></span></label>`;
// The banks host these pictures; if one stops loading, draw the card instead.
document.addEventListener('error', e => {
  if (e.target.matches?.('.face > img')) e.target.parentNode.innerHTML = drawnCard(state.offers.find(o => o.id === e.target.closest('[data-offer]').dataset.offer));
}, true);

function drawSide() {
  const side = $('.side', panel);
  if (!side || !state.seats) return;
  const here = new Set(['district', ...(state.seats.map ? [state.seats.map.platform] : [])]);
  const usable = state.offers.filter(o => here.has(o.key)), other = state.offers.filter(o => !here.has(o.key));
  const otherNames = [...new Set(other.map(o => o.platform))].join(' and ');
  side.innerHTML = `<div class="count" role="group" aria-label="Tickets"><b>Tickets</b><button type="button" class="quiet" data-count="-1" aria-label="One ticket fewer">−</button><output>${state.count}</output><button type="button" class="quiet" data-count="1" aria-label="One ticket more">+</button></div>
    <fieldset class="wallet"><legend>Which cards do you hold?</legend><div class="deck">${usable.map(bankCard).join('')}</div></fieldset>
    ${other.length ? `<details class="wallet"${other.some(o => state.cards.has(o.id)) ? ' open' : ''}><summary>${other.length} card offers on ${esc(otherNames)}</summary><small>These work only on those apps, so they are not taken off the bill here.</small><div class="deck">${other.map(bankCard).join('')}</div></details>` : ''}
    ${state.seats.show?.format?.includes('3D') ? '<small>3D show: glasses may cost extra.</small>' : ''}<div id="bill" aria-live="polite"></div>`;
  price();
}

// What each card would take off this exact booking, biggest saving first.
function drawSavings({ options }) {
  const saves = Object.assign({}, ...options.map(o => o.cards)), deck = $('.wallet .deck', panel);
  for (const card of panel.querySelectorAll('[data-offer]')) {
    const found = saves[card.dataset.offer], other = state.offers.find(o => o.id === card.dataset.offer);
    $('[data-saves]', card).textContent = found ? (found.saving ? `Saves ${rupees(found.saving)} on this booking` : found.reason) : `On ${other.platform}`;
    card.classList.toggle('none', !found?.saving);
  }
  deck?.append(...[...deck.children].sort((a, b) => (saves[b.dataset.offer]?.saving ?? 0) - (saves[a.dataset.offer]?.saving ?? 0)));
}

const picks = () => (state.picked.length ? { seats: state.picked.join(',') } : state.section ? { picks: `${state.section}:${state.count}` } : null);

async function price() {
  const out = $('#bill', panel);
  if (!out) return;
  const what = picks();
  bar.hidden = true;
  if (!what) { out.innerHTML = notice(state.seats.map ? 'Pick seats on the map to see the bill.' : 'Choose a section to see the bill.'); return; }
  const ticket = state.ticket = {};
  out.innerHTML = notice('Working out the total');
  try {
    const fees = Object.fromEntries(Object.entries(state.fees).map(([k, v]) => [`fee_${k}`, v]));
    const data = await api('tickets/price', { city: state.city, movie: state.movie, show: state.show, cards: [...state.cards].join(','), ...what, ...fees });
    if (ticket !== state.ticket) return;
    state.bill = data;
    out.innerHTML = billView(data);
    drawSavings(data);
    drawBar();
  } catch (err) {
    if (ticket === state.ticket) out.innerHTML = notice(err.message, 'error');
  }
}

function facts() {
  if (!state.picked.length) return '';
  const { seats, together } = describe(state.seats.map, state.picked);
  return `<ul>${seats.map(s => `<li>${esc(`${s.name}: row ${s.row}, number ${s.from_screen} of ${s.rows} rows counting from the screen, ${s.across}. ${s.section}.`)}</li>`).join('')}</ul>${
    together == null ? '' : `<p>${together ? 'These seats are side by side.' : 'These seats are not all side by side.'}</p>`}`;
}

function billView({ options, unavailable }) {
  const allFinal = options.every(o => o.final);
  return `${facts()}${options.map((o, i) => `<h3>${esc(o.name)}${i === 0 && options.length > 1 ? `<small>Lowest${allFinal ? '' : ' before booking fees'}</small>` : ''}</h3>
    <small>Tickets ${o.ticket_excl_gst == null ? '' : `${rupees(o.ticket_excl_gst)} before GST, `}${rupees(o.ticket_incl_gst)} with GST.</small>
    ${billSlip(o.slip, o.total_label)}
    <form class="fee" data-platform="${esc(o.platform)}"><label>${o.fee_source === 'published' ? 'Change if checkout shows a different fee, including its GST' : 'Fee shown at checkout, including its GST'}<input name="fee" type="number" min="0" max="9999" step="0.01" value="${esc(state.fees[o.platform] ?? '')}"></label><button class="quiet">${o.fee_source === 'published' ? 'Use this fee' : 'Add fee'}</button></form>
    ${o.offers.length ? `<details><summary>Your card offers</summary><ul>${o.offers.map(f => `<li><b>${esc(f.name)}</b>: ${f.applied ? `applied, saves ${rupees(f.saving)}` : `${f.saving ? `would save ${rupees(f.saving)}. ` : ''}${esc(f.reason)}`}${
      f.condition ? `<small>If you qualify: ${esc(f.condition)}</small>` : ''}${f.note ? `<small>${esc(f.note)}</small>` : ''}${source(f)}</li>`).join('')}</ul></details>` : ''}
    <p>${link(o.url, `Choose seats and pay on ${o.name.replace(' direct', '')}`)}</p>${source(o.source)}`).join('')}${missing(unavailable)}`;
}

function drawBar() {
  const best = state.bill?.options[0];
  bar.hidden = !best;
  if (bar.hidden) return;
  const names = state.picked.length ? describe(state.seats.map, state.picked).seats.map(s => s.name) : [];
  const what = names.length ? `${names.length} ${names.length > 1 ? 'seats' : 'seat'}: ${names.join(', ')}` : `${state.count} x ${best.items[0].label.toLowerCase()}`;
  bar.innerHTML = `<span>${esc(what)}</span>
    <span><b>${rupees(best.slip.total)}</b> ${esc(`${best.total_label.toLowerCase()}, on ${best.name}`)}</span><button type="button" class="quiet">See the bill</button>`;
}
bar.onclick = e => { if (e.target.closest('button')) $('#bill', panel)?.scrollIntoView(); };

// Pinned choices, priced for the current ticket count and cards.
async function drawPins() {
  const box = $('#pins');
  if (!box) return;
  if (!state.pins.length) { box.innerHTML = ''; return; }
  const run = state.pinRun = {};
  const totals = await Promise.all(state.pins.map(p => api('tickets/price', { city: state.city, movie: state.movie, show: p.show, picks: `${p.code}:${state.count}`, cards: [...state.cards].join(',') })
    .then(d => d.options[0], () => null)));
  if (run !== state.pinRun) return;
  box.innerHTML = `<h2>Your pinned choices, ${state.count} ${state.count > 1 ? 'tickets' : 'ticket'}</h2><div class="scroll"><table class="grid"><thead><tr>${
    ['Cinema', 'Distance', 'Time', 'Format', 'Section', 'Per seat', 'Seats left', 'Total after your card', ''].map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${
    state.pins.map((p, i) => `<tr><td>${esc(p.cinema)}</td><td>${p.km == null ? 'Unknown' : `${p.km} km`}</td><td>${esc(time12(p.time))}</td><td>${esc(p.format)}</td><td>${esc(p.label)}</td>
    <td class="num">${rupees(p.price)}</td><td class="num">${esc(p.left ?? 'Unknown')}</td><td class="num">${totals[i] ? `${rupees(totals[i].slip.total)}<small>${esc(`${totals[i].total_label}, ${totals[i].name}`)}</small>` : 'Not available'}</td>
    <td><button type="button" class="quiet" data-unpin="${i}">Remove</button></td></tr>`).join('')}</tbody></table></div>`;
}

function pin(code) {
  if (state.pins.length >= 4) return alert('You can pin up to 4 choices. Remove one first.');
  if (state.pins.some(p => p.show === state.show && p.code === code)) return;
  const cinema = state.data.cinemas.find(c => c.shows.some(s => s.id === state.show));
  const show = cinema.shows.find(s => s.id === state.show), a = show.areas.find(x => x.code === code);
  state.pins.push({ show: show.id, code, cinema: cinema.name, km: cinema.km, time: show.time, format: show.format, label: a.label, price: a.price, left: a.left });
  drawPins();
}

function togglePick(id) {
  const button = $(`[data-seat="${id}"]`, panel);
  if (!button || button.getAttribute('aria-disabled')) return;
  const at = state.picked.indexOf(id);
  if (at >= 0) state.picked.splice(at, 1);
  else if (state.picked.length < 10) state.picked.push(id);
  else return alert('You can pick up to 10 seats.');
  button.setAttribute('aria-pressed', state.picked.includes(id));
  // The count follows the seats. A typed fee belongs to the old selection.
  state.fees = {};
  const count = state.picked.length;
  if (count && count !== state.count) {
    state.count = count;
    const select = $('select[name="count"]', panel);
    if (select) select.value = String(count);
    remember();
    drawPins();
  }
  price();
}

function suggest() {
  const ids = bestSeats(state.seats.map, state.count);
  state.suggested = ids ?? [];
  for (const b of panel.querySelectorAll('[data-seat]')) b.classList.toggle('suggested', state.suggested.includes(b.dataset.seat));
  $('[data-take]', panel).hidden = !ids;
  if (ids) $(`[data-seat="${ids[0]}"]`, panel).scrollIntoView({ block: 'nearest', inline: 'center' });
  $('.rule', panel).textContent = ids
    ? `Suggested ${describe(state.seats.map, ids).seats.map(s => s.name).join(', ')}: free seats side by side in the middle of a row, about two thirds back from the screen.`
    : `No ${state.count} free seats side by side are left. Lower the ticket count or try another show.`;
}

shows.onclick = e => {
  const t = sel => e.target.closest(sel);
  let b;
  if ((b = t('[data-show]'))) openShow(b.dataset.show);
  else if ((b = t('[data-strip]'))) openShow(b.dataset.strip);
  else if ((b = t('[data-seat]'))) togglePick(b.dataset.seat);
  else if (t('[data-best]')) suggest();
  else if (t('[data-take]')) {
    const want = [...state.suggested];
    for (const id of [...state.picked]) togglePick(id);
    for (const id of want) togglePick(id);
  } else if ((b = t('[data-section]'))) {
    state.section = b.dataset.section;
    state.fees = {};
    for (const x of panel.querySelectorAll('[data-section]')) x.setAttribute('aria-pressed', x === b);
    $('[data-pinhost]', panel).innerHTML = pinButton(state.seats.sections.find(a => a.code === state.section));
    price();
  } else if ((b = t('[data-count]'))) setCount(state.count + Number(b.dataset.count));
  else if ((b = t('[data-pin]'))) pin(b.dataset.pin);
  else if ((b = t('[data-unpin]'))) { state.pins.splice(Number(b.dataset.unpin), 1); drawPins(); }
};

function setCount(n) {
  state.count = Math.min(10, Math.max(1, n));
  Object.assign(state, { fees: {}, suggested: [], picked: [] });
  $('.count output', panel).textContent = state.count;
  for (const b of panel.querySelectorAll('[data-seat]')) { b.classList.remove('suggested'); b.setAttribute('aria-pressed', 'false'); }
  remember();
  drawPins();
  price();
}

shows.onchange = e => {
  const { name, value, checked } = e.target;
  if (name === 'card') state.cards[checked ? 'add' : 'delete'](value);
  else if (name in (state.filter ?? {})) { state.filter[name] = value; drawList(); return; }
  else return;
  remember();
  drawBlocked();
  drawPins();
  price();
};

shows.onsubmit = e => {
  e.preventDefault();
  const { platform } = e.target.dataset;
  if (!platform) return;
  state.fees[platform] = new FormData(e.target).get('fee');
  price();
};

// Arrow keys move between seats; one seat at a time is in the tab order.
shows.addEventListener('keydown', e => {
  const seat = e.target.closest?.('[data-seat]');
  const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
  if (!seat || !step) return;
  e.preventDefault();
  const rows = [...panel.querySelectorAll('.seatrow:not(.space)')];
  const r = rows.indexOf(seat.parentElement);
  const inRow = [...seat.parentElement.querySelectorAll('[data-seat]')];
  const col = Number(seat.style.gridColumnStart);
  const next = step[1] ? inRow[inRow.indexOf(seat) + step[1]]
    : [...(rows[r + step[0]]?.querySelectorAll('[data-seat]') ?? [])].sort((a, b) => Math.abs(a.style.gridColumnStart - col) - Math.abs(b.style.gridColumnStart - col))[0];
  next?.focus();
});
shows.addEventListener('focusin', e => {
  if (!e.target.matches('[data-seat]')) return;
  for (const b of panel.querySelectorAll('[data-seat][tabindex="0"]')) b.tabIndex = -1;
  e.target.tabIndex = 0;
});
new MutationObserver(() => {
  const first = $('[data-seat]', panel);
  if (first && !$('[data-seat][tabindex="0"]', panel)) first.tabIndex = 0;
}).observe(panel, { childList: true, subtree: true });

if ($('#q').value) search();
