import { $, esc, link, logo } from '/shared/ui.js';
  const list = Object.entries(await (await fetch('/shared/logos/index.json')).json());
  const first = list.filter(([, l], i) => list.findIndex(([, x]) => x.file === l.file) === i);
  $('#logos').innerHTML = first.map(([name, l]) => `<tr><th scope="row">${logo(name)}${esc(name)}</th><td>${link(l.source_url, l.credit)}</td><td>${esc(l.licence)}</td></tr>`).join('');
