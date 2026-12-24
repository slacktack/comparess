import { pickEvents, dayOf } from '/tickets/when.js';
  import { $, api, icon, logo, esc, rupees } from '/shared/ui.js';
  for (const h of document.querySelectorAll('[data-icon]')) h.insertAdjacentHTML('afterbegin', icon(h.dataset.icon));
  for (const row of document.querySelectorAll('[data-logos]')) row.innerHTML = row.dataset.logos.split(',').map(logo).join('');

  const blank = Object.fromEntries(['fuel', 'broadband'].map(id => [id, $(`#${id}`).innerHTML]));
  const day = s => new Date(s).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  let turn;
  // Each card fills in by itself; one that fails keeps its plain text.
  function fill() {
    const q = $('#q').value.trim(), mine = turn = {};
    for (const id of ['fuel', 'broadband']) $(`#${id}`).innerHTML = blank[id];
    for (const id of ['movies', 'events']) $(`#${id}`).hidden = true;
    if (q.length < 3) return;
    const put = (path, params, draw) => api(path, params).then(d => { if (mine === turn) draw(d); }).catch(() => {});
    put('fuel/near', { q, radius: 5, v: 'custom', fuel: 'petrol' }, d => {
      const here = d.prices.petrol?.price, low = d.districts[0];
      if (here) $('#fuel').innerHTML = `<b>${rupees(here)}</b><small>Petrol today.${low && low.price < here - 0.05 ? ` ${esc(low.district)}, ${Math.round(low.km)} km away, is ${rupees(here - low.price)} less.` : ' Nowhere close is cheaper.'}</small>`;
    });
    put('broadband/plans', { q, sort: 'monthly' }, d => {
      const p = d.plans[0];
      if (p) $('#broadband').innerHTML = `<b>${rupees(p.monthly.total)}</b><small>a month for ${esc(p.speed)} Mbps, ${esc(p.provider)}. Lowest of ${d.plans.length}.</small>`;
    });
    put('tickets/movies', { q }, d => {
      const list = d.movies.filter(m => m.poster).slice(0, 12);
      if (!list.length) return;
      $('#movies').innerHTML = `<div class="door"><div class="more"><h2>${icon('tickets')}In cinemas, ${esc(d.city_name)}</h2><a href="/tickets/">All movies</a></div><div class="strip">${
        list.map(m => `<a href="/tickets/"><img src="${esc(m.poster)}" alt="" loading="lazy" referrerpolicy="no-referrer"><b>${esc(m.name)}</b><small>${esc(m.languages.join(', '))}</small></a>`).join('')}</div></div>`;
      $('#movies').hidden = false;
    });
    put('tickets/events', { q }, d => {
      const list = pickEvents(d.events, {}, dayOf(new Date())).filter(e => e.image).slice(0, 12);
      if (!list.length) return;
      $('#events').innerHTML = `<div class="door"><div class="more"><h2>Comedy, concerts and more</h2><a href="/tickets/?show=all">All ${d.events.length}</a></div><div class="strip">${
        list.map(e => `<a class="flat" href="/tickets/?show=all"><img src="${esc(e.image)}" alt="" loading="lazy" referrerpolicy="no-referrer"><b>${esc(e.name)}</b><small>${esc([e.starts && day(e.starts), e.listings[0].free ? 'Free' : e.listings[0].price_from != null && `from ${rupees(e.listings[0].price_from).replace(/\.00$/, '')}`].filter(Boolean).join(', '))}</small></a>`).join('')}</div></div>`;
      $('#events').hidden = false;
    });
  }
  $('#where').onsubmit = e => { e.preventDefault(); fill(); };
  $('#q').addEventListener('change', fill);
  fill();
