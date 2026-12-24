# New Compares

Compares what things really cost in India: broadband, movie tickets, fuel and EV charging, insurance and streaming. Plain Node.js and plain web pages, with no packages to install.

## Run it

```bash
npm start
```

Then open http://localhost:4100. Tests run without the internet:

```bash
npm test
```

## Where things are

| Folder | What it does | Docs |
|---|---|---|
| `BroadBand-compare/` | Plans at a pincode and their monthly cost | [README](BroadBand-compare/README.md) |
| `Ticket-compare/` | Shows, live seats, card offers | [README](Ticket-compare/README.md) |
| `Fuel & EV charging compare/` | Pumps, chargers, prices, trip plans | [README](<Fuel & EV charging compare/README.md>) |
| `Insurance COmpare/` | Published premiums and claims records | [README](<Insurance COmpare/README.md>) |
| `OTT-streaming-compare/` | Who streams a title, and the cheapest way to watch | [README](OTT-streaming-compare/README.md) |
| `shared/` | Location, maps, money, logos and page parts used by all | Below |

Each folder has an `api.mjs` (its routes), a `public/` folder (its page), `data/` (stored facts) and tests. `server.mjs` joins them: `/api/<department>/<route>` and `/<department>/`. The rules every department follows are in [AGENTS.md](AGENTS.md).

**Something broke?** Open that department's README and go to "When it breaks". "Sources" lists every outside address with an example call.

## Shared parts

| File | What it does |
|---|---|
| `geo.mjs` | `suggest` (pincodes, areas and cities from `pincodes.txt`, no network), `streets` (addresses, from Photon), `locate` (turns any of those, a pincode or coordinates into a place) |
| `pincodes.txt` | 19,238 pincodes with their area names, from [GeoNames](https://www.geonames.org), CC BY 4.0. Renew it with `node shared/refresh.mjs`, about once a year. Its map points are often wrong, so only the names are kept |
| `http.mjs` | Fetching with a time limit, a short memory and a gap between calls to one site |
| `money.mjs` | Exact rupees and paise |
| `places.mjs` | Old and new names of Indian places |
| `ui.js`, `ui.css` | Location picker, bill slips, notices, logos, icons, the phone menu and the look |
| `map.js`, `map-style.js` | Maps, pins, routes and the pin picker |

### Shared outside sources

| Source | Address | Limits |
|---|---|---|
| Photon | `https://photon.komoot.io/api/?lang=en&limit=8&bbox=68,6,98,38&q=koramangala` | Free, no key, fair use. Allows search as you type |
| Nominatim | `https://nominatim.openstreetmap.org/search?countrycodes=in&limit=1&postalcode=560034&format=jsonv2` and `/reverse?lat=12.93&lon=77.63` | One request a second for the whole app. Not for search as you type |
| India Post | `https://api.postalpincode.in/pincode/560034` | No key. Often slow, so it gets 4 seconds, then `pincodes.txt` answers |
| OpenFreeMap | `https://tiles.openfreemap.org/planet` | Map data, no key. Credit OpenStreetMap |
| MapLibre GL | `unpkg.com/maplibre-gl@5.6.0` | Pinned with a checksum in `map.js`. Change both together |

Blinkit's location service is not used. It is a private service with no public access, and `blinkit.com/robots.txt` returned an error page to us on 2026-12-23.

## Put it on Vercel

`vercel.json` is ready. Import the repository on Vercel and deploy, with no settings to change. `build.mjs` copies only the page files into `dist/`, so data and server code are not published. One function, `api/index.mjs`, answers every `/api/` call from Mumbai.

A test build passed on 2026-12-23 (`vercel build`). It has not been deployed. Before making it public:

1. **District's terms are for personal, non-commercial use.** The tickets page depends on District, so keep the site private or get permission.
2. **Keep the repository private too.** `samples/` and `data/` hold copies of other companies' pages and catalogues.
3. **Some sites may refuse Vercel's servers** even though they answer a home connection. Check every department after the first deploy.
4. **Typed addresses reach the server in the web address**, so they can appear in Vercel's request logs.
5. **The memory of recent answers is per server copy**, so the one-a-second limit for Nominatim is not kept across copies. With real traffic, use a paid or self-hosted service.

## Your own server instead of Vercel

Every ticketing call, and what to check before moving, is in [Ticket-compare/PARTNER-CALLS.md](Ticket-compare/PARTNER-CALLS.md). Run `node Ticket-compare/check-partners.mjs` on the new server first.
