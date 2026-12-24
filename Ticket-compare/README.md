# Movie tickets (`tickets`)

## What it does

Pick a city, a movie, a date, a show and seats or a seat section, and get the bill line by line: ticket price, GST, card offer and the booking fee from checkout or, for PVR INOX, from its published seat layout. Prices come from District for every cinema it lists, and also from Miraj's, MovieMax's and PVR INOX's own sites. When District refuses our server, as it does on Vercel, the movie list, bookable dates, showtimes, seat map and bill come straight from PVR INOX's own site. Nothing is booked, locked or paid here. Its API also lists events (comedy, music, theatre and more) from District and HighApe, with the same event on both merged.

From the repository root (Node 22, no dependencies):

```bash
node server.mjs                                # http://localhost:4100/tickets/  (PORT overrides)
node --test Ticket-compare/*.test.mjs          # offline tests
node Ticket-compare/check-partners.mjs         # one request per partner: is this server accepted?
```

## Files

| File | What it is |
|---|---|
| `api.mjs` | Our routes, input checks, District to direct matching, caches |
| `district.mjs` | Parsers for District's sitemap and pages; image host check; show links |
| `direct.mjs` | Miraj and MovieMax: path allowlist, film, cinema and time matching, seat layout parser |
| `pvrinox.mjs` | PVR INOX: path allowlist, city, film, cinema and show matching, seat layout parser, direct movie and show list for the fallback |
| `events.mjs` | District and HighApe events: URLs, parsers, kinds, merging, id check |
| `PARTNER-CALLS.md` | Every partner call with curl, and moving to your own server |
| `check-partners.mjs` | The partner check |
| `pricing.mjs` | GST split, card offer rules, the bill |
| `public/index.html`, `app.js`, `page.css` | The page |
| `public/seats.js` | Page logic without DOM (filters, section order, seat facts, best seats); imported by tests |
| `data/offers.json` | Card offers |
| `data/fees.json` | GST and fee notes. No code reads it |
| `samples/` | Trimmed source responses used by tests |
| `tickets.test.mjs`, `events.test.mjs` | Tests |

The map is `../shared/map.js` with `../shared/map-style.js`. Location lookup is `../shared/geo.mjs`.

## Our routes

All are `GET /api/tickets/<name>`. A bad parameter gives HTTP 400 with `{"error": "..."}`. A source that fails is listed in `unavailable: [{name, url, reason}]`. Examples below were taken on 2026-12-23; arrays are cut to the first item.

| Route | Parameters | Allowed values |
|---|---|---|
| `cities` | none | |
| `offers` | none | |
| `events` | `q` or `city`, optional `kind` | As in `movies`. `kind`: `comedy`, `music`, `theatre`, `festival`, `workshop`, `sport`, `nightlife`, `other` |
| `event` | `id` | An id from `events`: `district~slug`, `highape~city~slug`, or both joined by a comma |
| `movies` | `q`, `city` (at least one) | `q`: pincode, address or `lat, lon`, up to 200 characters. `city`: District slug. `city` wins over the city of `q` |
| `shows` | `city`, `movie`, optional `lat`, `lon`, `from`; optional `date` for a PVR INOX film | `movie`: 1 to 9 digits, or a PVR INOX id from `movies`. `lat` 6 to 38, `lon` 68 to 98. `from`: slug of the located city. `date`: `YYYY-MM-DD`, today or later |
| `seats` | `city`, `movie`, `show` | `show`: `cid-sid`, as in `52080-48912` |
| `price` | `city`, `movie`, `show`, then `seats` or `picks`; optional `cards`, `fee_district`, `fee_miraj`, `fee_moviemax`, `fee_pvrinox` | `seats`: 1 to 10 distinct `section-row-column` ids from the seat map. `picks`: `code:count` pairs, District section codes, 10 tickets in total. `cards`: ids from `offers`, comma separated. Fees: rupees, up to 4 digits and 2 decimals |

When District's movie list fails, `movies` returns PVR INOX's own films with `via: "pvrinox"` and ids such as `pvr:36353`. `shows` takes that id with the city; its show ids are opaque strings that start `pvr:`. The same show id goes to `seats` and `price`. A direct PVR show has no `areas` until `seats` reads its seat layout; its sections then have codes `pvr0`, `pvr1` and so on for `picks`. The direct path covers PVR INOX only.

For a direct PVR film, `shows` accepts `date` and returns `date` and `days: [{date, wd}]`: the bookable dates PVR lists for the film. The page offers those dates in a select and loads the chosen day's shows; `date` does nothing for a District film.

```
GET /api/tickets/events?city=bengaluru
{"city":"bengaluru","city_name":"Bengaluru","point":null,"kinds":[{"id":"comedy","label":"Comedy","count":15}],
 "events":[{"id":"district~...,highape~bangalore~...","name":"La Noche Celeste 2027","kind":"nightlife","image":"https://cdn.district.in/...",
   "starts":"2026-12-31T20:00","ends":"2027-01-01T00:30","venue":"Finn - The Luxury Club","area":"Koramangala 7th Block","lat":12.933825,"lon":77.614883,"km":null,
   "languages":[],"age":null,"listings":[{"platform":"district","name":"District","url":"...","price_from":1499,"price_to":null,"free":false,"sold_out":null,
     "source":{"basis":"live","source_url":"...","checked_on":"2026-12-24"}}]}],
 "unavailable":[{"name":"BookMyShow","url":"https://in.bookmyshow.com/","reason":"..."}]}

GET /api/tickets/event?id=district~vaibhav-sethia-experimental-show-apr12-2026
{"id":"...","name":"The Boibhob Show","kind":"comedy","languages":["English","Hindi"],"about":"Comedy at The Comedy Theatre - Indiranagar, Bangalore. In English, Hindi.",
 "listings":[...],"tickets":[{"platform":"district","name":"District","url":"...","tiers":[{"label":"Regular Ticket - Admits 1","price":799,"sold_out":false}],
   "fee_note":"District adds its booking fee at checkout.","source":{...}}],"unavailable":[]}

GET /api/tickets/cities
{"cities":[{"slug":"abohar","name":"Abohar"}],"unavailable":[]}

GET /api/tickets/offers
{"offers":[{"id":"axis-myzone","name":"Axis Bank MY ZONE credit card","platform":"District","key":"district"}]}

GET /api/tickets/movies?city=bengaluru
{"city":"bengaluru","city_name":"Bengaluru","from":null,"point":null,
 "movies":[{"id":"208857","name":"King","url":".../movies/king-movie-tickets-in-bengaluru-MV208857",
   "poster":"https://cdn.district.in/...","certificate":"UA16+","minutes":197,"languages":["Hindi"]}],"unavailable":[]}

GET /api/tickets/shows?city=bengaluru&movie=208857
{"movie":{...},"info":{"certificate":"UA16+","running_time":"3h 17m","genres":["Action"],"release_date":"2026-12-24",
   "cast":["Shah Rukh Khan"],"ratings":[]},
 "cinemas":[{"id":"925","name":"Cinepolis Orion Avenue Mall, Banaswadi, Bengaluru","lat":13.001218,"lon":77.63265,"km":0.4,
   "shows":[{"id":"925-9149","date":"2026-12-24","time":"06:30","language":"Hindi","format":"2D","screen":"AUDI 01",
     "link":".../movies/seat-layout/...","areas":[{"code":"0000000001","label":"PREMIUM","price":470,"left":5,"total":131}]}]}],
 "languages":["Hindi"],"origin":{"lat":12.99958,"lon":77.63576,"kind":"centre"},
 "distance_note":"Distances are from central Bengaluru.","blocked":[{"platform":"bookmyshow",...}],"unavailable":[],"source":{...}}

GET /api/tickets/seats?city=bengaluru&movie=208857&show=52080-48912
{"cinema":"Miraj Cinemas: TGN Lotus Elite, Sunkadakatte","show":{...},"link":"...",
 "sections":[{"code":"0000000001","label":"SILVER","price":420,"left":34,"total":34}],
 "map":{"screen":"bottom","min":2,"max":24,"platform":"miraj","read_at":"2026-12-23T18:08:29.888Z",
   "sections":[{"label":"PLATINUM RECLIN","price":800,"tax":122.0338,
     "rows":[{"name":"A","blank":0,"seats":[{"col":2,"n":"1","status":"free"}]}]}]},"unavailable":[]}

GET /api/tickets/price?city=bengaluru&movie=208857&show=52080-48912&seats=1-3-13,1-3-14&cards=axis-myzone
{"movie":"King","options":[{"platform":"district","items":[{"label":"GOLD","price":440,"count":2}],
   "slip":{"lines":[{"label":"2 x GOLD before GST","amount":745.76}],"total":680},
   "final":false,"total_label":"Before the app's booking fee","ticket_incl_gst":880,"ticket_excl_gst":745.76,
   "offers":[{"id":"axis-myzone","applied":true,"saving":200}]}],"unavailable":[]}
```

`shows` distances: measured from `lat,lon`; from District's city centre instead when no point is given, `from` differs from `city`, or the nearest cinema is over 150 km away.

`events` rules: sorted by start; past events dropped; unknown is `null`; `price_from` is that site's lowest ticket (it can be a child ticket or one of several phases); `km` only when `q` gave a point within 150 km. Two sites' listings are one event only if same day, start within 90 minutes, same place (within 300 m or matching venue name) and the same name, the same opening three words, or the same headline before the first dash. Cards offers are not applied to events: no stored offer says it covers them.

`price` rules: `final` is true when a fee was typed for that platform, or when every item carries a published per-ticket fee (PVR INOX). One offer per booking (the largest saving). Offers apply only on their own platform. A one-ticket discount counts against the cheapest ticket. GST split: price up to 105 is 5%, over 118 is 18% (both inclusive of GST); in between is left unsplit. A tax figure reported by the chain is used as is. `fee_source` is `typed`, `published` or `null`; for PVR INOX, `fee_pvrinox` typed from checkout overrides the seat map's published convenience fee.

## Sources

Requests are server side, without login or cookies, with `User-Agent: COMPARE/0.1 (local prototype)`, at least 1 s apart per host (`../shared/http.mjs`). No key is needed for any source in use. No source publishes a rate limit that we found. Not legal advice. All checked 2026-12-23 unless stated.

### District: city list

- `GET https://cdn.district.in/sitemap/sitemap-movies-city.xml`
- Read: every `<loc>https://www.district.in/movies/{slug}-movie-tickets</loc>` (758 cities).
- Cached 24 h. Listed in District's robots.txt as a sitemap host.

### District: city page and movie+city page

- `GET https://www.district.in/movies/{slug}-movie-tickets`
- `GET https://www.district.in/movies/{movie}-movie-tickets-in-{slug}-MV{id}`
- No parameters, no extra headers. Cached 180 s. Live data.

**robots.txt** (`https://www.district.in/robots.txt`): `Allow: /`, with `Disallow` for `/*?`, `*/order/*`, `/checkout`, `/payments`, `/bookings` and account paths. So we fetch only paths without a query string. That also means we cannot ask for another date, language or format.

**Terms:** District's Terms of Service limit use to personal, non-commercial purposes. This comes from a web search on 2026-12-23. The terms page (`https://www.district.in/policies/terms-of-service/`) returns its headings without the clause text to a plain request, so the wording has not been read first-hand. **If this app is hosted publicly or earns money, it falls outside that permission.** Get written permission from District first, or keep it as a local personal tool. A public deployment would also send every visitor's requests from one server address.

**Where each field sits.** `S` is `__NEXT_DATA__` (a JSON `<script id="__NEXT_DATA__">`) then `.props.pageProps.data.serverState`.

City page:

| Our field | Source |
|---|---|
| movie id, name, url, poster | `application/ld+json` `ItemList` then `itemListElement[].item` (`url` ending `-MV{id}`, `name`, `image`) |
| certificate, minutes, languages | `S.EDSResponse.rails[].items[].ItemDetails.MovieData`: `movie_id`, `censor`, `Duration`, `movie_variants[].language` |
| city centre | `S.locationData.lat`, `.long`, `.cityName` |

Movie+city page (first value of `S.movieSessions`, called `M`):

| Our field | Source |
|---|---|
| cinema id, name, address, logo | `M.arrangedSessions[].data`: `id`, `name`, `address`, `cinemaLogoUrl` |
| cinema position | `.data.latitude` or `.lat`; `.data.longitude` or `.lon` |
| show id | `.sessions[]`: `cid` + `-` + `sid` |
| date and time | `showTimeISO` |
| language, format, screen | `lang`, `scrnFmt`, `audi` |
| section code, name, price | `areas[]`: `code`, `label`, `price` (GST included) |
| seats left, total | `areas[]`: `sAvail`, `sTotal` |
| link id | `encSessionId` |
| poster, certificate, running time, languages, genres, release date, cast | `M.meta.movie`: `poster`, `censor`, `duration_as_string`, `languages`, `genre`, `release_date`, `cast_info[].cast_name` |
| ratings | `M.meta.movie.ratings[]`: `value`, `dwh_source.name`, `dwh_source.rating_base`. Shown only with all three |
| other languages | first value of `S.movieContents` then `languageFormatGroups[].language` |

Images are used only if `https` on `cdn.district.in` or `assetscdn1.paytm.com`, and are loaded by the browser from there.

**Show links.** The page's JSON-LD holds links of the form

`https://www.district.in/movies/seat-layout/{token}?encsessionid={encSessionId}&freeseating=false&fromsessions=true&type=MOVIES&contentid={movie}`

but only for some shows (50 of 497 on one page). `seatLinks()` replaces the `encsessionid` value in every link on the page; if all become identical it uses that as a template for every show. If they differ, or there are none, the show has no link and the page links to the movie page. The server never requests these URLs (robots.txt disallows query URLs); the visitor's browser does, either in a new tab or in an `iframe` on our page ("Live seats", in the view for cinemas without seat positions). We read nothing from the frame.

### District: other pages found, not used

- `GET https://www.district.in/movies/{slug}-CD{id}`: cinema page, 200, has lat/lon, sessions and `areas[]` for 5 dates. A way to get later dates without a query string.
- `https://cdn.district.in/sitemap/sitemap-movies.xml` and children: 200, city, cinema and movie+city page lists.
- `https://ticketnew.com/movies`: 200, a District front end (assets on `cdn.district.in`). Not a second price.

**Section order.** District sends no section positions. For cinemas without a seat map the page draws sections under a screen and orders them by name (`fromScreen()` in `public/seats.js`: classic/silver, then classic plus/executive, prime/gold, prime plus, recliner/platinum). This is a guess from the usual hall layout, and the page says so. If any name is unknown, District's order is kept.

### Miraj and MovieMax (same vendor API)

Base: `https://mirajcinemas.com/api/v1.0/webapp/` and `https://moviemax.co.in/api/v1.0/webapp/`. These three are the only paths `directUrl()` will build.

| Call | Method and parameters | We read | Cache |
|---|---|---|---|
| `now-showing` | POST, body `{}`, `content-type: application/json` | `data[]`: `Film_strCode`, `Film_strTitle`, `language_name` | 180 s |
| `session/{Film_strCode}/{YYYY-MM-DD}` | GET | `data.sessionsArr[].sessionDetails[]`: `id`, `name`, `address`, `timing[]{id, time, seats_available_for_sale}` | 180 s; a match is kept 10 min |
| `seat_layout/{timing.id}/{sessionDetails.id}` | GET | `data.seatLayout.result.seats` | 180 s |

The Miraj `session` response is about 4.3 MB and takes about 9 s; its timeout is 45 s. It repeats every cinema once per date tab.

```
session:     {"data":{"sessionsArr":[{"sessionDetails":[{"id":"0161","name":"Miraj Cinemas: Newtown, Kolkata",
               "address":"..., West Bengal 700156, India","timing":[{"time":"2026-12-24 05:45:00.000","id":52563,
               "seats_available_for_sale":56,"total_seats_available":156}]}]}]}}
seat_layout: {"data":{"seatLayout":{"result":{"seats":{"ScreenOnTop":false,"area":[{"strAreaDesc":"RECLINER",
               "Price_curPrice":660,"Price_curTax1":50.34,"Price_curTax2":50.34,"rows":[{"intGridRowID":1,"strRowPhyID":"A",
               "seats":[{"strGridSeatNum":"2","strSeatNumber":"19","strSeatStatus":"0"}]}]}]}}}}}
```

**Seat layout rules** (as Miraj's own site draws them):

| `strSeatStatus` | Meaning |
|---|---|
| `0` | free |
| `1`, `3`, `5` | sold |
| `10` | no seat (aisle or gap) |
| anything else | not known, never shown as free |

- Free counts matched District's seats left on two shows (Miraj 192, MovieMax 52).
- `strGridSeatNum` is the column. Missing numbers in `intGridRowID` within a section are walkways.
- Seat number shown: `strSeatNumber` if `staticStrSeatNumber` or `reverseSeat` is true; otherwise a running count over seats that have a number, in the order sent (Miraj sends `strSeatNumber` counting down).
- Screen side: `ScreenOnTop` true means top, otherwise bottom. Areas and rows are drawn in the order sent. Every real layout seen so far is bottom.
- `Price_curPrice` includes GST; `Price_curTax1 + Price_curTax2` is the GST per ticket. It can be absent or zero (MovieMax Noida), then the slab split is used.

**robots.txt** (both): `User-agent: *`, `Allow: /.well-known/`, then `Disallow:`. The files are short and ambiguous; read them again before any wider use. No anti-scraping clause was seen in the site bundle; terms of use were not reviewed.

**Calls we must never make**

- Any `/webapp/` path other than the three above.
- Any lock, seat set or transaction call, including `convenience-fee` (it needs a `Transaction_ID`, which exists only after seats are locked): these hold real seats and start a real booking.

Also tried: `moviesbycinema` and `citylist` answered 422 or the HTML page.

### PVR INOX

Base: `https://api3.pvrcinemas.com/api/`. `pvrUrl()` builds only these four read paths:

| Call | Method and parameters | We read | Cache |
|---|---|---|---|
| `v1/booking/content/city` | POST; body `{"lat":"...","lng":"..."}`; `city` header `India` | `output.cc`: `name`, `lat`, `lng` | 1 h |
| `v1/booking/content/search` | POST; body `{"city":"...","lat":"...","lng":"...","type":"HOME"}` | `output.ns[]`: `id`, `filmName`, `films[].filmCommonName`, `films[].language`, `films[].format` | 180 s |
| `v1/booking/content/msessions` | POST; body `{"city":"...","mid":"...","lat":"...","lng":"...","dated":"NA"}` | `output.movieCinemaSessions[]`: cinema coordinates, `experienceSessions[].shows[]` | 180 s |
| `v1/booking/ticketing/seatlayout` | POST; body `{"dated":"YYYY-MM-DD","encrypted":"...","onPage":false,"layoutType":"NEW"}` | `output.priceList`, `output.rows` | 180 s |

Every call sends the same ordinary web-client headers: `content-type: application/json`, `chain: PVR`, `city` (the PVR city, or `India` for the city call), `appVersion: 1.0`, `platform: WEBSITE`, `country: INDIA`, `Authorization: Bearer`. The bearer value is empty; there is no login, cookie or copied app token. `cinemas` and `csessions` are not called.

- `msessions` is the show list: `showDateStr`, 12-hour `showTime`, `screenName`, `movieFormat`, `soundFormat`, `screenType`, `language`, `status`, `encrypted`. Status `0` is lapsed, `3` is housefull; only `1` (available) and `2` (filling up fast) are matched. The same cinema and time can appear on several screens, so screen name, format words and language break ties; still ambiguous means no match.
- The `dated` body field takes `NA` for today or a `YYYY-MM-DD` date. Only `NA` returns `output.days[]` (the bookable dates); a chosen date is used to fetch that day's shows and the fallback reads `days` from `NA` when needed.
- `search` is grouped by film and language; `films[]` carries the base title and variants. `mid` for `msessions` is the group's `id`.
- The fallback film card also reads `miv` (poster over https), `certificateLk` (`T.B.A` is treated as no certificate), `mlength`, `releaseDate`, `starring` and `grs`.
- `seatlayout`: `priceList[priceCode]` has `description`, `price`, `totalGstPerTkt`, `convFee`, `cgst`, `sgst`. `rows[]` has `t: 'area'` headings such as `RECLINER (2000.00)` followed by `t: 'seats'` rows; cells carry `displaynumber`/`sn`, `pc`/`c`, `s`, `st`. `s` is `0` gap, `1` selectable, `2` sold; `st` is a seat kind, not availability. Rows keep their column positions, and the screen is above the rows.
- PVR's own grand total adds `price + convFee + cgst + sgst` per ticket. `parsePvrLayout()` stores `fee = convFee + cgst + sgst` on each section; when all picked sections have it, the bill automatically includes a "Convenience fee, including GST" line and `final` is true. If `fee_pvrinox` is typed, it replaces that published fee. If any component is absent, no fee is assumed.
- Matching: city from the cinema coordinates through `city` (`output.cc.name`), film by normalised base title and language in `search`, cinema by nearest coordinates within 1 km, show by date, start minute and status with screen/format/language tie-breaks, section by name after dropping prices, `rows` and `3D`.

**robots.txt** (`https://www.pvrcinemas.com/robots.txt`, checked 2026-12-24): 33 specific disallows, none for `/api` or the root. Terms of use were not reviewed.

**Calls we must never make:** any PVR path outside the four above, or anything that locks, reserves, sets seats or starts a booking.

### How a District show is matched to a direct one

1. Chain: District cinema name starts with `Miraj`, `MovieMax` or `Movie Max` for the vendor API; otherwise a name containing `PVR` or `INOX` goes to PVR INOX.
2. Miraj/MovieMax film: title equal after dropping bracketed text, `2D`, `3D`, `4DX`, `IMAX` and punctuation; same language; the title has `3D` exactly when the District format does. PVR film: base title and language from `search`.
3. Miraj/MovieMax cinema: same 6 digit pincode, else same full name; exactly one candidate. PVR cinema: nearest coordinates within 1 km.
4. Show: Miraj/MovieMax need exactly one `timing` starting at the same date and minute. PVR takes the same date and minute, skips lapsed and housefull shows, then uses screen name, format words and language to break ties.
5. Section: names equal after dropping `3D`, `row`/`rows`, price labels and punctuation, with one price.

Any miss gives an `unavailable` entry and District's figures still show. Seen or visible in the code:

| Case | Result |
|---|---|
| MovieMax show about 14 minutes from starting did not match (MovieMax Kanjurmarg) | Probably dropped from the chain's list near start; not confirmed |
| District `3D RECLINER` against MovieMax `RECLINER` | Fixed by rule 5 |
| Chain titles with extra words, such as `-ATMOS` or `MS INF-VSN` | Rule 2 rejects them |
| Two shows of one film at the same minute in two screens | Rule 4 rejects both |

### BookMyShow

- Tried: `GET https://in.bookmyshow.com/robots.txt`.
- Answer: HTTP 403, a Cloudflare page titled `Attention Required! | Cloudflare`.
- Stopped there: a bot block. No official public developer API was found. Cuelinks and EarnKaro list affiliate links (commission, no data).

### Cinepolis

- `https://cinepolisindia.com/` loads (200). Its JavaScript uses `https://api_new.cinepolisindia.com/api` (`movies/cities`, `movies/now-playing`, `movies/show-times/...`).
- Tried: `GET https://api_new.cinepolisindia.com/api/movies/cities`.
- Answer: HTTP 403, Cloudflare `Attention Required!`.
- Stopped there.

Cinepolis cinemas still appear with District's price. That is District's price for that cinema, not the chain's own. PVR and INOX cinemas appear with PVR INOX's own price when the show and section match; otherwise only District's price shows.

### Other platforms

| Source | What happened |
|---|---|
| Rajhans `https://console.rajhanscinemas.com/api/` | Not called: its client sends `appVersion`, `platform` and a bearer token |
| Wave `https://wavecinemas.com/` | Pages 200; showtimes are POSTs with a CSRF token, not fetched |
| Justickets `https://www.justickets.in/` | Page 200; a guessed data URL gave 404 |
| Mukta A2 `https://www.muktaa2cinemas.com/` | Redirects to the Bahrain site |
| Wikidata `https://query.wikidata.org/sparql` | Works (CC0); not used |
| TMDB `https://api.themoviedb.org/3` | 401 without a key. Free for non-commercial use with attribution: themoviedb.org/settings/api |
| OMDb `https://www.omdbapi.com/` | 401 without a key. Free 1,000 a day: omdbapi.com/apikey.aspx |

### Events

Exact calls, fields, samples and curl commands: `PARTNER-CALLS.md`. Checked 2026-12-24.

| Source | Used | robots.txt and terms |
|---|---|---|
| District event sitemaps, city, category and event pages | Yes | As under District above: no query URLs; personal, non-commercial use |
| HighApe `https://highape.com/{city}` and event pages | Yes | Allows all but `/api/`, `/account/`, `/ticket/`; no clause on automated access in its terms |
| AllEvents `https://allevents.in/{city}/{category}` | No | `robots.txt` says collecting its data is not permitted; official API at developer.allevents.in |
| Skillbox `https://www.skillboxes.com/events-{city}` | No | 200, but an app shell with no event data; terms render only in the app |
| Eventbrite | No | Terms page answered 403 |
| SortMyScene | No | 403 |
| MeraEvents | No | `robots.txt` refuses AI crawlers |

District events are cached 30 min, HighApe the same. A cold city took 9 to 11 s for Bengaluru and Mumbai and 3 s for Mysuru.

### Used by the page, outside this folder

- Location lookup (`../shared/geo.mjs`): `nominatim.openstreetmap.org`, `photon.komoot.io`, `api.postalpincode.in`.
- Map (`../shared/map.js`): MapLibre GL 5.6.0 from `unpkg.com`; tiles and fonts from `tiles.openfreemap.org`.

Their terms are not covered here.

### Card offers

Official bank or District pages; the URL for each is in `data/offers.json`. Not found on an official page and left out: PVR Passport, weekday deals, UPI and wallet offers, HDFC Diners, Kotak buy-one-get-one, BookMyShow's own offer pages.

## Stored data

| File | From | Refresh |
|---|---|---|
| `data/offers.json` (13 entries) | Each entry's `source_url` | Monthly, and before 2026-12-31 when the HSBC offers end. Open the URL, correct the fields, set `checked_on`. Where two documents disagree, keep the lower limit. `flat_fnb` and expired entries are hidden |
| `data/fees.json` | GST Council release, chain tax fields, District booking terms | When GST changes. The rates that run are in `gstSplit()` in `pricing.mjs`; change both |
| `samples/*` | Trimmed live responses (`*_event*`, `highape_city` for events; `pvrinox_*` for PVR INOX) | When a source changes shape. Keep only fields the code reads; never add a `cinemas` response. `*_now_showing.json` and `wikidata.json` are not used by any test |

Nothing about the user is stored on the server. The browser keeps ticked cards and ticket count in `localStorage` under `tickets`.

## When it breaks

| Symptom | Likely cause | Confirm | Fix |
|---|---|---|---|
| City list empty, `District city list changed shape` | Sitemap moved or changed | `curl` the sitemap URL | Update `CITY_SITEMAP` or `citySlugs()` |
| `District movie list changed shape` | City page JSON-LD changed | `curl` a city page, look for `ItemList` | `movieList()` |
| `District page has no show list...` or `...entries changed shape` | `__NEXT_DATA__` changed | `curl` a movie+city page, follow the field table | `movieShows()`, `session()` |
| Every District call gives 403 or a challenge | District is blocking us | `curl -I` the page | Stop. Record it here. Do not work around it |
| `Could not match this film...` | Title or format differs on the chain | Compare `now-showing` titles with District's | `matchFilms()` |
| `Could not match this cinema and show time...` | No pincode in an address, two candidates, show already dropped | Read the `session` response for that film and date | `matchTiming()` |
| `...sent no seat positions` | Layout changed | Read `seat_layout` for that show | `parseLayout()` |
| Seats marked `?` | New status code | Find the code in the chain site's seat script | `STATUS` in `direct.mjs`; `parsePvrLayout()` in `pvrinox.mjs` |
| `Could not find PVR INOX’s city...` | Cinema coordinates missing or `city` changed shape | `curl` `v1/booking/content/city` with the cinema coordinates | `pvrCityFor()` in `api.mjs`; `pvrCity()` in `pvrinox.mjs` |
| `Could not match this film on PVR INOX’s site.` | Title or language differs in `search` | Compare `output.ns[].filmName`, `films[].language` | `matchPvrFilm()` |
| `Could not match this cinema and show time on PVR INOX’s site.` | Cinema over 1 km away, show lapsed/housefull, or ambiguous at the same minute | Read `msessions` for that film and city | `matchPvrShow()` |
| `PVR INOX’s own site sent no seat positions...` | `seatlayout` shape changed | Read `seatlayout` for that encrypted show | `parsePvrLayout()` |
| A show is listed at a time that has passed; its seat map says it is closed | `msessions` still marks it available after the start time | Compare `showTimeStamp` with the current time; `seatlayout` answers code 12002 | `pvrCinemas()` drops shows at or before `now()`; `pvrLayout()` shows the closed message if this is hit in a race |
| PVR convenience fee line is missing | `priceList` lacks `convFee`, `cgst` or `sgst` | Inspect `priceList` in the seat layout | `parsePvrLayout()`; the fee stays typed from checkout |
| `PVR INOX’s film list changed shape.` | `search` moved its `output.ns[]` groups | Read `search` for a city | `pvrMovieList()` |
| `PVR INOX’s show list changed shape.` | `msessions` moved `output.movieCinemaSessions[]` | Read `msessions` for a film | `pvrCinemas()` |
| `Could not find this city on the map.` | The city name did not geocode, so PVR's city lookup has no point | Call `/api/geo/locate?q=<city name>` | `cityCentreFor()` in `api.mjs` |
| `That show is no longer listed. Load the shows again.` | PVR dropped the show, or its encrypted id changed | Read `msessions` for that film and city | Reload the movie and pick the show again |
| Date select missing, or it only offers today | `msessions` with `dated: "NA"` returned no `output.days` | Read that answer's `days[]` | `pvrDays()`; a dated answer does not carry the day list |
| `District events page changed shape` or `...event page changed shape` | Page data moved | Look for `EventData` or JSON-LD `Event` | `districtList()`, `districtEvent()` |
| `HighApe ... changed shape` | Page data moved | Look for `initialListing` | `highapeList()`, `highapeEvent()` |
| One event shows twice | Names or venues differ between sites | Compare the two listings | `sameEvent()`; prefer a missed merge to a wrong one |
| Poster tiles without images | Image moved to another host | Check the image URL's host | `IMAGE_HOSTS` |
| Map does not load | CDN or tile host down | Browser console | The list still works; `../shared/map.js` |

After a fix, add the case to `tickets.test.mjs`.

## When District refuses the server

District answers 403 to data-centre addresses such as Vercel's, and 200 to a home connection. We do not go around that with proxies or changed headers.

When the District movie list fails, `tickets/movies` asks PVR INOX's own `search` endpoint for the city instead. It returns the films with `via: "pvrinox"` and ids starting `pvr:`. `shows` uses PVR's `msessions` for such an id, and `seats` and `price` use its `seatlayout`, so the page still compares PVR INOX's cinemas, showtimes and seats, and adds the published convenience fee and card offers. The city point for PVR's city lookup comes from `../shared/geo.mjs` `locate()`, because the District city page that normally supplies it is unavailable. District is listed in `unavailable` with its 403.

Miraj and MovieMax need a District show to match their own session, so those chains are not listed in this path. `tickets/cards?price=250&count=2&date=2026-12-26` remains available but the page no longer uses it.

## Card pictures

Each offer in `data/offers.json` has `image`: `url` (the bank's own file), `page` (where we found it), and optional `zoom` and `at` to crop to the card. The browser loads them from the bank; we store no copies. If a file moves, the page draws a plain card instead: open `page`, copy the new address into `url`.

## Open issues

1. **District, Miraj and MovieMax booking fees still need the user.** PVR INOX publishes its convenience fee and its GST in the seat layout, which we add automatically; its checkout total has not been compared with a real booking. District shows its fee at checkout; Miraj and MovieMax only after a seat lock. Next: note real checkout fees by hand in a browser, with date and seat price.
2. **Public hosting is not covered by District's terms** (see District above). Next: read the terms in a browser; ask District.
3. **Show links are not confirmed to land on the chosen show**. District's page does load inside our `iframe` (checked 2026-12-23). Most links are built from the page's template. Next: click several, including one for a show District did not list a link for.
4. **Miraj and MovieMax matching misses** ATMOS and INFINITY VISION variants and shows about to start. PVR uses format words for tie-breaks. Past-midnight shows are untested. Next: map format words to District's `scrnFmt`.
5. **Default date, language and format only.** Next: try District cinema pages (`-CD{id}`), which carry 5 dates on a path without a query.
6. **No own prices for BookMyShow and Cinepolis.** Next: write to their business teams for a partner feed.
7. **A removed card id breaks pricing** for browsers that saved it (`price` rejects unknown ids).
8. **A map pin preselects a section only where there is no seat map.** For Miraj and MovieMax it opens the lowest-priced show without picking seats.
9. **`data/fees.json` is not read**; GST slabs and fee reasons live in code.
10. **Screen-on-top layouts** were tested with made-up data; PVR INOX now supplies a real screen-top layout, but the drawing has not been compared side by side with PVR's own screen.
11. **Axis SELECT spend condition** is unconfirmed (see its `notes`). GST on the booking fee and state ticket caps are unverified.
12. **Collecting `cinemas` is off limits** for the reason given under Sources; PVR uses `msessions` instead.
13. **Section order in the section view is a guess** from the names, with the screen drawn at the top.
14. **Event coverage is partial.** District category pages give only their first events; HighApe covers seven city areas; no comedy-only or concert-only specialist is read. Next: partner access.
15. **Some events appear twice** when sites spell names differently (House of Bandana Ft. Khyber and Khybier).
16. **The District-refused fallback covers PVR INOX only, and its show list has no price until the seat map opens.** District is listed in `unavailable`; Miraj, MovieMax, BookMyShow and Cinepolis have no direct city-to-show route. Next: add city listings for the direct chains and cache a show's seat-layout price for the show list.
16. **Kinds are partly guessed from names**, so some events sit under `other` or `nightlife`.
