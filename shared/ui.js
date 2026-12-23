export const $ = (sel, root = document) => root.querySelector(sel);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);
export const link = (url, text) => /^https?:\/\//.test(url ?? '')
  ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text);

const logos = await fetch('/shared/logos/index.json').then(r => (r.ok ? r.json() : {})).catch(() => ({}));
// Always shown next to the name, so the picture itself has no alt text.
export const logo = name => (logos[name] ? `<img class="logo" src="/shared/logos/${esc(logos[name].file)}" alt="" width="40" height="40" loading="lazy">` : '');
// The logo, or the brand's initials in the same space.
export const badge = name => logo(name) || `<span class="logo initials" aria-hidden="true">${esc((/^[A-Z0-9]{2,4}$/.test(name) ? name : name.split(/[^\p{L}\p{N}+]+/u).filter(Boolean).slice(0, 2).map(w => w[0]).join('')).toUpperCase())}</span>`;

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });
export const rupees = n => (n == null ? 'Not published' : INR.format(n));

// The server drops requests for a moment while it restarts.
async function reach(url, left = 3) {
  try { return await fetch(url); } catch {
    if (!left) throw new Error('The app’s server is not answering. Check that it is running, then try again.');
    await new Promise(r => setTimeout(r, 1000));
    return reach(url, left - 1);
  }
}

export async function api(path, params = {}) {
  const given = Object.entries(params).filter(([, v]) => v !== '' && v != null);
  const res = await reach(`/api/${path}?${new URLSearchParams(given)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

const BASIS = { live: 'Live price', published: 'Published price', estimated: 'Our estimate' };
export const source = ({ basis, source_url, checked_on }) =>
  `<span class="source source-${esc(basis)}">${esc(BASIS[basis] ?? 'Unverified')}, ${link(source_url, `source checked ${checked_on ?? 'today'}`)}</span>`;

// The pink slip: every line that adds up to the final amount.
export const billSlip = ({ lines, total }, totalLabel = 'You pay') => `<table class="slip"><tbody>${
  lines.map(l => `<tr><th scope="row">${esc(l.label)}${l.note ? `<small>${esc(l.note)}</small>` : ''}</th><td>${rupees(l.amount)}</td></tr>`).join('')
}</tbody><tfoot><tr><th scope="row">${esc(totalLabel)}</th><td>${rupees(total)}</td></tr></tfoot></table>`;

export const notice = (text, kind = 'info') => `<p class="notice notice-${kind}" role="${kind === 'error' ? 'alert' : 'status'}">${esc(text)}</p>`;

// Runs work while showing progress in `out`; errors land in the same place.
export async function run(out, busyText, work) {
  out.setAttribute('aria-busy', 'true');
  out.innerHTML = notice(busyText);
  try { out.innerHTML = await work(); } catch (err) { out.innerHTML = notice(err.message, 'error'); }
  out.removeAttribute('aria-busy');
}

const CITIES = ['Mumbai, Maharashtra', 'Delhi', 'Bengaluru, Karnataka', 'Hyderabad, Telangana', 'Chennai, Tamil Nadu', 'Kolkata, West Bengal', 'Pune, Maharashtra', 'Ahmedabad, Gujarat'];
const recent = () => { try { return JSON.parse(localStorage.getItem('places')).filter(p => typeof p?.text === 'string').slice(0, 3); } catch { return []; } };
const split = text => { const [main, ...sub] = text.split(', '); return { text, main, sub: sub.join(', ') }; };

// Only pincode areas and cities are remembered, never a street address or exact point.
const keep = ({ text, main, sub }) => { try { localStorage.setItem('places', JSON.stringify([{ text, main, sub }, ...recent().filter(r => r.text !== text)].slice(0, 3))); } catch { /* storage off */ } };

// Fills <div data-location="from" data-label="Starting from"> with a place picker. The input is named `q` unless told otherwise.
export function locationField(host) {
  const name = host.dataset.location || 'q';
  host.innerHTML = `<label for="${name}">${esc(host.dataset.label ?? 'Where are you?')}</label>
    <div class="combo"><input id="${name}" name="${name}" required minlength="3" maxlength="300" autocomplete="off" placeholder="Pincode, area, street or landmark"
      role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${name}-list"><ul id="${name}-list" role="listbox" aria-label="Suggested places" hidden></ul></div>
    <div class="ways"><button type="button" class="quiet" data-way="here">Use my location</button><button type="button" class="quiet" data-way="map">Pick on a map</button></div>
    <small role="status"></small>`;
  const input = $('input', host), menu = $('ul', host), hint = $('small', host);
  let active = -1, timer, turn = 0, rows = [];
  const close = () => { menu.hidden = true; active = -1; turn++; clearTimeout(timer); input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const set = (text, note = '') => { input.value = text; hint.textContent = note; close(); input.dispatchEvent(new Event('change', { bubbles: true })); };
  const pick = i => {
    set(rows[i].text);
    if (!rows[i].street) keep(rows[i]);
  };
  const draw = list => {
    rows = list;
    menu.innerHTML = rows.map((p, i) => `${p.group ? `<li class="group" role="presentation">${esc(p.group)}</li>` : ''}<li id="${name}-${i}" role="option" data-i="${i}" aria-selected="${i === active}"><b>${esc(p.main)}</b><small>${esc(p.sub)}</small></li>`).join('');
    menu.hidden = !rows.length;
    input.setAttribute('aria-expanded', String(!menu.hidden));
  };
  const move = step => {
    active = active < 0 && step < 0 ? rows.length - 1 : (active + step + rows.length) % rows.length;
    for (const li of menu.querySelectorAll('[data-i]')) {
      li.setAttribute('aria-selected', Number(li.dataset.i) === active);
      if (Number(li.dataset.i) === active) li.scrollIntoView({ block: 'nearest' });
    }
    input.setAttribute('aria-activedescendant', `${name}-${active}`);
  };
  const start = () => {
    const used = recent(), cities = CITIES.filter(c => !used.some(r => r.text === c)).map(split);
    draw([...used.map((p, i) => ({ ...p, group: i ? '' : 'Used before' })), ...cities.map((p, i) => ({ ...p, group: i ? '' : 'Big cities' }))]);
  };
  input.oninput = () => {
    close();
    hint.textContent = '';
    const q = input.value.trim(), mine = turn;
    if (!q) return start();
    const show = more => { if (mine === turn && document.activeElement === input) draw(more); };
    timer = setTimeout(async () => {
      const near = await api('geo/suggest', { q }).catch(() => []);
      show(near);
      if (q.length < 3 || /^[\d\s.,-]+$/.test(q)) return;
      timer = setTimeout(async () => {
        const far = await api('geo/streets', { q }).catch(() => []);
        show([...near, ...far.filter(f => !near.some(n => n.text === f.text)).map((p, i) => ({ ...p, street: true, group: i ? '' : 'Streets and landmarks' }))]);
      }, 200);
    }, 80);
  };
  input.onfocus = () => { if (!input.value) start(); };
  input.onclick = () => { if (!input.value && menu.hidden) start(); };
  input.onkeydown = e => {
    if (e.key === 'Enter') clearTimeout(timer);
    if (menu.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter') { if (active >= 0) { e.preventDefault(); pick(active); } else close(); }
  };
  input.onblur = close;
  // mousedown keeps focus in the field, so blur does not close the list first.
  menu.onmousedown = e => e.preventDefault();
  menu.onclick = e => { const li = e.target.closest('[data-i]'); if (li) pick(Number(li.dataset.i)); };

  const say = async (lat, lon) => {
    const text = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    set(text, 'Finding the name of this place.');
    const place = await api('geo/locate', { q: text }).catch(() => null);
    if (input.value === text) hint.textContent = place ? `Near ${place.label.split(', ').slice(0, 3).join(', ')}${place.pincode ? ` ${place.pincode}` : ''}` : 'Location filled in.';
    if (place?.pincode) api('geo/suggest', { q: place.pincode }).then(([area]) => area && keep(area)).catch(() => {});
  };
  const ways = {
    here() {
      if (!navigator.geolocation) { hint.textContent = 'This browser cannot share a location. Type a pincode instead.'; return; }
      hint.textContent = 'Asking your browser for your location.';
      navigator.geolocation.getCurrentPosition(({ coords }) => say(coords.latitude, coords.longitude),
        () => { hint.textContent = 'Your browser did not share a location. Type a pincode, or pick on a map.'; }, { enableHighAccuracy: true, timeout: 10000 });
    },
    async map() {
      const box = Object.assign(document.createElement('dialog'), { className: 'placepick' });
      box.innerHTML = `<h2>Move the map until the pin is on your place</h2><div class="spot"><div></div></div><p role="status">Loading the map.</p>
        <div class="ways"><button type="button" data-use disabled>Use this place</button><button type="button" class="quiet" data-shut>Cancel</button></div>`;
      document.body.append(box);
      box.onclose = () => box.remove();
      box.showModal();
      const status = $('[role=status]', box), use = $('[data-use]', box);
      $('[data-shut]', box).onclick = () => box.close();
      let at = null, look;
      use.onclick = () => { box.close(); say(at.lat, at.lon); };
      const from = input.value.trim() ? await api('geo/locate', { q: input.value }).catch(() => null) : null;
      try {
        const { pickPoint } = await import('./map.js');
        await pickPoint($('.spot > div', box), from?.lat != null ? from : null, (point, close) => {
          clearTimeout(look);
          at = point;
          use.disabled = !close;
          status.textContent = close ? 'Finding the name of this place.' : 'Zoom in to your street.';
          if (!close) return;
          look = setTimeout(async () => {
            const place = await api('geo/locate', { q: `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}` }).catch(err => ({ label: err.message }));
            if (at === point) status.textContent = place.label;
          }, 600);
        });
        if (!from) status.textContent = 'Zoom in to your street.';
      } catch (err) { status.textContent = err.message; }
    },
  };
  // The last place used on any page is offered again, except as a destination.
  if (name !== 'to' && recent()[0]) input.value = recent()[0].text;
  host.onclick = e => ways[e.target.closest('[data-way]')?.dataset.way]?.();
  return input;
}

const PAGES = { broadband: 'Broadband', tickets: 'Movies and events', fuel: 'Fuel and EV', insurance: 'Insurance', ott: 'Streaming' };
const here = location.pathname.split('/')[1];
$('header.top')?.insertAdjacentHTML('beforeend', `<a class="brand" href="/">New Compares</a><nav aria-label="Departments">${
  Object.entries(PAGES).map(([slug, name]) => `<a href="/${slug}/"${slug === here ? ' aria-current="page"' : ''}>${name}</a>`).join('')}</nav>`);
const page = $('nav [aria-current]');
if (page) page.parentNode.scrollLeft = page.offsetLeft - page.parentNode.offsetLeft - 16;
document.querySelectorAll('[data-location]').forEach(locationField);
$('main')?.insertAdjacentHTML('afterend', '<footer>Prices can change after we check them, so confirm on the seller’s page before you pay. <a href="/shared/credits.html">Data and logo credits</a></footer>');
