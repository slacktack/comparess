// One request per ticketing partner, to see whether this server is accepted.
import { fetchText } from '../shared/http.mjs';
import { citiesUrl } from './district.mjs';
import { directUrl } from './direct.mjs';
import { pvrHeaders, pvrUrl } from './pvrinox.mjs';
import { highapeCityUrl } from './events.mjs';

const chain = { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } };
const CHECKS = [
  ['District', citiesUrl('bengaluru'), {}, t => t.includes('__NEXT_DATA__')],
  ['HighApe', highapeCityUrl('bangalore'), {}, t => t.includes('initialListing')],
  ['Miraj', directUrl('miraj', 'now-showing'), chain, t => t.includes('Film_strCode')],
  ['MovieMax', directUrl('moviemax', 'now-showing'), chain, t => t.includes('Film_strCode')],
  ['PVR INOX', pvrUrl('v1/booking/content/city'), { method: 'POST', body: '{"lat":"12.9716","lng":"77.5946"}', headers: pvrHeaders('India') }, t => {
    try { return JSON.parse(t).output?.cc?.name === 'Bengaluru'; } catch { return false; }
  }],
];

let failed = false;
for (const [name, url, opts, looksRight] of CHECKS) {
  let status = 200, verdict;
  try {
    verdict = looksRight(await fetchText(url, { ttl: 0, ...opts })) ? 'accepted' : 'answered, but not with the data we read (changed page or a challenge)';
  } catch (err) {
    status = Number(err.message.match(/answered (\d+)/)?.[1]) || '-';
    verdict = [401, 403, 429].includes(status) ? 'refused: stop, do not work around it' : status === '-' ? `no answer (${err.cause?.code ?? err.name})` : 'failed, try again later';
  }
  failed ||= verdict !== 'accepted';
  console.log(`${name.padEnd(10)} ${String(status).padEnd(4)} ${verdict}`);
}
process.exitCode = failed ? 1 : 0;
