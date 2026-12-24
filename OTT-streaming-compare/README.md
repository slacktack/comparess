# Streaming compare

## What it does

The user adds films, series, TV serials, sports or whole services to a list. The page answers with what to buy, the monthly cost and what is paid today, using direct plans and (once a mobile network is given) telecom packs.

- Run: `node server.mjs` from the project root, then open `http://localhost:4100/ott/` (`PORT` changes the port).
- Test: `node --test ott.test.mjs` in this folder. Tests are offline.
- Refresh titles: `node build-titles.mjs` (15 to 20 minutes, mostly Wikidata and TVmaze).

## Files

| File | What it holds |
| --- | --- |
| `api.mjs` | Routes, the live Jio feed, sports and team matching |
| `solver.mjs` | Cheapest cover of the list, costs, savings, watching in turn |
| `titles.mjs` | Loading, grouping and fuzzy search of the title index |
| `facts.mjs` | Pictures and facts for titles on screen; `posterSources` is where a new poster source goes |
| `build-titles.mjs` | Refreshes `data/titles/` |
| `public/index.html`, `style.css`, `app.js` | The page |
| `public/answer.js` | Turns a compare result into the buy list |
| `public/state.js` | The list and settings in the address and localStorage, checked on read |
| `ott.test.mjs` | Tests |
| `data/` | Plans, packs, sports, offers, title index |
| `samples/` | Saved responses used by tests |

## Our routes

All are `GET /api/ott/<name>`. A bad value answers 400 with `{"error": "..."}`.

| Route | Parameters | Returns |
| --- | --- | --- |
| `options` | none | services with `availability` (`direct`, `packs`, `none`), competitions, cards, languages, catalogues not read |
| `titles` | `q` (2 to 100 characters), or `keys` (comma separated, up to 24) | matching titles and sports |
| `details` | `keys` | picture, credit, trailer id and facts for each title |
| `browse` | `lang`, `service` (both optional) | up to 12 titles that have a picture |
| `plans` | `service` (one id) | every direct plan and telecom pack for it |
| `compare` | see below | the options, what to leave out, what each item adds |

`compare` parameters: `services`, `sports` (ids, comma separated), `titles` (keys), `screens` 1 to 4, `res` 0, 480, 720, 1080 or 2160, `ads` yes or no, `tv` yes or no, `maxmonths` 1 to 12, `network` jio, airtel, vi or none, `recharge` 1 to 10000 with `every` 1 to 400 (needs a network), `card` (an offer id). At most 24 items.

Example: `/api/ott/compare?services=netflix,jiohotstar&network=none`, trimmed:

```json
{"confirmed":[{"items":[{"name":"Netflix Mobile","price":149,"billing":"1 month"},{"name":"JioHotstar Mobile","price":499,"billing":"12 months"}],
  "monthly":{"total":190.58},"today":{"total":648},"year":{"total":2287}}], "check":[], "unavailable":[]}
```

## Sources

Checked 2026-12-23 and 2026-12-24. User-Agent `New-Compares/0.1 (local prototype)`, no logins, no keys. Terms of use were not read beyond robots.txt unless said.

### Title catalogues, one entry per service

| Service | Address | What happened | In the index |
| --- | --- | --- | --- |
| JioHotstar | `hotstar.com/in/new-sitemap-MOVIE-1.xml`, `-SHOWS-1.xml` | 200. India only. Name and type from the URL; no year, language or image. Title pages answer 200 with no `og:image` or title data. | listed |
| Sun NXT | `sunnxt.com/sitemap/movies.xml`, `tvshows.xml` | 200, with thumbnails; year and language from some URLs | listed |
| aha | `aha.video/sitemap/sitemap-detail.xml` | 200. Title pages carry `og:image`. | listed |
| ManoramaMAX | `manoramamax.com/movie0.xml`, `shows0.xml` | 200, with thumbnails | listed |
| ETV Win | `etvwin.com/movies-sitemap.xml`, `series-sitemap.xml` | 200. Title pages (on `www.`) carry `og:image`. | listed |
| Lionsgate Play | `lionsgateplay.com/sitemap.xml` | 200; year from the ID. Title pages are an empty app shell. | listed |
| Chaupal | `chaupal.com/movie.xml`, `shows.xml` | 200, with thumbnails | listed |
| Tarang Plus | `tarangplus.in/sitemap.xml` | 200, flat list of 500 URLs, few are titles | listed |
| Netflix | `netflix.com/sitemap/index` | **Not fetched: robots.txt is `Disallow: /` for `*`. Do not fetch netflix.com.** The home page was fetched once by mistake during research. `help.netflix.com` is a separate host and allows the plan page. | Wikidata, TVmaze |
| STAGE | `stage.in/sitemap.xml` | **Do not fetch: robots.txt has `Disallow: /sitemap.xml` and `/*.xml`.** The index and one child sitemap were fetched by mistake during research; nothing from them is kept. | TVmaze only |
| ZEE5 | `zee5.com/robots.txt` | 403 | Wikidata, TVmaze |
| SonyLIV | `sonyliv.com/robots.txt`, `/sitemap.xml` | robots.txt timed out twice; sitemap 403 | Wikidata, TVmaze |
| Hoichoi | `hoichoi.tv/sitemap.xml` | robots.txt 200, sitemap 403 | Wikidata, TVmaze |
| Crunchyroll | `crunchyroll.com/sitemap.xml` | 403 | TVmaze |
| Prime Video | `primevideo.com/robots.txt` | 200, lists no sitemap; `/api` and `/search` disallowed | Wikidata, TVmaze |
| Apple TV | `tv.apple.com/sitemaps_tv_index_*.xml` | 200; worldwide, hundreds of files of about 40 MB each, so not read. Wikidata's Apple IDs are store pages (rent or buy), so they are left out. | Wikidata origin, TVmaze |
| MUBI | `feeds.mubi.com/sitemap.xml` | 200; a worldwide film database, not what it streams in India | none |
| Discovery+ | `discoveryplus.in/sitemap.xml` | an HTML app page, no sitemap | TVmaze |
| FanCode | `fancode.com/sitemap.xml` | 200; matches and videos, no films or series | none |
| Planet Marathi | `planetmarathi.com/wp-sitemap.xml` | 200; WordPress pages only, one "hello world" post | none |
| Amazon MX Player | `amazon.in` | robots.txt 200 with no MX sitemap; other amazon.in pages answered 503 | none |
| YouTube | `youtube.com/sitemaps/sitemap.xml` | not a film catalogue, not read | none |

"Listed" means the service's own sitemap names it. Being listed does not prove it is in the subscription (it may be rent only, or removed).

### Public databases

- **Wikidata** (CC0). `GET query.wikidata.org/sparql?format=json&query=...`. Read: streaming IDs (P1874, P8055, P14440, P11049, P9465), broadcaster and distributor (P449, P750), Indian films and series since 1990, and for `details` director, cast, genre, CBFC rating, running time, seasons, poster (P3383), trailer (P1651). Limits: 60 seconds a query, 429 when over; a 4xx is never retried. **robots.txt disallows `/sparql` for crawlers**; we use it as the documented query service, under its usage limits. An ID or broadcaster claim never counts as confirmed for India. The Netflix broadcaster query answered 500.
- **TVmaze** (CC BY-SA, credited). `GET api.tvmaze.com/shows?page=N` and `/search/shows?q=`. Series by web channel, Indian TV serials by network, pictures.
- **YouTube**. Only the trailer picture (`i.ytimg.com/vi/<id>/hqdefault.jpg`) and the `youtube-nocookie.com` embed, loaded when a title has P1651.
- **Wikimedia Commons**. Poster files linked from Wikidata, credited. Very few Indian films have one.
- Tried and not used: **Apple iTunes Search API** (`itunes.apple.com/search?...&media=movie`) returned 0 results for every film in both the IN and US stores. **JustWatch**: its API is for contracted partners, so the app does not call it. **TMDB**, **Watchmode**, **Streaming Availability**, **OMDb**: need keys.

### Plans, packs, sports, offers

| Source | Address | Notes |
| --- | --- | --- |
| Jio packs (live) | `jio.com/api/jio-mdmdata-service/mdmdata/recharge/plans?productType=mobility&billingType=1` and `2` | GET, no key, JSON `planCategories[].subCategories[].plans[]{id,amount,description,misc.subscriptions[],misc.details[]}`. Cached 4 hours; falls back to `data/bundles.json`. |
| Netflix | `help.netflix.com/en/node/24926/in` | prices, undated |
| JioHotstar | press PDF on `cdn.jiostar.com` | dated 2026-01-19 |
| SonyLIV | `help.sonyliv.com` article | main site did not answer |
| ZEE5 | `helpcenter.zee5.com` article | main site 403 |
| Prime | `aboutamazon.in` articles | `amazon.in` 503 |
| Apple | `apple.com/in/newsroom` | 2026-09-14 |
| YouTube Premium | `youtube.com/premium` | prices in page data, geo by IP |
| Hoichoi, ManoramaMAX, MUBI, STAGE | their own plan pages | see `source_url` in `data/plans.json` |
| Airtel | `airtelxstream.in` FAQ, `airtel.in` press release | recharge pages need a browser |
| ETV Win (live) | `GET https://prodetvapi.etvwin.com/api/users/plans` | 200, no key or headers. JSON `data[]`: `name`, `amount`, `durationType`, `duration`, `strikedPrice`, `infos[]` (`Screens`, `Video Quality`, `Ads`). Premium ₹99/month and ₹499/year (list ₹599); Premium Plus ₹149/month and ₹699/year (list ₹899); 3 screens, 1 TV. No GST statement. API host robots.txt answers 500; terms not reviewed. |
| Vi | `myvi.in` blogs | |
| Tata Play Binge | `tataplay.com` FAQ | `tataplaybinge.com` 403 |
| Sports rights, card offers | trade press and official releases | `source_url` and `source_type` on each entry |

GST: no source states whether prices include tax, so `gst_included` is null and nothing is added.

## Stored data

| File | From | Refresh |
| --- | --- | --- |
| `data/plans.json` | pages above, by hand | monthly; `checked_on` on each entry |
| `data/bundles.json` | pages above, by hand (Jio is also live) | monthly |
| `data/sports.json` | releases and trade press, by hand. A competition with no `platforms` has no known streamer. | each season |
| `data/offers.json` | card pages, by hand | monthly; `valid_to` is checked |
| `data/popular.json` | hand-picked titles shown before a search; a test checks each has a listing | when a test fails |
| `data/titles/<service>.json` | `node build-titles.mjs` | weekly. Row: name, year, type, languages, basis, url, image, other names, Wikidata id |

## When it breaks

| Symptom | Likely cause | Confirm | Fix |
| --- | --- | --- | --- |
| "Jio's live plan feed did not answer" | feed changed or blocked | `curl` the Jio address | update `parseJio` and `samples/jio-prepaid-plan.json` |
| A service has far fewer titles | its sitemap or URL form changed | the build log prints counts and failures | update `SITEMAPS` or `PATTERNS`. A 403 or robots rule means stop. |
| Pictures stopped for one host | the host changed | the image URL is not in `IMAGE_HOSTS` | add the host in `titles.mjs` |
| No facts or trailers | Wikidata 429 or down | server log `ott/facts` | wait; answers are cached a day |
| A price is old | hand-kept data | `checked_on` | re-read the source and edit the file |

## Open issues

1. Most films have no picture: Netflix, JioHotstar and Prime publish none we may read, so they show a designed tile. A new source goes in `posterSources`.
2. Netflix, Prime, SonyLIV and ZEE5 titles are never confirmed for India. No permitted source found.
3. A listing with no year or language joins the only title of that name; with several it stays on its own as "year not known".
4. No rent or buy prices.
5. Sun NXT, aha, Lionsgate, Discovery+, Crunchyroll, FanCode, Chaupal, Planet Marathi and Tarang Plus have no direct price; their plan pages need a browser. ETV Win now uses its own public plans API.
6. Languages of each plan and audio tracks are not compared.
7. Kabaddi, badminton and hockey have no streamer we could confirm. MotoGP, Serie A, French Open, NBA and other cricket tours are not captured.
8. Team to competition matching is a short hand-kept list in `api.mjs`.
9. Some Wikidata titles typed neither film nor series show as "Title".
10. On Vercel the index loads on the first request after a cold start (see `../vercel.json`).
