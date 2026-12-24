# Fuel and EV charging

## What it does
Finds pumps and chargers near a pincode, address or point, puts a price on each pump where one can be stated honestly, and ranks what a fill costs after your card and the drive there. It also plans where to refuel on a road trip, works out a single fill or charge, and compares running costs.

Run from the repo root: `node server.mjs`, then open http://localhost:4100/fuel/. Test in this folder: `node --test *.test.mjs`. Optional environment: `OPENCHARGEMAP_KEY`, `OSRM_URL`.

## Files
- `api.mjs`: the routes.
- `sources.mjs`: price sources, private-brand prices, brand and station tidying.
- `iocl.mjs`: IndianOil's public station locator: page parser, paged lookup and merge with OSM pumps.
- `calc.mjs`: fill, card, charging, running-cost and ranking sums.
- `trip.mjs`: routing call, stations along the road, refuelling planner.
- `refresh.mjs`: renews `data/stations.json` and `data/cng.json`, run by hand.
- `public/index.html`, `app.js`, `page.css`: the page. `public/pick.js`: filtering, grouping, pin text and saved choices.
- `fuel.test.mjs`, `trip.test.mjs`: tests.
- `data/`: see Stored data. `samples/`: saved source responses.

## Our routes
All are GET under `/api/fuel/`. A bad input answers 400 with `{"error": "..."}`; a failed source answers 502 or is listed in `unavailable`.

### near
`q` (pincode, address or `lat,lon`; required), `radius` 1-20 km (5). For the fill comparison: `v` (vehicle id) or `fuel` = petrol, diesel, cng, electric; `mode` = rupees, quantity, full; `amount`; `eff`; `tank`; `left`; `cards` (ids, comma separated); `rate` 0-5; `newcard=1`; `used_<cardid>` = waiver,reward,spend.

`/api/fuel/near?q=560068&v=maruti-suzuki-swift-petrol-manual-petrol&amount=2000`

```json
{"place":{"district":"Bangalore","state":"Karnataka","lat":12.894,"lon":77.642},"radius":5,"fuel":"petrol",
 "stations":[{"id":"way-1591347578","kind":"fuel","name":"Pump, brand not known","brand":"Not listed","km":0.92,
   "price":{"price":111.68,"kind":"area","label":"Bangalore city price","basis":"live","source_url":"https://energy.thecore.in/fuel/prices","checked_on":"2026-12-23"},
   "cost":{"quantity":17.9,"amount":2000,"net":2000,"saving":0,"card":"none","detour":8.29,"total":2008.29,"perUnit":112.14}}],
 "cheapest":"...","close":true,"brandCards":[{"brand":"IndianOil","card":"IndianOil RBL Bank XTRA","saving":146.4,"held":false}],
 "elsewhere":{"district":"Krishnagiri","price":109.45,"km":20.79,"saving":-134.69},"prices":{},"region":{},"unavailable":[],"notes":[]}
```

`price.kind`: `area` (state-run town or district figure, never a pump's own), `reported` (a named report, dated), `estimate` (state-run price plus a reported rise, sum shown), `unknown`. Only `area` prices at a known brand can be `cheapest`.

### trip
`v` or `fuel`, `from`, `to`, `left` (required); `eff`, `tank` (required if the vehicle has none); `reserve` (a tenth of the tank); `budget` (rupee top-up limit, optional). Not for electric.

`/api/fuel/trip?v=maruti-suzuki-swift-petrol-manual-petrol&left=8&from=Bengaluru&to=Chennai`

```json
{"km":329,"minutes":244,"spend":974.78,"arrive":3.7,
 "steps":[{"name":"Bharat Petroleum","district":"Bangalore","price":111.68,"litres":1.24,"rupees":138.83,"at":6},
          {"name":"Pump, brand not known","district":"Vellore","price":108.45,"litres":7.71,"rupees":835.95,"at":137}],
 "start":{"price":111.68,"saving":24.76},"dearest":{"price":118.34,"saving":84.36,"district":"Chittoor"},
 "considered":119,"skipped":14,"topUp":null,"notes":[],"leavesOut":[],"line":[[77.59,12.98]]}
```

With enough fuel already, `steps` is empty and `budget` gives `topUp`, the cheapest place to add that much. A `budget` below what the reserve needs answers 400 with the minimum.

How it plans: stations within 1 km of the road (5 km where none is that near for 30 km), the two cheapest in each stretch, then an exact search that never goes below the reserve, counts fuel used to leave the road, and prefers fewer stops unless a stop saves more than Rs 10.

### options
No parameters. Returns `vehicles`, `cards`, `tariffs`, `homePlans`, `surchargeRate`.

### fill
`v` or `fuel`; petrol, diesel, CNG: `price` (required), `mode`, `amount`, `eff`, `tank`, `left`, `brand`, card inputs as above, `quick=1`. Electric: `mode` = percent, full, rupees, kwh; `from`, `to`; `where` = home, public; `tariff` or `custom`; `plan` and `units`; `battery`, `range`, `loss`.

`/api/fuel/fill?v=maruti-suzuki-swift-petrol-manual-petrol&amount=2000&price=111.68`

```json
{"kind":"liquid","unit":"litres","price":111.68,"amount":2000,"quantity":17.9,"rangeKm":444,"perKm":4.5,"cards":{"best":"none","rows":[]}}
```

### running
`km` (a month, required), `p_petrol`, `e_petrol`, `p_diesel`, `e_diesel`, `p_cng`, `e_cng`, `p_home`, `p_public`, `e_ev`, `loss`.

`/api/fuel/running?km=1000&p_petrol=111.68&e_petrol=20` returns `{"km":1000,"rows":[{"id":"petrol","perKm":5.584,"month":5584}, ...]}`.

## Sources
All checked 2026-12-23 with `compare-research/0.1` or the app's `COMPARE/0.1 (local prototype)`. No keys except where said. Shared code also calls Nominatim, Photon, India Post and OpenFreeMap; those belong to `../shared`.

### Used live
**PPAC daily price PDF** (official; Delhi, Mumbai, Chennai, Kolkata petrol and diesel)
- GET the metro RSP page in `PPAC_PAGE` (`sources.mjs`), then the `DailyPriceMSHSD_Metro` PDF it links. No parameters or headers needed.
- Read: latest date row. Daily. Cached 1 hour. robots.txt returns an HTML page; no rate limit stated.

**The Core, India Energy Tracker** (every other town and district, about 779 places)
- `GET https://energy.thecore.in/api/india-state-prices`
- `{"fetchedAt":"2026-12-23T...","states":{"..":{"name":"Karnataka","petrol":..,"diesel":..}},"allCities":[{"name":"Mysore","state":"Karnataka","petrol":110.44,"diesel":..}]}`
- Its robots.txt disallows `/api/` to crawlers, but its llms.txt lists the endpoint as a free public API, says API access for AI agents is allowed with a cache of 60 seconds or more, and licenses the dataset CC BY 4.0 with credit. It says it takes its figures from Goodreturns. We cache for an hour and credit it. It is an aggregator, not an official source.

**IndianOil station locator** (pumps missing from OpenStreetMap, live per search)
- `GET https://locator.iocl.com/?lat=<lat>&long=<lon>&shared=&page=<n>`, pages 1 to 4, 1 s apart, cache 1 hour.
- Read an outlet card's `outlet-latitude`, `outlet-longitude`, alternate business name, address (pincode gives district and state) and state attribute. It is used only by `near`, merged with stored OSM pumps within 80 m so the same pump is not listed twice. A failure is listed in `unavailable`; the OSM list still shows.
- On 2026-12-24 a Mukerian search returned 15 IndianOil outlets within 10 km (10 within 5 km) against 2 in OSM alone.
- robots.txt allows `/` except its own disallowed paths; the terms were not reviewed. No key. No rate limit published.

**Gujarat Gas** (CNG in its Gujarat areas, not Ahmedabad or Vadodara)
- `POST https://www.gujarat-energy.com/page-cng-png-price-data.php`, form fields `segment=cng`, then `location`, then `district`, `content-type: application/x-www-form-urlencoded`.
- `{"status":"success","data":{"price":"93.76","wef":"16-11-2026"}}`
- No robots.txt (404). No rate limit stated. Cached 1 hour, 500 ms between calls.

**FOSSGIS OSRM** (road route for the trip planner)
- `GET https://routing.openstreetmap.de/routed-car/route/v1/driving/{lon},{lat};{lon},{lat}?overview=full&geometries=geojson`
- `{"code":"Ok","routes":[{"distance":329000,"duration":14640,"geometry":{"coordinates":[[77.59,12.97]]}}]}`
- Terms (https://www.fossgis.de/arbeitsgruppen/osm-server/nutzungsbedingungen/): at most 1 request a second, a named user agent, a Referer where possible, attribution and a fixthemap link, operator email visible on the site, may be withdrawn at any time. We make one request a search, 1.1 s apart, cached a day. robots.txt 404.

**Open Charge Map** (only with `OPENCHARGEMAP_KEY`; never called yet, no key)
- `GET https://api.openchargemap.io/v3/poi?countrycode=IN&latitude=..&longitude=..&distance=..&distanceunit=KM&maxresults=200`, header `X-API-Key`.
- Free key: https://openchargemap.org/site/develop/api. Refused without one. CC BY 4.0 per their docs, not re-read.

### Used to build stored files
- **OpenStreetMap Overpass**: `POST https://overpass-api.de/api/interpreter`, query for `amenity=fuel` and `amenity=charging_station` over India. ODbL with attribution; fair use; robots.txt disallows `/api/` to crawlers, so it is run by hand only, never per search.
- **PNGRB CNG prices**: `GET https://pngrb.gov.in/eng-web/png-cng-prices.html`, first table. Seller, district, price a kg, date last changed. Terms and robots not recorded.
- **geoBoundaries** gbOpen IND ADM1 and ADM2: `GET https://www.geoboundaries.org/api/current/gbOpen/IND/ADM2/` then its `simplifiedGeometryGeoJSON`. States CC BY 2.5 IN (DataMeet, 2011), districts ODbL (Pathways Data, LGD, 2021).

### Private pump prices (copied by hand into `data/brand-prices.json`)
None is live and none is the brand's own list.

| Brand | What was confirmed | Link |
|---|---|---|
| Shell | Bangalore 127.87 / 131.54 (petrol / diesel), Mysore, Chennai, Pune, four Gujarat cities; page dated 23 Dec 2026, which may be automatic | https://www.livechennai.com/shell_petrol_price.asp |
| Shell | Bengaluru 136.50 / 126 on 18 May 2026; the article is not consistent with itself | https://newsable.asianetnews.com/gallery/karnataka-news/shell-fuel-prices-increase-again-in-bengaluru-hitting-consumers-hard-5ikypoy |
| Nayara | +5 / +3 on 3 Oct 2026 | https://www.businesstoday.in/india/story/nayara-energy-hikes-fuel-prices-petrol-up-rs-5-diesel-rs-3-amid-crude-retail-fuel-losses-559316-2026-10-03 |
| Nayara | cut by 5 / 3 on 23 Dec 2026; Delhi 102.37 / 95.15 against state-run 102.12 / 95.20, so the October rise is reversed | https://www.tribuneindia.com/news/business/nayara-energy-cuts-petrol-by-rs-5-diesel-by-rs-3-per-litre-rates-remain-higher-than-at-psu-outlets |
| Jio-bp | +5 / +3 from 11 Oct 2026 (sources differ on the day); Haryana 109.80 / 97.75, Punjab 108.54 / 99.19 | https://www.thedailyjagran.com/business/news/jiobp-hikes-petrol-by-rs-5-and-diesel-by-rs-3-why-private-players-hiked-fuel-prices-10332387 |
| Jio-bp | Telangana 120.71 / 106.84 on 16 Oct 2026 | https://telanganatoday.com/petrol-up-by-rs-5-diesel-by-rs-3-at-private-outlets-in-telangana |

No Jio-bp rollback was found. ThePrint's Nayara article returned an empty page, so it is not used.

### Per-pump prices: none obtained
- IOCL outlet pages (`https://locator.iocl.com/...-196938/Home`) fill `#todayFuelPrice` by script. `getPetrolPricesForIOCL.php?master_outlet_id=99528&outlet_id=196938` answered 400, with and without `X-Requested-With`; `/enterprises/getPetrolPricesForIOCL/99528/196938` answered 404. Stopped. robots.txt allows `*` but blocks named bots.
- Jio-bp locator (`https://mobilitystation.jiobp.com/llms.txt` and per-store pages): 2,326 pumps with hours, no prices. robots allows.
- Shell India pages: no price. Nayara site: 403. HPCL: robots disallows ClaudeBot, never call it. BPCL `hellobpcl.in/rolocator`: app shell only.

### Card, tariff and vehicle pages
Card rules link from each entry in `data/cards.json`; EV tariffs (BPCL eDrive, Jio-bp pulse) and Delhi and Mumbai home slabs from `data/ev-tariffs.json`; vehicle figures from the maker's page in each entry of `data/vehicles.json`.

### Failed or refused
| Source | Answer |
|---|---|
| CarDekho, BikeDekho | terms forbid scripts and copying. Do not use. |
| IGL | bot challenge |
| MGL, Ather Grid, GoodReturns, NDTV, Nayara | 403 |
| IOCL price page | JavaScript cookie challenge |
| Adani Total Gas | page 200, city POST 500; default city not identified |
| ANI, India TV, NewsBytes | 403 |
| EV Yatra (BEE), ChargeZone | no response |
| Tata Power EZ Charge, Zeon, GLIDA, Kazam, Bolt.Earth, Statiq, Shell Recharge | no published per-kWh rate on the pages reached |
| data.gov.in | catalogue only without a key; charger and CNG sets are old |

## Stored data
| File | From | Refresh |
|---|---|---|
| `stations.json` (20,288) | OpenStreetMap, areas from geoBoundaries | `node refresh.mjs`, monthly |
| `cng.json` | PNGRB | `node refresh.mjs`, weekly |
| `brand-prices.json` | reports above | by hand, weekly or after news of a change. `prices`: figure, date, who reported. `changes`: rise over the state-run price |
| `cards.json` | bank pages and terms | by hand, quarterly |
| `ev-tariffs.json` | operator pages, regulators | by hand, quarterly. Delhi slabs are FY 2021-22 |
| `vehicles.json` (80) | makers' pages | by hand. Unknown is `null` with a reason |

## When it breaks
| Symptom | Likely cause | Confirm | Fix |
|---|---|---|---|
| "The city price feed" unavailable | The Core moved or blocked the API | curl the URL; re-read its llms.txt | stop if refused; users can type the price |
| Metro prices show as city feed figures | PPAC page or PDF changed | curl `PPAC_PAGE`, look for the PDF link | fix `ppacLink` or `parsePpac` |
| Gujarat CNG shows the filed price | Gujarat Gas form changed | POST `segment=cng` | fix `gujGas` |
| Trip: "routing server did not give a road route" | FOSSGIS down or withdrawn | curl the OSRM URL | set `OSRM_URL` to another OSRM server |
| Pump missing | not in OpenStreetMap, or copy is old | search openstreetmap.org | run `refresh.mjs` |
| A town has far fewer pumps than it should | OSM lacks the outlets, or the IndianOil locator changed shape or failed | `near.unavailable`; curl the locator URL for that point | fix `parseIocl()` in `iocl.mjs`; the OSM list still works |
| District price missing | boundary spelling differs from The Core | compare the station's `district` with `allCities` | add an alias in `../shared/places.mjs` (orchestrator) |
| Private price looks wrong | stale report | open its `source_url` | update `brand-prices.json` |
| `refresh.mjs` stops | Overpass busy, or a count check | read the message | retry later; old files are kept |

## Open issues
1. No price is live for Shell, Nayara or Jio-bp, and Jio-bp and Nayara have them in few states. Elsewhere they are estimates or unknown. Next: ask the brands for a feed.
2. No per-pump price exists here; state-run figures are for a town or district.
3. The card, fill and trip sums are not checked against a real receipt or a driven trip.
4. 51 of the 80 vehicles lack mileage, tank or range. Maruti Nexa and Brezza, Mahindra and Kia Sonet pages showed no figures to a plain fetch; CNG tank capacity in kg is not published. Next: makers' brochures. No Activa, Access or Jupiter mileage.
5. FOSSGIS asks for an operator email on the site; none is shown. Needed before real traffic, or use our own OSRM.
6. Charger coverage outside Delhi is thin, with no connector or power data. Next: an Open Charge Map key.
7. EV trip planning is not built.
8. The planner uses only state-run prices, takes the detour as twice the straight distance, and plans with the two cheapest pumps per stretch.
9. District and state borders are simplified and from 2011 and 2021, so a pump near a border may get its neighbour's price.
10. CNG planning and listing use only pumps OpenStreetMap marks as selling CNG.
11. The Core's figures are labelled "live" though it is an aggregator; "published" may be fairer.
12. Premium fuels (XP95, Power, Speed) have no price source.
13. **IndianOil's locator is the only live pump list; the trip planner still uses stored OSM only.** It returns IndianOil outlets for the searched point and does not cover HPCL, BPCL, Shell, Nayara or Jio-bp. Next: a documented locator for another brand and a road-corridor list for trips.
