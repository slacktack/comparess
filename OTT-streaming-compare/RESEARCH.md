# OTT streaming research (India)

Checked 2026-12-23. Method: plain GET/POST with User-Agent `compare-research/0.1`, no logins, no keys. "Search" means a web search snippet only; nothing from a snippet alone is in `data/` except where noted.

## Title availability

| Source | URL | Auth | Observed | Response shape | Terms, limits | India / freshness |
|---|---|---|---|---|---|---|
| JustWatch GraphQL | `POST apis.justwatch.com/graphql` | none | 200, real data | `popularTitles.edges[].node.{content{title,externalIds},offers[]{monetizationType,presentationType,retailPriceValue,currency,package,audioLanguages,standardWebURL}}`; `packages(country:IN)` | **Official docs say API is for contracted partners with a token, plus JustWatch link attribution.** robots.txt is open. Rate limit not published | Best: rent/buy INR prices, SD/HD/4K, audio and subtitle languages (empty for some providers). Live |
| TMDB `/watch/providers` | api.themoviedb.org/3 | free key | 401 without key | per country `flatrate/rent/buy[]` + link; no prices | Free non-commercial with TMDB and JustWatch credit; commercial needs licence (sales@themoviedb.org) | JustWatch-sourced. Daily-ish (not verified) |
| Watchmode | api.watchmode.com/v1 | key | 401 | not seen | Free 2,500 credits/month, non-commercial, attribution, 3 countries; $349/mo for 40k. Cache 30 days on free | India listed; depth not tested |
| Streaming Availability | movieofthenight.com | RapidAPI key | 401 | not seen | Free 1,000 req/month; $59 20k; $99 100k; attribution if public | India coverage not stated on pricing page |
| OMDb | omdbapi.com | key | 401 | metadata only | no availability | n/a |
| Wikidata SPARQL | query.wikidata.org | none | 200 | IDs (P345 IMDb, P1874 Netflix) | CC0 | Sparse; ID cross-walk only, not availability |
| TVmaze | api.tvmaze.com | none | 200 | show metadata | CC BY-SA | No India availability |
| Cinemeta | v3-cinemeta.strem.io | none | 200 | metadata | unofficial for third parties; terms not checked | No availability |

**Decision (2026-12-23): the app does not call JustWatch.** Its docs limit the API to contracted partners. The saved JustWatch samples were deleted and the row above is a record of what was observed only. Title search uses TMDB when `TMDB_API_KEY` is set (response shape taken from TMDB's public docs, **not tested with a live key**); otherwise the app links to JustWatch India's search page and the user ticks the services.

## Plan and bundle sources

| Source | URL | Method | Observed | Terms / robots | Freshness |
|---|---|---|---|---|---|
| Netflix | help.netflix.com/en/node/24926/in | GET | 200, prices | help robots allows this path; www.netflix.com robots disallows `*` (we fetched its home once; do not automate) | undated |
| JioHotstar | cdn.jiostar.com press PDF | WebFetch + extract | 200 | press release | 2026-01-19 |
| SonyLIV | help.sonyliv.com article | WebFetch | 200 | not checked | undated; main site timed out |
| ZEE5 | helpcenter.zee5.com article | WebFetch | 200 | main site **403 (blocked)** | undated; conflicts with third parties |
| Prime | aboutamazon.in articles | WebFetch/GET | 200 | amazon.in **503 (blocked)** | updated Sep 2026 |
| Apple | apple.com/in/newsroom (2026/09) | WebFetch | 200 | - | 2026-09-14 |
| YouTube | youtube.com/premium | GET, `ytInitialData` | 200, prices (geo by IP) | robots does not disallow /premium | live |
| Hoichoi, ManoramaMAX, MUBI, STAGE | own pages (see data) | GET | 200 | not checked | live page |
| Jio plans | `jio.com/api/jio-mdmdata-service/mdmdata/recharge/plans?productType=mobility&billingType=1|2` | GET, no auth | 200, JSON | path not disallowed in robots; terms page not read | **live**. `planCategories[].subCategories[].plans[]{id,amount,planName,description,misc.subscriptions[],misc.details[]}` |
| Airtel | airtelxstream.in FAQ, airtel.in press release | GET | 200 | robots does not disallow these; recharge pages are JS only | FAQ undated; release May 2025 |
| Vi | myvi.in blogs | GET/WebFetch | 200 | robots allows | May 2026, May 2025, Oct 2024 |
| OTTplay | ottplay.com/premium, /subscription | GET | 200, no pack prices | robots allows | - |
| Tata Play Binge | tataplay.com FAQ | GET | 200, three prices, no contents | tataplaybinge.com **403 (blocked)** | undated |
| BSNL | bsnl.co.in, chennai circle PDF | search | prices unreadable | - | Aug 2025 |

## Live, curated, impossible

**Live-able now:** Jio mobile packs (JSON feed), title availability through TMDB once a key is set (no prices), YouTube Premium prices (page JSON, fragile).

**Curated (re-check monthly):** all other direct plans, Vi, Airtel, Tata Play, card offers, sports rights. No public feed exists.

**Impossible or not without a browser/login:**
- Personalised prices (existing-subscriber renewals, targeted recharges, wallet and coupon offers): need the user's account.
- Circle-specific recharge availability: needs a mobile number.
- GST: none of the sources read states tax inclusion. Netflix says taxes "may be charged". `gst_included` is null everywhere. Do not add 18% on top.
- Per-title resolution or ad status per plan: not published per title.
- amazon.in, zee5.com, tataplaybinge.com refused automated fetch.

**Needs a real browser:** sunnxt.com plans, aha.video plans, etvwin.com, lionsgateplay.com/plans, crunchyroll.com/premium, fancode.com passes, discoveryplus.in, ottplay.com/subscription, chaupal.tv, airtel.in prepaid/postpaid/broadband, tataplay.com Binge combos, amazon.in/amazonprime (ad-free add-on price), tv/JioFiber plans on jio.com.

**Keys worth getting (none obtained):** TMDB (free non-commercial, themoviedb.org/settings/api); Watchmode (free tier, api.watchmode.com); Streaming Availability (free tier, movieofthenight.com/about/api); JustWatch partner token (contract).

**Merged or closed:** Disney+ Hotstar and JioCinema are now JioHotstar. ALTT, Ullu and others blocked July 2025. Apple no longer sells standalone Apple TV in India (bundled with iCloud+) and Apple One is closed to new users. Amazon MX Player is Amazon's free ad tier. Discovery+ India status not confirmed.

## Recommended data flow

1. Title search: TMDB `search/multi` then `watch/providers` for IN; `provider_name` is mapped to our service in one table in `api.mjs`.
2. Sports: `sports.json` competition -> platforms.
3. Candidates: `plans.json` (direct) + live Jio feed + `bundles.json`. Filter each by screens, resolution, ads. Unknown attribute = shown as "not stated", never assumed to pass silently.
4. Solver: enumerate combinations of at most one bundle per telecom provider plus direct plans covering the wanted services (about 15 services, brute force is enough).
5. Cost: `price / months` for plans; `price * 30 / validity_days` for recharges (basis `estimated`, formula shown), round to paisa only for display. Bundle price includes data and calls: show it, and let the user say "I already recharge at Rs X" so only the increment counts.
6. Offers applied last, only when the user picks the card; show cap and conditions.
7. Flag any entry whose note says stale/fallback, and anything with `checked_on` older than 30 days.

## Known weak spots
- A bundle tier matters: "JioHotstar" in Jio packs is the Mobile tier, "Prime" is often Lite or Mobile Edition. Match on tier, read `detail_text`.
- Vi and Airtel entries come from blogs, FAQ and a 2025 release, not a live tariff feed.
- Sports entries are mostly trade press; see each `source_type`.

## Title index (2026-12-23)

Rebuild with `node build-titles.mjs` (about 6 minutes). Output is `data/titles/<service>.json`.

| Source | Used | Notes |
| --- | --- | --- |
| JioHotstar `/in/new-sitemap-{MOVIE,SHOWS}-1.xml` | yes | India-specific. Name and type from the URL. No year, language or image. |
| Sun NXT, ManoramaMAX, Chaupal sitemaps | yes | Name, type, thumbnail. Year and language only where Sun NXT's URL has them. |
| aha, ETV Win, Lionsgate Play, Tarang Plus sitemaps | yes | Name and type from the URL. Year only from Lionsgate IDs. |
| Wikidata (CC0) | yes | IDs for Netflix, Prime Video, JioHotstar, SonyLIV, and broadcaster or distributor claims. Never confirmed for India. Apple TV store IDs are left out (rent or buy, not the subscription). The Netflix broadcaster query answered 500. |
| TVmaze (CC BY-SA) | yes | Series web channel. Never confirmed for India. |
| Netflix, STAGE | no | robots.txt disallows. |
| ZEE5, SonyLIV, Hoichoi, Crunchyroll sitemaps | no | 403. |
| Prime Video | no | robots.txt lists no sitemap. |
| Apple TV, MUBI sitemaps | no | Worldwide catalogues, very large. |
| Discovery+, FanCode, Planet Marathi, YouTube, MX Player | no | No usable film or series sitemap. |
| iTunes Search API, country=IN | no | Film searches returned 0 results (also 0 for a US film search), so no rent or buy prices. |

Fetched against robots.txt by mistake during research: Netflix's home page once, and STAGE's sitemap index and one child sitemap. None of that is in the index.

Terms of use for the sitemaps were not checked beyond robots.txt.
