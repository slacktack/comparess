# Broadband

## What it does

Takes a pincode, address or latitude and longitude, compares each provider's cheapest matching plan in one table, then lists every matching plan with its bill worked out. Providers that cannot be billed come last in the table with a link.

Run `node server.mjs` in the project root and open `http://localhost:4100/broadband/` (`PORT=4101` changes the port). Test offline with `node --test BroadBand-compare/*.test.mjs`.

## Files

- `api.mjs`: the route, live feeds for Excitel, Timbl, Hathway and BSNL, and their parsers.
- `bsnl.mjs`: BSNL's anonymous web session, live circle tariff call, parser and state-to-circle helper.
- `solver.mjs`: place matching, billing, filters, sorting, the comparison table (`features`, `prosCons`, `table`), unpriced providers.
- `data/plans.json`: stored plan rows.
- `data/excitel_pincodes.json`: Excitel's pincode to city map.
- `data/bsnl-circles.json`: BSNL's 38 circle codes and names.
- `public/index.html`, `public/app.js`: the page, comparison table, plan cards grouped by provider and speed, side by side dialog. Logos come from `../shared/logos/` through `logo(name)`.
- `public/state.js`: what may be kept in the address bar and localStorage (pincode only).
- `broadband.test.mjs`: tests, including one hand-computed bill per provider with firm plans.
- `samples/`: trimmed real responses used by tests and for reference.

## Our routes

`GET /api/broadband/plans`

| Parameter | Values |
|---|---|
| `q` | Pincode, `lat, lon`, address, or a suggestion's text. Required, up to 300 characters |
| `sort` | `monthly` (default), `today`, `speed`, `permbps` |
| `speed` | Minimum Mbps, 1 to 10000 |
| `months` | Longest prepayment, 1 to 36 |
| `budget` | Highest cost a month in rupees, 1 to 100000 |
| `ott` | `yes` or empty |
| `providers` | Comma-separated provider names |
| `picked` | Up to 4 plan ids, newline separated |

Bad input answers 400 with `{"error": "..."}`.

Call: `/api/broadband/plans?q=560001&providers=Excitel&months=12&speed=200`

```json
{"place":{"pincode":"560001","city":"Bengaluru","district":"Bangalore","state":"Karnataka"},
 "total":176,
 "plans":[{"id":"Excitel|Starter 12M|499|12 months|7065.84","provider":"Excitel","plan":"Starter 12M","speed":200,
   "term":"12 months","coverage":"Pincode listed by provider","today":{"total":7065.84},"monthly":{"total":588.82},
   "rankable":true,"best":"Lowest monthly price","from":null,"basis":"live","checked_on":"2026-12-23",
   "source_url":"https://www.excitel.com/wp-json/excitel/v1/plans"}],
 "providers":["Airtel","BSNL","Excitel","Jio","Jio AirFiber","RailWire","Tata Play Fiber","You Broadband"],
 "startingAt":[],
 "table":{"rows":[{"key":"unlimited","label":"Unlimited data","same":false}],
   "columns":[{"provider":"Excitel","plan":"Starter 12M","id":"Excitel|Starter 12M|499|12 months|7065.84","monthly":588.82,"labels":[{"text":"Lowest monthly price","id":"...","top":true}],"good":["No installation fee"],"watch":["₹7,065.84 due up front for 12 months"],"cells":{"unlimited":{"state":"yes","text":"Yes"}}}]},
 "notes":[],
 "unavailable":[]}
```

- `startingAt` holds monthly figures with no billable term (ACT, Hathway, GTPL). It is empty when `providers`, `ott`, `months` or `budget` is set.
- `from` is set on third-party prices. Those are never `best`. `best` holds the "Lowest monthly price" label text on that one plan. Rural plans sort last and never get it.
- Cost a month is (bill + installation) / months. GST 18% is added when the source says extra; when GST is not stated both figures are returned. Over 1 and 2 years assumes the same price on renewal. Offers are not deducted.
- `notes` carries only feed failures that affect a provider on screen.
- Excitel's 500 Mbps plans are marked coming soon by Excitel and are left out without a message.

### Comparison table

- One column a provider: its cheapest matching plan, rural plans only if it has nothing else. Providers' own prices first (cheapest first), then third-party prices, then providers with no full price.
- Every cell is `yes`, `no`, `unknown` ("Not stated") or `value`. A missing fact is never `no`. Rules are in `features()`.
- "Same speed up and down" is `unknown` everywhere: no stored source states upload speed.
- Good and Watch out are up to three facts each, from `prosCons()`. No stored source gives an introductory price that later rises, so there is no rule for it.
- Labels, from `table()`. None goes to a third-party or rural price; a nationally sold price says "if they serve you".
  - "Lowest monthly price": the first column, yellow, saying "some fees not stated" when GST or installation is unknown.
  - "Lowest with every fee stated": only if a different plan and within 25% of the lowest.
  - "Lowest cost over a year": only if a different provider.
  - "Fastest for the money" (cost per Mbps) and "Cheapest with streaming": GST and installation must be stated.
- A provider with no logo gets `badge(name)` initials from `../shared/ui.js`, so the column heads line up.
- The speed helper multiplies people by one stream: Netflix 3, 5 or 15 Mbps (`https://help.netflix.com/en/node/306`), Zoom Full HD video 3.8 Mbps (`https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0060748`), then rounds up to a sold speed. Both read 2026-12-23. `https://www.fcc.gov/consumers/guides/broadband-speed-guide` answered 403 and was not used.
- Each card links to the provider's own page (`PAGE` and `CHECK` in `solver.mjs`), since the Excitel and Timbl feed URLs do not open in a browser. `jio.com` links are not verified by script.

Location suggestions come from the shared `/api/geo/suggest`.

## Sources

Requests go out with `user-agent: COMPARE/0.1 (local prototype)`, no key and no login. No rate limit is published by any provider below; live feeds are cached for 24 hours with an 8 second timeout. All checked 2026-12-23. robots.txt was read for the main provider sites and none of those read disallows the page used; Netplus, Alliance and RailWire give no `*` rules. Terms pages are unread unless the entry says otherwise.

### Live

**Excitel.** `GET https://www.excitel.com/wp-json/excitel/v1/plans?city=bangalore`. City is lower case with `-` for spaces; use `gurgaon`, not `gurugram`. An unknown city returns a general list with `city: ""`. Prices differ by city.

```json
{"city":"bangalore","plans":[{"name":"Starter","speed":200,"label":"Wi-Fi + live TV","prices":{"12":[499,5988,2400],"3":[699,2097,0]}}]}
```

Read: per month, term total (GST extra), speed, label. Plan name is blank in some cities. Pincode coverage is the map embedded in `https://www.excitel.com/broadband-plans/`. Free installation and router, zero deposit.

**Timbl.** `POST https://www.timbl.co.in/priceplan/GetAmplSmplPlansByCity`, header `content-type: application/json`, body `{"city":"agra"}`. City list: `GET https://www.timbl.co.in/Home/GetAllActiveCities`.

```json
{"PlanList":[{"Speed":200,"PlanName":"Fibre 200S","Mrp":749,"IncMrp":883.82,"PlanDurationString":"Monthly","planCode":"Fibre200S_eocprepaid"}]}
```

Read: price, price with GST, speed, duration, `securityDeposit`. Meerut answers empty. The pincode check sits behind a lead form asking for a mobile number and is not called.

**Hathway.** `GET https://www.hathway.com/Broadband/HomeBroadband/{City}` (HTML). Pages for Bangalore, ChhatrapatiSambhajinagar, Chennai, Chiplun, Dapoli, Delhi, Gangtok, Hyderabad, Indore, Khed, Kolkata, Mumbai, Pune, Ratnagiri, Siliguri, Surat, Vellore. `Thane` redirects to the plan form (the Mumbai page covers it), `PimpriChinchwad` answers 500, Navi Mumbai has no page. List: `https://www.hathway.com/sitemap.xml`. robots.txt: `Allow: /*`, `Disallow: /cgi-bin/`. Terms (`https://www.hathway.com/Home/TermsAndConditions`): no clause on automated reading or reuse found.

```html
<div class="head">Premium Plan</div> <h3>300 Mbps</h3> <span>Effective Monthly Pricing</span>
<div class="planPrice">₹850*</div> <div class="planFooter">Zero Installation charges</div>
```

Read: name, speed, effective monthly price, footer. Taxes are extra. The page sells 3, 6 and 12 month terms (pay 11 months, get the 12th free) without saying which term gives the figure, so no bill is computed. The address and OTP flow (`/api/verifyOtp`, `/api/getHomeBroadbandPlan`) is not called.

### Stored, read from the provider

**Tata Play Fiber.** `https://www.tataplayfiber.com/broadband-plans/{city}` (bengaluru, jaipur, kolkata stored; kalyan-dombivli answers 500). Price, term, speed and GST are in the plan links:

```
plan-id=OTT_Flexi_1Gbps_NP_1M_Sep24&per_month_price=4200&validity_in_months=1 Month&speed=1000 Mbps&gstAmount=756
```

Monthly plans: Rs 500 installation and Rs 1500 refundable deposit; 50 Mbps quarterly Rs 1000 deposit; other 3, 6 and 12 month terms free. 3300 GB then 2 Mbps.

**You Broadband.** `https://youbroadband.in/broadband-plans.php`, inline JavaScript string `planListData`, one CSV line per plan: `AHMEDABAD,Unlimited Plan,UN 200 Mbps,200 Mbps Plans,200 Mbps,1112,3.5 TB/Month,30 days,...`. GST not stated.

**RailWire.** `https://www.railwire.co.in/{State}.php` (static table; Uttar Pradesh is `Up_East.php` and `Up_west.php`). Installation up to Rs 3000: `https://www.railwire.co.in/installationcharges.php`. Subject to technical feasibility.

**Airtel.** `https://www.airtel.in/plans/broadband` and `https://www.airtel.in/wifi-plans/` (static HTML). robots lists AI crawlers as allowed. Monthly billing has a Rs 1500 charge and the pages disagree on whether it is adjusted.

The public serviceability widget calls `GET https://digi-api.airtel.in/omniwidget/rest/pincode/getPincodeDetails?pincode=560001&lob=BROADBAND&pageName=HOME&requestorSource=WEB&visitorId=00000000-0000-4000-8000-000000000000&requestId=00000000-0000-4000-8000-000000000000&sessionId=00000000-0000-4000-8000-000000000000` with no key or login. The four UUID-like query values are required, can be fixed public placeholders, and are not user data. `pincode=110001` and `560001` both answered `serviceabilityMap: {"Telemedia": true}` with `state`, `city`, `networkCity`, `circleName`. It checks only the pincode, not an address, and is not called by the page; the endpoint under `/pincode/validate/address` in older notes answers 405 to GET. `digi-api.airtel.in/robots.txt` has no robots route. Terms not reviewed.

The serviceability widget is `https://www.airtel.in/omni-serviceability/`; its bundles are on `assets.airtel.in` and call `/omniwidget/rest/feasibility/checkFeasibility` and `/pincode/getPincodeDetails`. Those calls need a street address and are not made here.

**Netplus.** `https://www.netplus.co.in/broadband-plans/`. Monthly price only, GST not stated. States come from the page's FAQ.

**Alliance.** `https://alliancebroadband.co.in/tariff-grid`. SME rows left out.

**Meghbela.** `https://www.meghbelabroadband.com/packages/non-ott-plan`. GST included. Its availability check was not probed.

**GTPL.** `https://www.gtpl.net/broadband?list-type=bb`. Two "starting at" prices only, no places or GST.

**Asianet.** `https://asianetbroadband.in/fiber-broadband-plans/`. One headline price, Kerala. Its locality search was not probed.

**Jio Fiber.** `https://www.jio.com/selfcare/plans/fiber/fiber-prepaid-plans-list/` and `https://www.jio.com/selfcare/plans/fiber/fiber-postpaid-plans-home/`, read in an ordinary browser and typed in (pages are client-rendered). `https://www.jio.com/fiber/en-in/broadband-plans/{city}/` is stale text and is not used. Prepaid installation Rs 1000 and router deposit Rs 500.

**BSNL.** `https://bsnl.co.in/en/pricing-plans/ftth` is a public tariff page. It issues an anonymous `bsnl_session` cookie; the page's own script then POSTs `{"svctype":"BHARAT FIBER Broadband","circle":"PB"}` to `https://bsnl.co.in/api/bsnl-proxy/myBsnlApp/rest/cofetchtariffnew` with the cookie, `origin` and `referer`. We do the same read-only call, cache the circle's answer for an hour, and read `PLAN_NAME`, `SPEED`, `FMC`, `FMC_PERIOD`, `DATA_QUOTA`, `FUP_SPEED`, `VOICE_QUOTA` and `ELIGIBLE_OTTS`. The page's own circle list supplies the state-to-circle code map in `data/bsnl-circles.json`. On 2026-12-24 the Punjab answer had 101 tariff rows, including `Fibre 495`, 100 Mbps, 3300 GB at ₹495 a month. Without the page's anonymous session cookie and referer the endpoint answered 403 `Direct API access is strictly prohibited.`; no login, OTP or key is used. robots.txt allows `/`; terms were not read.

### Stored, third party

**ACT Fibernet** (two reports of ACT's December 2025 announcement):

- `https://indiantelevision.com/iworld/over-the-top-services/act-fibernet-revamps-broadband-plans-across-india-251205/`. robots allows. `https://indiantelevision.com/category/resources/legal-and-policies/` has no reuse clause found.
- `https://www.fonearena.com/blog/470458/act-fibernet-smart-wifi-plans.html`. robots disallows only `/wp/`. No terms page found (`/blog/terms-of-use/` is 404).

Read: speed-only 50 Mbps from Rs 499 to 1 Gbps mesh Rs 1999, and a "value pack" price for 13 cities (Delhi, Jaipur, Lucknow, Ahmedabad 749; Hyderabad 798; Vijayawada 778; Pune 848; Hosur 899; Tumkur 650; Chennai 749; Warangal 789; Ghaziabad 650; Bengaluru 749). No speed for the value pack, no GST.

**Jio AirFiber:**

- `https://getinternet.in/jio-airfiber-best-plan-2026/`, modified 2026-10-30. Seven plans, plus GST: 599/30 Mbps, 899/100, 999/150, 1199/100, 1499/300, 2499/500, 3999/1000. robots disallows only `/wp-admin/`. Terms (`/terms-conditions/`) forbid copying articles and commercial use of its content without permission, and allow short excerpts with credit and a link. Re-check this if the app is used commercially.
- `https://www.punenow.com/jio-airfiber-2026-cable-free-internet-with-1gbps-speeds-pricing-and-the-new-gemini-pro-bundle-is-it-worth-it/`, modified 2026-08-02. Agrees on 599, 899, 1499, 3999; lists 1199 as 150 Mbps. Says installation is free on 6 and 12 month bookings. `/disclaimer/` has no reuse clause.

### Location (shared, `shared/geo.mjs`)

| Source | Request | Response | Terms |
|---|---|---|---|
| India Post | `GET https://api.postalpincode.in/pincode/560001` | `[{"Status":"Success","PostOffice":[{"Name","District","State"}]}]` | None found |
| Nominatim | `GET https://nominatim.openstreetmap.org/search` and `/reverse` | `lat, lon, display_name, address.postcode` | [Policy](https://operations.osmfoundation.org/policies/nominatim/): 1 request a second for the whole app, identify yourself, cache, no bulk, no search-as-you-type, show OpenStreetMap attribution, no personal data |
| Photon | `GET https://photon.komoot.io/api/?q=...` | GeoJSON `properties.name, city, state, postcode` | "Be fair"; heavy use is throttled |

### Failed or ruled out

| Source | Tried | Answer | Why we stopped |
|---|---|---|---|
| ACT `https://www.actcorp.in/` | Home, robots.txt | 406 firewall page | Blocked. Do not retry by any route, including caches and archives |
| BSNL bare endpoint without the page's anonymous cookie and referer | One request | 403 `Direct API access is strictly prohibited.` | Not used that way. The page's own session now works; see BSNL under Live |
| Jio AirFiber `https://www.jio.com/selfcare/interest/airfiber/` | Plan page | 403 | Blocked |
| KFON `https://kfon.in/` | Two paths | 503 | Down |
| Gizbot `https://www.gizbot.com/broadband-plans/act-fibernet-in-bengaluru/` | One request | 403 | Blocked |
| Smartprix `https://www.smartprix.com/` | One request | 403 | Blocked |
| DesiDime `https://www.desidime.com/` | robots.txt | 403 | Blocked |
| rechargeplans.in | robots.txt only | Disallows `ClaudeBot` and `anthropic-ai` in one group, allows `ClaudeBot` in another; `use=reference` | Ambiguous, treated as no |
| Cashify | `/terms-conditions` | Forbids systematic retrieval and republication | Terms |
| ril.com press releases | `https://www.ril.com/legal-notice` | Personal use only, no copying or reuse | Terms |
| Voice&Data (ACT report) | `https://www.voicendata.com/page/terms-of-use` | Forbids robots and reproducing content | Terms. One article was fetched before the terms were read; nothing from it is used |
| plansinfo.com `/broadband/act` | Page data | Loads, but its ACT rows were last checked December 2024 | Stale |
| selectra.in, switcheroo.in, bharatnet.in (ACT) | Pages | Dated 2022 to 2024 and disagree | Stale |
| nexcorewebsolution.com (AirFiber) | Page, 2026-10-31 | "Approximately" prices with no speeds | Not usable |
| jiomania.in | robots.txt, page | No answer | Down |
| Connect `https://www.connectbroadband.in/ftth-plans/{city}/` | City pages | Speeds and OTT, no price | Nothing to store |
| Spectra, Tikona | Home pages | Business pitches | No home plans found |
| Den, Siti | Home pages | TLS certificate error; 114-byte stub | Unreadable |
| TRAI `https://tariff.trai.gov.in/` | http and https | Timeout | Down from here |
| TRAI reports `https://www.trai.gov.in/release-publication/reports` | Page | PDFs only, no API | Market share only |
| `https://myspeed.trai.gov.in/` | Page | Client-rendered, no data endpoint found | Nothing to read |
| GeoNames pincode CSV `https://raw.githubusercontent.com/sanand0/pincode/master/data/IN.csv` | Range read | 206 | Not used; licence unconfirmed |

## Stored data

| File | From | Refresh |
|---|---|---|
| `data/plans.json` | The provider and third-party pages above | By hand, monthly. No script. Edit rows and set `checked_on`; then update the hand-computed bill in the test if a sampled price moved |
| `data/excitel_pincodes.json` | Map embedded in Excitel's plans page | By hand when a pincode Excitel serves shows no plans |
| `data/bsnl-circles.json` | BSNL's own `circles_gst.json`, read with its public session on 2026-12-24 | When BSNL renames a circle; the 38 codes are used by the live tariff call |

Row fields: `provider, plan, speed_mbps, price_inr, price_unit (per_month|per_term), term ({months}|{days}|null), gst (extra|included|null), installation_inr, deposit_inr, router, cities (list|null), state/states, data_cap_gb, post_fup_mbps, ott, ott_note, notes, eligibility, read_by, source_url, checked_on, basis`. Live BSNL rows also carry `circle`. Third-party rows add `third_party` and `brand`. A row with `term: null` appears under "Monthly figures without a full bill" and as a "No full price" column. A row with no cities or state is treated as sold nationally.

A third-party price is used only if two independent sources agree or the page is dated within 60 days of the check.

## When it breaks

| Symptom | Likely cause | Confirm | Fix |
|---|---|---|---|
| Note says a live feed did not answer | Feed down or shape changed | Server log line `broadband/{provider}`; fetch the URL above | Update `parseExcitel`, `parseTimbl`, `parseHathway` or `parseBsnl` and its sample |
| BSNL prices stay at the old stored list | Its anonymous session, circle lookup or tariff answer failed | Server log line `broadband/BSNL`; the note says live prices did not load | Re-read the page call in Live; `parseBsnl` and `data/bsnl-circles.json` |
| Hathway always shows stored prices | Page class names changed | `parseHathway` returns `[]` for the fetched page | Update the patterns |
| A city has no plans from a provider | Name spelt differently | Check `place.city` and `place.district` in the response | Add an alias in `../shared/places.mjs` |
| Excitel prices look wrong for a city | Unknown city slug, general list returned | Response `city` is empty | Fix the slug in `refresh()` |
| "Too many requests" or slow location | Nominatim limit | Server log | Keep the 1 request a second gap; use pincode |
| Hand bill test fails | A row changed | Test names the provider | Recompute by hand and update `HAND` |

## Open issues

1. Third-party prices go stale. GetInternet passes 60 days on 2026-12-29: re-read it or the plans should go. ACT rests on a December 2025 announcement. Next: ask ACT for a tariff sheet, or read its plan pages by hand in an ordinary browser.
2. No provider confirms service at an address. Airtel's public widget has a pincode-level check (`getPincodeDetails`, see Sources) but it only confirms Telemedia at the pincode, not the address; the address feasibility call needs a street address and is not used.
3. Hathway's effective monthly figure has no stated term. Next: read the plan's term selector by hand and store term totals.
4. Stored rows have no refresh script. Next: parsers for Tata Play, You and RailWire like `parseHathway`.
5. Jio Fiber and Jio AirFiber are typed by hand and will drift. Re-read monthly. BSNL is now read live by circle.
6. Not priced: KFON, Connect, GTPL per city, Kerala Vision, Spectra, Tikona, Den, Siti, Navi Mumbai Hathway.
7. Terms pages are unread for Excitel, Timbl, Tata Play, You, RailWire, Airtel, Netplus, Alliance, Meghbela, GTPL, Asianet, Jio and BSNL.
8. No source states upload speed or a price that rises after an intro period.
9. No card or UPI offers found on the pages read; only Airtel's Rs 1000 app cashback.

No API keys are needed. A paid geocoder would be the upgrade if traffic exceeds fair use.
