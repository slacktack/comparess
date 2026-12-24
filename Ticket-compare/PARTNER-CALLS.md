# Partner calls

Every ticketing call the app makes, as the code makes it. Checked 2026-12-24. Not legal advice.

## Common to every call

Made by `fetchText` in `../shared/http.mjs`:

- Header `User-Agent: COMPARE/0.1 (local prototype)`. No cookie, login, key or token.
- Requests to one host start at least 1 s apart (`gap: 1000`).
- 15 s timeout unless stated (PVR INOX calls use 20 s, and District session calls use 45 s). A status outside 2xx becomes the error `<host> answered <status>`.
- Answers are cached in memory (cleared after 500 entries).
- On 401, 403, 429, a captcha or a bot challenge: stop. Record it. Do not work around it.

```bash
UA='COMPARE/0.1 (local prototype)'   # used by every curl below
node Ticket-compare/check-partners.mjs    # one request per partner, with a verdict
```

## Order of calls

Movies, from city to price:

| Step | Our route | Calls |
|---|---|---|
| City list | `cities` | 1 |
| City to movies | `movies` | 1, then 2 (location lookup first when `q` is given) |
| Movie to shows | `shows` | 1, 2, 3 |
| Show to seats | `seats` | 1, 2, 3; for a Miraj/MovieMax cinema also 4, 5, 6; for a PVR/INOX cinema also 12, 13, 14, 15 |
| Seats to price | `price` | Same as seats, then our own GST and card arithmetic. PVR INOX publishes a convenience fee, which is added automatically unless a checkout fee is typed |

Events: `events` makes call 1 (only to check the city), then 7 and 8 and HighApe 9 side by side. `event` makes 10 and/or 11.

When District's film list fails, the fallback is: `movies` makes a location lookup, then 12 and 13; `shows` makes 12, 13 and 14; `seats` makes 12, 14 and 15; `price` repeats those and adds the GST, card and fee arithmetic. The PVR `city` call gives the PVR city name and point; the fallback's map origin is the city's geocoded centre from the location lookup.

## District

robots.txt (`https://www.district.in/robots.txt`): `Allow: /` but `Disallow: /*?` and account, order and checkout paths, so no URL with a query string is ever fetched. Terms: District limits use to personal, non-commercial purposes (from a web search, clause text not read first hand). A public or paid service needs District's written permission.

### 1. Movie city list

- `GET https://cdn.district.in/sitemap/sitemap-movies-city.xml`, cache 24 h.
- Read: each `/movies/{city}-movie-tickets` URL, as the list of cities.

```bash
curl -A "$UA" https://cdn.district.in/sitemap/sitemap-movies-city.xml
```
```xml
<loc>https://www.district.in/movies/mysuru-movie-tickets</loc>
```

### 2. City page

- `GET https://www.district.in/movies/{city}-movie-tickets`, cache 180 s.
- Read: JSON-LD `ItemList` (movie id, name, URL, poster); `__NEXT_DATA__` (certificate, length, languages, city centre).
- Used for the movie list and the centre distances are measured from.

```bash
curl -A "$UA" https://www.district.in/movies/bengaluru-movie-tickets
```
```json
{"@type":"ItemList","itemListElement":[{"item":{"name":"King","url":"https://www.district.in/movies/king-movie-tickets-MV208857","image":"https://cdn.district.in/..."}}]}
```

### 3. Movie in a city

- `GET https://www.district.in/movies/{movie}-movie-tickets-in-{city}-MV{id}`, cache 180 s.
- Read from `__NEXT_DATA__`: cinemas (id, name, address, position, logo), shows (`cid`, `sid`, `showTimeISO`, `lang`, `scrnFmt`, `audi`), sections (`code`, `label`, `price`, `sAvail`, `sTotal`), movie details.
- Gives shows and District's prices. Only today's default date, language and format.

```bash
curl -A "$UA" https://www.district.in/movies/king-movie-tickets-in-bengaluru-MV208857
```
```json
{"cid":925,"sid":9149,"showTimeISO":"2026-12-24T06:30","lang":"Hindi","scrnFmt":"2D","audi":"AUDI 01","areas":[{"code":"0000000001","label":"PREMIUM","price":470,"sAvail":5,"sTotal":131}]}
```

Failure modes for 1 to 3: 403 from data-centre addresses (seen from Vercel); `District ... changed shape` when the page is redesigned. If the city page fails, `movies` falls back to PVR INOX calls 12 and 13 and marks the answer `via: "pvrinox"`; no District call is retried by a proxy or with changed headers.

## Miraj and MovieMax

Base `{chain}` is `https://mirajcinemas.com` or `https://moviemax.co.in`. `directUrl()` in `direct.mjs` builds only calls 4, 5 and 6. Never add another path, and never anything that locks or sets seats or starts a transaction: that holds real seats.

robots.txt (both): `User-agent: *`, `Allow: /.well-known/`, `Disallow:`. Short and ambiguous; read again before wider use. Terms not reviewed.

### 4. Films now showing

- `POST {chain}/api/v1.0/webapp/now-showing`, `content-type: application/json`, body `{}`, cache 180 s.
- Read: `data[]` `Film_strCode`, `Film_strTitle`, `language_name`. Used to find the District film.

```bash
curl -A "$UA" -X POST -H 'content-type: application/json' -d '{}' https://mirajcinemas.com/api/v1.0/webapp/now-showing
```
```json
{"data":[{"Film_strCode":"HO00001234","Film_strTitle":"King (Hindi)","language_name":"Hindi"}]}
```

### 5. Sessions of a film on a date

- `GET {chain}/api/v1.0/webapp/session/{Film_strCode}/{YYYY-MM-DD}`, cache 180 s, timeout 45 s; a matched show is kept 10 min.
- Read: `data.sessionsArr[].sessionDetails[]` `id`, `name`, `address`, `timing[]{id,time,seats_available_for_sale}`.
- Miraj's answer is about 4.3 MB and takes about 9 s.

```bash
curl -A "$UA" https://mirajcinemas.com/api/v1.0/webapp/session/HO00001234/2026-12-24
```
```json
{"data":{"sessionsArr":[{"sessionDetails":[{"id":"0161","name":"Miraj Cinemas: Newtown, Kolkata","address":"..., 700156","timing":[{"time":"2026-12-24 05:45:00.000","id":52563,"seats_available_for_sale":56}]}]}]}}
```

### 6. Seat layout

- `GET {chain}/api/v1.0/webapp/seat_layout/{timing.id}/{sessionDetails.id}`, cache 180 s.
- Read: `data.seatLayout.result.seats`: `ScreenOnTop`, `area[]` (`strAreaDesc`, `Price_curPrice`, `Price_curTax1`, `Price_curTax2`, `rows[].seats[]`).
- Draws the seat map and gives the chain's own price and GST.

```bash
curl -A "$UA" https://mirajcinemas.com/api/v1.0/webapp/seat_layout/52563/0161
```
```json
{"data":{"seatLayout":{"result":{"seats":{"ScreenOnTop":false,"area":[{"strAreaDesc":"RECLINER","Price_curPrice":660,"Price_curTax1":50.34,"Price_curTax2":50.34,"rows":[{"strRowPhyID":"A","seats":[{"strGridSeatNum":"2","strSeatStatus":"0"}]}]}]}}}}}
```

The ids in these curls are examples; take live ones from calls 4 and 5. Failure modes: no match between District's and the chain's film, cinema or time; a new seat status code (shown as unknown); 422 or an HTML page on other paths. The District price still shows.

## PVR INOX

Base: `https://api3.pvrcinemas.com/api/`. `pvrUrl()` in `pvrinox.mjs` builds only calls 12, 13, 14 and 15. Never add another path, and never anything that locks, reserves, sets seats or starts a transaction. No login, cookie or copied app token is used.

Every call sends the ordinary public web-client headers `content-type: application/json`, `chain: PVR`, `city` (the resolved PVR city, or `India` for the city call), `appVersion: 1.0`, `platform: WEBSITE`, `country: INDIA`, and `Authorization: Bearer` with no value after `Bearer`.

robots.txt (`https://www.pvrcinemas.com/robots.txt`, checked 2026-12-24): 33 specific disallows, none for `/api` or the root. Terms of use were not reviewed.

### 12. City for a point

- `POST https://api3.pvrcinemas.com/api/v1/booking/content/city`, cache 1 h.
- Body `{"lat":"<lat>","lng":"<lon>"}`; `city` header `India` because the endpoint requires a non-empty header but resolves from the point.
- Read: `output.cc.name`, `lat`, `lng`. The code uses those coordinates for the city's later requests.

```bash
curl -A "$UA" -X POST 'https://api3.pvrcinemas.com/api/v1/booking/content/city' \
  -H 'content-type: application/json' -H 'chain: PVR' -H 'city: India' \
  -H 'appVersion: 1.0' -H 'platform: WEBSITE' -H 'country: INDIA' -H 'Authorization: Bearer' \
  -d '{"lat":"12.9716","lng":"77.5946"}'
```
```json
{"status":200,"output":{"cc":{"name":"Bengaluru","lat":"12.915336","lng":"77.373046"}}}
```

### 13. Films showing in a city

- `POST https://api3.pvrcinemas.com/api/v1/booking/content/search`, cache 180 s, body `{"city":"Bengaluru","lat":"12.915336","lng":"77.373046","type":"HOME"}`.
- Read: `output.ns[]`: group `id` (used as `mid`), `filmName`, `films[].filmCommonName`, `films[].language`, `films[].format`; for the fallback card also `miv`, `certificateLk`, `mlength`, `releaseDate`, `starring`, `grs`.
- The live answer is about 1.57 MB.

```bash
curl -A "$UA" -X POST 'https://api3.pvrcinemas.com/api/v1/booking/content/search' \
  -H 'content-type: application/json' -H 'chain: PVR' -H 'city: Bengaluru' \
  -H 'appVersion: 1.0' -H 'platform: WEBSITE' -H 'country: INDIA' -H 'Authorization: Bearer' \
  -d '{"city":"Bengaluru","lat":"12.915336","lng":"77.373046","type":"HOME"}'
```
```json
{"status":200,"output":{"ns":[{"id":"36353","filmName":"KING (HINDI)","films":[{"language":"Hindi","format":"","filmCommonName":"KING"}]}]}}
```

### 14. Sessions of a film

- `POST https://api3.pvrcinemas.com/api/v1/booking/content/msessions`, cache 180 s, body `{"city":"Bengaluru","mid":"36353","lat":"12.915336","lng":"77.373046","dated":"NA"}`.
- `dated` is `NA` for the current day or a `YYYY-MM-DD` date. Only the `NA` answer returns `output.days[]` (`dt`, `wd`, `enable`, the bookable dates); a dated answer returns that day's shows. The fallback calls `NA` when it needs the date list.
- Read: `output.movieCinemaSessions[]`: `cinema.theatreId`, `name`, `latitude`, `longitude`; `experienceSessions[].shows[]`: `showDateStr`, 12-hour `showTime`, `screenName`, `filmFormat`, `movieFormat`, `soundFormat`, `screenType`, `language`, `status`, `statusTxt`, `encrypted`.
- Status `0` is Lapsed and `3` is Housefull; only `1` and `2` are matched. The same cinema and minute can have several shows on different screens; screen name, format words and language break ties, and any remaining ambiguity is skipped.

```bash
curl -A "$UA" -X POST 'https://api3.pvrcinemas.com/api/v1/booking/content/msessions' \
  -H 'content-type: application/json' -H 'chain: PVR' -H 'city: Bengaluru' \
  -H 'appVersion: 1.0' -H 'platform: WEBSITE' -H 'country: INDIA' -H 'Authorization: Bearer' \
  -d '{"city":"Bengaluru","mid":"36353","lat":"12.915336","lng":"77.373046","dated":"NA"}'
```
```json
{"status":200,"output":{"movieCinemaSessions":[{"cinema":{"theatreId":"529","name":"King's PVR Directors cut Forum REX WALK Bengaluru","latitude":"12.97255341","longitude":"77.6067667"},"experienceSessions":[{"shows":[{"showDateStr":"2026-12-24","showTime":"10:30 PM","screenName":"AUDI 02","language":"Hindi","status":1,"statusTxt":"Available","encrypted":"..."}]}]}]}}
```

### 15. Seat layout

- `POST https://api3.pvrcinemas.com/api/v1/booking/ticketing/seatlayout`, no shared cache; the parsed map is kept 180 s per city, date and encrypted show.
- Body must be exactly shaped like `{"dated":"2026-12-24","encrypted":"...","onPage":false,"layoutType":"NEW"}`: `onPage` is a boolean, not a string, and `Authorization` is exactly `Bearer` without a trailing space, or the API answers 400 `Failed to read request`.
- Read: `output.priceList` (`price`, `description`, `totalGstPerTkt`, `convFee`, `cgst`, `sgst`); `output.rows`: `t: 'area'` headings with a price in brackets, then `t: 'seats'` rows with cells `displaynumber`, `sn`, `pc`/`c`, `s`, `st`.
- Cell `s`: `0` gap, `1` selectable, `2` sold. `st` is a seat kind, not availability. The screen is above the rows. Columns keep their positions.
- PVR's own grand total adds `price + convFee + cgst + sgst` per ticket. The parser stores `fee = convFee + cgst + sgst` on each section, and the bill includes it automatically when every picked section has all three values; a typed `fee_pvrinox` replaces it.

```bash
curl -A "$UA" -X POST 'https://api3.pvrcinemas.com/api/v1/booking/ticketing/seatlayout' \
  -H 'content-type: application/json' -H 'chain: PVR' -H 'city: Bengaluru' \
  -H 'appVersion: 1.0' -H 'platform: WEBSITE' -H 'country: INDIA' -H 'Authorization: Bearer' \
  -d '{"dated":"2026-12-24","encrypted":"...","onPage":false,"layoutType":"NEW"}'
```
```json
{"status":200,"output":{"priceList":{"RE-RECLINER":{"price":"2000.00","description":"RECLINER","convFee":69.0,"cgst":6.21,"sgst":6.21,"totalGstPerTkt":"305.08"}},"rows":[{"t":"area","n":"RECLINER (2000.00)"},{"t":"seats","n":"A","s":[{"displaynumber":"1","pc":"RE-RECLINER","s":1,"st":2}]}]}}
```

Failure modes: a missing match for city, film, cinema or time; a lapsed or housefull show; `seatlayout` 400 for a malformed body; 500 code 12002 `Sorry, This Show is Closed for booking.` for a closed show; or a changed response shape. A 401, 403, 429 or challenge is a refusal: stop and record it. District's figures still show when PVR INOX fails in the normal flow. In the fallback District has already failed, so the page shows PVR INOX in `unavailable` and no showtimes or seats until it answers again.

The fallback uses the same four calls: `search` gives its film groups (ids become `pvr:<id>`), `msessions` gives its cinemas and showtimes (encrypted show ids start `pvr:`), and `seatlayout` gives the seat map and price. It does not call `cinemas` or `csessions`.

## Events

### District

Same robots.txt and terms as above.

#### 7. Which cities and categories exist

- `GET https://cdn.district.in/sitemap/event-upcoming-city-pages.xml` and `.../event-genre-city-pages.xml`, cache 24 h, 6 s limit.

```bash
curl -A "$UA" https://cdn.district.in/sitemap/event-upcoming-city-pages.xml
curl -A "$UA" https://cdn.district.in/sitemap/event-genre-city-pages.xml
```
```xml
<loc>https://www.district.in/events/upcoming-events-in-bengaluru</loc>
<loc>https://www.district.in/events/music-in-bengaluru-book-tickets</loc>
```

#### 8. City and category pages

- `GET https://www.district.in/events/upcoming-events-in-{city}`
- `GET https://www.district.in/events/{genre}-in-{city}-book-tickets` for `comedy`, `music`, `theatre`, `nightlife`, `sports`, `fests-fairs`, `fitness-events`, `performances`, where listed (comedy is fetched always).
- Up to 9 requests for a city, 1 s apart. Cache 30 min. All must answer within 12.5 s; later ones are left out and reported.
- Read from the streamed page data, each `EventData`: `name`, `event_slug`, `start_time_epoch`, `end_time_epoch`, `venue_name`, `locality`, `lat`, `long`, `distance`, `price_string`, `image`. Sold out from JSON-LD `ItemList` `offers.availability`. Events over 80 km from the city are dropped.
- A category page lists only its first events (about 12 to 22), so coverage is not complete.

```bash
curl -A "$UA" https://www.district.in/events/upcoming-events-in-bengaluru
curl -A "$UA" https://www.district.in/events/comedy-in-bengaluru-book-tickets
```
```json
{"name":"The Boibhob Show","event_slug":"vaibhav-sethia-experimental-show-apr12-2026","start_time_epoch":1798284600,"venue_name":"The Comedy Theatre - Indiranagar, Bangalore","price_string":"₹799","locality":"Indiranagar","lat":12.9701,"long":77.6392}
```

#### 10. Event page

- `GET https://www.district.in/events/{slug}-buy-tickets`, cache 30 min.
- Read: JSON-LD `Event` (name, times, venue, position, `offers.lowPrice`, `highPrice`, ticket tiers with availability), and the page's age, language and duration notes.

```bash
curl -A "$UA" https://www.district.in/events/vaibhav-sethia-experimental-show-apr12-2026-buy-tickets
```
```json
{"@type":"Event","name":"The Boibhob Show","startDate":"2026-12-26T11:30:00.000Z","offers":{"lowPrice":799,"highPrice":799,"offers":[{"name":"Regular Ticket - Admits 1","price":799,"availability":"http://schema.org/InStock"}]}}
```

Failure modes: 403 as for movies; 404 for a removed event; `changed shape`. HighApe's listings still show. The lowest tier can be a child ticket, so "from" prices are not always an adult price.

### HighApe

robots.txt: `Allow: /`, disallows `/api/`, `/account/`, `/ticket/`. We fetch none of those. Terms (`https://highape.com/legal/terms`, read 2026-12-24): no clause on automated access found. Cities: bangalore, mumbai, pune, hyderabad, chennai, goa, delhi-ncr (`HIGHAPE_CITY` in `events.mjs`).

#### 9. City page

- `GET https://highape.com/{city}`, one request, cache 30 min. About 1.8 MB.
- Read `initialListing.events[]`: `title`, `href`, `start`, `venue`, `locality`, `lat`, `lng`, `priceLabel`, `image`, `bookingEnabled`.
- The page mixes in trips and other cities; events over 80 km from the middle of the list are dropped, ones without a position are kept.
- "Free" on HighApe is often a guestlist with conditions. "Free" on a listing that cannot be booked is treated as unknown.

```bash
curl -A "$UA" https://highape.com/bangalore
```
```json
{"title":"La Noche Celeste 2027","href":"/bangalore/events/la-noche-celeste-2027-csi0xtt50v","venue":"Finn - The Luxury Club","priceLabel":"₹1499","start":"2026-12-31T20:00:00+05:30","lat":"12.933825","lng":"77.614883"}
```

#### 11. Event page

- `GET https://highape.com/{city}/events/{slug}`, cache 30 min.
- Read: JSON-LD `Event` (name, times, venue, availability) and the page's `event` object (`min_price`, `max_price`, `booking`, locality, categories). No ticket tiers are published, only the range.

```bash
curl -A "$UA" https://highape.com/bangalore/events/la-noche-celeste-2027-csi0xtt50v
```
```json
{"name":"La Noche Celeste 2027","booking":1,"min_price":1499,"max_price":120000,"conv_fee":1}
```

Failure modes: `HighApe ... changed shape`; a city it does not cover. District's listings still show.

## Partners that refuse us or are not used

Do not call these from the app. "Observed" is what one plain request got.

| Partner | Observed |
|---|---|
| BookMyShow | `robots.txt` answered 403 with a Cloudflare block page (2026-12-23) |
| Cinepolis | Data host answered 403, Cloudflare (2026-12-23) |
| SortMyScene | 403 (2026-12-24) |
| AllEvents | Pages answer 200, but `robots.txt` says collecting its data is not permitted and points to its API (developer.allevents.in) |
| Eventbrite | The terms page answered 403, so terms could not be read |
| MeraEvents | `robots.txt` refuses AI crawlers |
| Skillbox | Pages are an empty app shell with no event data; its terms render only in the app |
| Rajhans | Its web app sends a bearer token; not called |
| Wave Cinemas | Showtimes need a CSRF token; not called |

For any of these the route is the partner's own API or affiliate programme, with its permission.

## Moving to your own server

Run it (Node 22, nothing to install):

```bash
PORT=4100 node server.mjs      # listens on 127.0.0.1 only
```

Put a reverse proxy (Caddy, nginx) with HTTPS on the same machine in front of `127.0.0.1:4100`, and keep the process alive with systemd or similar. Unlike Vercel, one long-running process keeps its cache between visitors: partners get fewer requests and repeat answers are fast. The cache is lost on restart.

Before moving, on the new server:

```bash
node Ticket-compare/check-partners.mjs
```

| Verdict | Meaning |
|---|---|
| accepted | 200 with the data the app reads |
| refused | 401, 403 or 429. Stop for that partner |
| answered, but not with the data we read | A challenge page or a redesign. Open it and look |
| no answer | Network, DNS or timeout |

**A rented data-centre server may be refused too.** District appears to refuse by network: Vercel got 403 where a home connection got 200. A new host is not sure to be different, so run the check before paying for a long term, and again now and then. If it is refused, the ticket page falls back to PVR INOX's own site (calls 12 to 15). District's broader cinema list is then lost. The remaining options are a connection District accepts (for example a machine at home or in an office) or official partner access. Every visitor's requests would leave from that one address, and District's terms still apply to a public service.
