# Fuel and EV charging: research

Checked 2026-12-23 with curl (`compare-research/0.1`), WebFetch and web search. PDF rows were read by extracting text streams.

## Sources

| Source | URL | Method / auth | Status observed | Response shape | Terms / robots | Freshness |
|---|---|---|---|---|---|---|
| PPAC daily RSP | ppac.gov.in, "DailyPriceMSHSD_Metro" PDF linked from the metro RSP page | GET, none | 200, works | PDF table: date, petrol and diesel for Delhi, Mumbai, Chennai, Kolkata | robots.txt returns an HTML page | Daily (23-Dec-26) |
| CarDekho / BikeDekho | price and spec pages | GET | dropped: CarDekho terms (cardekho.com/info/terms_and_condition) forbid scraping, scripts, bots and copying content by manual or automated means | - | do not use; BikeDekho is the same group | - |
| Gujarat Gas | gujarat-energy.com/page-cng-png-price-data.php | POST form `segment`, `location`, `district`; none | 200, works | JSON `{data:{price,wef}}` | no robots.txt (404) | wef 16-11-2026 |
| Adani Total Gas | adanigas.com/cng | GET works; city POST returned 500 | partial | HTML "Rs. 100.77 per kg" (default city not identified) | robots allows all | unknown |
| IGL | iglonline.net | GET | blocked: fingerprint bot challenge | - | - | - |
| MGL | mahanagargas.com | GET | blocked: 403 | - | - | - |
| IOCL price page | iocl.com/petrol-diesel-price | GET | blocked: JavaScript cookie challenge | - | robots allows | - |
| HPCL | hindustanpetroleum.com | GET | stopped: robots disallows ClaudeBot (homepage fetched once before reading it) | - | disallow | - |
| BPCL site | bharatpetroleum.in | GET | 200; no city price feed found | HTML | robots blocks only careers paths | - |
| Nayara | nayaraenergy.com | GET | blocked: 403 | - | - | - |
| Shell | shell.in | GET | price URL 404; locator model.json has no stations | - | - | - |
| GoodReturns, NDTV | price pages | GET | blocked: 403 | - | - | - |
| data.gov.in | api.data.gov.in/lists (catalogue) | GET, none; records need a key | 200 | JSON catalogue | open government data | Charger and CNG sets are historical (2022-2025) |
| IOCL locator | locator.iocl.com/.../Home | GET, none | 200 | schema.org JSON-LD: geo, hours. lat/long query is ignored | robots blocks named bots only | live pages |
| Jio-bp locator | mobilitystation.jiobp.com/llms.txt, per-store .md, sitemaps by state | GET, none | 200 | 2326 pumps; 500 per llms page: address, lat/long, hours. No prices. `?page=2` returned page 1; use sitemaps | publishes llms.txt, robots allows | live |
| BPCL locator | hellobpcl.in/rolocator | GET | 200 app shell only, data endpoint not found | - | page is noindex | - |
| Think Gas locator | think-gas.com/cng/stations-locator | GET | 200, 1.3 MB, not parsed | HTML | not checked | - |
| OSM Overpass | overpass-api.de/api/interpreter | POST query, none | 200 (one 502, retry worked) | elements with lat/lon, tags | ODbL, attribution; fair use; robots disallows /api/ to crawlers | community |
| Open Charge Map | api.openchargemap.io/v3/poi | needs free key | refused without key | JSON | CC BY 4.0 per their docs (not re-read) | community |
| EV Yatra (BEE) | evyatra.beeindia.gov.in | GET | no response (timeout) | - | - | - |
| Nominatim | nominatim.openstreetmap.org/search | GET, none | 200; postalcode search gives a centroid | JSON | policy: max 1 req/s, identify app, no autocomplete, cache; ODbL | - |
| Photon | photon.komoot.io/api | GET, none | 200 | GeoJSON | public demo server, fair use | - |
| India Post pincode | api.postalpincode.in/pincode/{pin} | GET, none | 200 | post offices, district, state. No coordinates | third-party service, terms not found | - |
| Jio-bp pulse tariff | jiobp.com/products-and-services/ev-charging, /ev-saver | GET, none | 200 | HTML: subscription packs; GST 18% extra | robots allows | undated |
| BPCL eDrive tariff | bharatpetroleum.in/.../edrive | GET, none | 200 | "Rs 14/kWh + GST", promotional | as BPCL | undated |
| Statiq | statiq.in/*-station-id-N | GET | 404 on stale URLs, no usable price | - | content signals allow AI input | - |
| Ather | atherenergy.com/ather-grid | GET | blocked: 403 | - | - | - |
| Tata Power EZ Charge, ChargeZone, Zeon, GLIDA, Kazam, Bolt.Earth, Shell Recharge | home / product pages | GET | ChargeZone no response; others loaded but no published per-kWh rate found (deeper pages not all checked) | - | - | - |
| Delhi tariff schedule | bsesdelhi.com Tariff_Schedule_for_FY_2021_22.pdf | GET | 200 | PDF: domestic slabs, EV station LT 4.50, HT 4.00 | - | FY21-22; newer order not found |
| MERC TPC-D press note | merc.gov.in/.../Press-Note_MYT-Order_TPC_English.pdf | GET | 200 | PDF: residential and HT EV rates by year | - | March 2025 |
| Card pages/T&Cs | see data/cards.json | GET | HDFC, ICICI, IDFC, RBL, Axis, SBI T&C loaded; Octane SBI page renders no terms; Kotak 404 | HTML/PDF | - | undated |
| Tata.ev, Maruti, Hero, TVS specs | see data/vehicles.json | GET | 200 | HTML/embedded JSON | - | current |

## Station density (OSM, 10 km radius from centre)

| City (lat, lon) | Fuel | Chargers |
|---|---|---|
| Delhi (28.6139, 77.2090) | 181 | 182 |
| Bengaluru (12.9716, 77.5946) | 330 | 32 |
| Mumbai (19.0760, 72.8777) | 93 | 3 |
| Indore (22.7196, 75.8577) | 113 | 3 |

No charger in the first results had `socket:*` tags, so OSM cannot be relied on for connector type or power. Fuel coverage is good; charger coverage outside Delhi is poor.

## Live-able

- Geocoding (Nominatim, Photon fallback; India Post for district/state).
- Nearby pumps and chargers (Overpass), plus Jio-bp and IOCL locator pages for brand detail.
- Petrol and diesel: PPAC for the four metros (official). Elsewhere the user types the pump price.
- CNG: Gujarat Gas official for its areas. Elsewhere the user types it.

## Curated

Card rules, EV tariffs (BPCL, Jio-bp only), home electricity slabs, vehicle efficiency. All need a re-check date.

## Not possible now, and why

- Premium fuel (XP95, Power, Speed) daily price: no keyless source found. Keep null, let the user type the pump price.
- Per-pump price: no source found; prices are city level.
- Live charger availability, connector and power for most sites: operator apps only; OCM needs a key.
- Tariffs, session and idle fees for most operators: not published on pages reached. Keep null.
- HP card savings stay curated from bank pages; HPCL's own site is off limits to our fetcher.
- UPI fuel offers: no official standing offer found.

## Needs a real browser or a person

- IOCL price page, IGL, MGL (blocked to scripts; a person can read them by hand).
- EV Yatra portal; Tata Power EZ Charge, Statiq, ChargeZone, Zeon app tariffs.
- SBI Card Octane terms (confirm Rs 100 cap and UPI exclusion); RBL Rs 200 waiver cap.
- Current DERC, MERC (MSEDCL), KERC, TNERC tariff orders.

## Keys worth getting

- Open Charge Map: free, https://openchargemap.org/site/develop/api
- data.gov.in: free, https://data.gov.in (only historical data, low value)
- MapmyIndia/Mappls: better Indian geocoding and POI, free tier with paid plans, https://apis.mappls.com (terms not checked)

## Recommended data flow

1. Input: lat/long as is; pincode or address to Nominatim (server side, cached, 1 req/s, submit not autocomplete).
2. Stations: Overpass `nwr[amenity=fuel|charging_station](around:5000,lat,lon)`, cached per ~1 km cell; widen radius if under 5 results. Distance by haversine, labelled straight-line. Unknown connector/power/price stays null.
3. Price: metro -> PPAC (basis live, official); Gujarat CNG -> Gujarat Gas; else the user types it. Cached one hour.
4. Cost: fill litres = min(amount / price, tank). EV kWh = battery x charge fraction; cost = kWh x rate x 1.18 public, or home slab rate (no GST). Cost/km = price / efficiency, or battery x rate / range. Show the formula; claimed mileage is optimistic, let the user override. Charging losses are not included; offer an editable factor.
5. Offer: per card, only if brand matches: surcharge = 1% of amount, GST 18% on it, waiver = min(surcharge, cap left) inside the txn band, reward = eligible points (capped) x point value. Net = amount + surcharge + GST - waiver - reward. Null point value means reward not ranked. Ask for cap already used this month.
6. Compare petrol, diesel, CNG and EV on cost per km for the same distance.
