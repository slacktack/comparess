# Insurance

## What it does

A picker of 38 kinds of cover ("For me" and "For my business", with a search by everyday words). Where a regulator or insurer publishes a rate, it works out the price; otherwise it shows terms read from official documents, or says "priced by quote only". It is information only: no ranking, no "best", no lead capture, no buying.

Run from the project root with `node server.mjs` and open `/insurance/`. Test with `node --test "Insurance COmpare/insurance.test.mjs"` (offline, 29 tests).

## Why information only

IRDAI (Insurance Web Aggregators) Regulations, 2017 (copy read at asianlaws.org, a secondary source, amended since) say nobody may act as a web aggregator without registration, with penal action possible. Registered aggregators may not show ratings, rankings, endorsements or bestsellers. So this page takes no contact details, earns nothing, has no buy buttons and sorts only by a field the user picks. This is not legal advice; get a lawyer's view before making it public.

## Files

- `api.mjs`: routes for motor, health, term, travel and accident.
- `price.mjs`: routes `catalog` and `price` (all other calculators).
- `quality.mjs`: joins insurer records from the IRDAI Handbook to priced options.
- `insurance.test.mjs`: tests; expected values come from `samples/`.
- `public/index.html`, `public/app.js`: the page.
- `public/pick.js`: search matcher, level names, input wording.
- `public/sort.js`, `public/compare.js`: sorting and side-by-side comparison of insurers.
- `tools/handbook.py`, `tools/xlsx.py`: rebuild `data/insurers.json` from the Handbook.
- `data/`: see Stored data.
- `samples/`: text extracted from the source documents.

## Our routes

All are `GET /api/insurance/<name>` on port 4100 by default. Bad input returns `{"error": "..."}` with a plain message.

| Route | Parameters and allowed values |
|---|---|
| `motor` | `type` car, two_wheeler; `fuel` petrol, diesel, cng, hybrid, electric (no diesel or hybrid two-wheeler); `size` cc 20-10000, or kW 0.1-1000 if electric; `vehicle` existing, new; optional `price` 10000-100000000, `age_months` 0-600, `claim_free` 0-50; `has_pa` yes, no |
| `health` | `ages` 1-6 comma-separated, 0-120; `cover` one of the chart amounts 100000-1500000; `zone` auto, 1, 2; `q` pincode, address or "lat,lon" when zone is auto; `renewing=yes` |
| `term` | `age` 0-120; `sex` male, female; `term` 1-80 years; `cover` rupees |
| `travel` | `age`; `days` 1-366; `region` other, usa; `cover` USD 25000-500000 |
| `accident` | `age`; `cover` rupees; `risk` 1, 2, 3 |
| `catalog` | none. Returns `entries` (id, label, category, audience, level, words, facts, links, form `fields`) and `claims` |
| `price` | `kind` plus that kind's fields, listed in `catalog` and in `data/rates.json`. Kinds: commercial_vehicle, critical_illness, disease_specific_health, senior_citizen_health, personal_cyber, endowment_money_back, whole_life, child_education_plan, annuity_pension, livestock_cattle, crop_agriculture |

Examples (trimmed):

```
GET /api/insurance/motor?type=car&size=1200&vehicle=existing
{"policies":[{"years":1,"bill":{"lines":[{"label":"Third-party premium set by the government","amount":3416},{"label":"GST, 18%","amount":614.88}],"total":4030.88},"band":"above 1000 and up to 1500 cc",...}]}

GET /api/insurance/health?ages=34,32&cover=500000&zone=2
{"zone":"2","how":"You chose this zone.","options":[{"insurer":"The New India Assurance Co. Ltd.","plan":"New India Mediclaim Policy",...}]}

GET /api/insurance/term?age=30&sex=male&term=20&cover=1000000
{"options":[{"insurer":"Pramerica Life","basis":"estimated","bill":{"lines":[{"label":"Yearly premium","amount":6548.5,"note":"6.5485 per 1,000 of cover x Rs 10,00,000 / 1,000"}],...

GET /api/insurance/travel?age=30&days=10&cover=50000&region=other
{"options":[{"bill":{"lines":[{"label":"Chart premium, 8-14 days, age group 6m-50","amount":650},{"label":"GST","amount":0}],"total":650},...

GET /api/insurance/accident?age=30&cover=1000000&risk=1
{"options":[{"insurer":"Universal Sompo General Insurance Co. Ltd.","bill":{"total":820},...},{"insurer":"Bajaj Allianz General Insurance Co. Ltd.","bill":{"total":450},...},{"insurer":"PMSBY","bill":{"total":20},...}]}

GET /api/insurance/price?kind=commercial_vehicle&vehicle=taxi&cc=cc1000&passengers=4
{"results":[{"name":"Third-party premium","bill":{"lines":[{"label":"Basic third-party premium set by the government","amount":6040},{"label":"4 passengers at Rs 1,162 each","amount":4648},{"label":"GST, 18%","amount":1923.84}],"total":12611.84}}],...}
```

The only outbound call is the location lookup in `health` with `zone=auto` (`shared/geo.mjs`, documented in `shared/`). Every price comes from the files in `data/`.

## Kinds and levels

Level "price": a price is worked out. "facts": official terms, no price. "quote": priced by quote only.

| Kind | Level | Source |
|---|---|---|
| Car and two-wheeler | price | G.S.R. 394(E) third-party; own damage not published |
| Health | price | New India Mediclaim chart |
| Term life | price | Pramerica Saral Jeevan Bima rates, PMJJBY |
| Overseas travel | price | New India Overseas Travel Ease |
| Personal accident | price | Universal Sompo and Bajaj Saral Suraksha, PMSBY |
| Endowment & Money-Back Plans | price | [LIC New Jeevan Anand sales brochure, section 6, page 9, UIN 512N279V03](https://licindia.in/documents/20121/1319704/LICs-New+Jeevan+Anand+sales+brochure+Eng_11072025.pdf/c557d941-c747-e31d-71e8-54ee25313fb1?t=1752225367341) |
| Unit Linked Insurance Plans (ULIP) | facts | [LIC Nivesh Plus brochure, section 7B, page 14](https://licindia.in/documents/20121/103490/LIC_Nivesh+Plus+_Sales+Brochure+Eng..pdf/648a7ca6-8776-5cd4-a017-b2346dc8120a?t=1760361290296) |
| Whole Life Insurance | price | [LIC Jeevan Umang sales brochure, section 6, page 5, UIN 512N312V03](https://licindia.in/documents/20121/1248984/LIC_Jeevan+Umang_Sales+Brochure_4+inch+x+9+inch_Eng+(4).pdf/49408411-b3fa-8a15-19be-e17069f4558c?t=1728398820534) |
| Annuity & Pension Plans | price | [LIC Jeevan Akshay-VII sales brochure, section 8, page 9, UIN 512N337V07](https://licindia.in/documents/20121/1319704/LIC_Jeevan+Akshay+VII_Sales+Brochure_4+inch+x+9+inch_Eng+_20082025.pdf); [LIC New Jeevan Shanti sales brochure, section 8, page 7, UIN 512N338V08](https://licindia.in/documents/20121/102400/Lic+NEW+Jeevan+Shanti++2025+_Eng_Singal+page+21.08.2025.pdf/fc28fe4a-0416-e098-38fd-f17603b84ab9?t=1755870219109) |
| Child Education & Milestone Plans | price | [LIC Jeevan Tarun sales brochure, section 6, page 10, UIN 512N299V03](https://licindia.in/documents/20121/1319704/LIC's+Jeevan+Tarun+Eng+Brochure_201025.pdf/a822f990-6428-2dbc-6dbf-8a08fd8a0f5e?t=1760943373447) |
| Critical Illness Insurance | price | [New India Criti Protect premium chart, rate per 1,000, UIN NIAHLIP24029V022324](https://www.newindia.co.in/assets/docs/know-more/health/new-india-criti-protect-policy/premium%20chart%20New_India_Criti_Protect_Policy_NC.pdf) |
| Hospital Daily Cash | quote | Links only: [New India: all products](https://www.newindia.co.in/home/all-products), [LIC: plans and brochures](https://licindia.in/) |
| Disease-Specific Health (Cardiac, Diabetes, Cancer, Vector) | price | [New India Cancer Guard premium chart, UIN NIAHLIP25037V022425](https://www.newindia.co.in/assets/docs/know-more/health/cancer-guard-policy/Premium%20Chart%20New%20India%20Cancer%20Guard.pdf) |
| Maternity & Newborn Cover | quote | Links only: [New India: maternity rider](https://www.newindia.co.in/health-insurance/maternity-rider), [New India: all products](https://www.newindia.co.in/home/all-products) |
| Senior Citizen Health Insurance | price | [New India Sixty Plus Mediclaim premium table, UIN NIAHLIP25049V032425](https://www.newindia.co.in/assets/docs/know-more/health/new-india-sixty-plus-mediclaim-policy/New%20India%20Sixty%20plus%20Premium%20chart.pdf) |
| OPD, Dental & Vision Care | quote | Links only: [New India: all products](https://www.newindia.co.in/home/all-products) |
| Income Protection / Disability Insurance | quote | Links only: [New India: all products](https://www.newindia.co.in/home/all-products) |
| Home Insurance (Structure & Contents) | facts | [New India Bharat Griha Raksha prospectus](https://www.newindia.co.in/assets/docs/know-more/fire/new-india-bharat-griha-raksha-policy/Prospectus.pdf) |
| Gadget, Mobile & Laptop Insurance | quote | Links only: [New India: portable equipment](https://www.newindia.co.in/portable-equipment-insurance) |
| Jewellery & Valuables All-Risk | quote | Links only: [New India: Griha Suvidha home policy (has a jewellery section)](https://www.newindia.co.in/griha-suvidha-home-insurance) |
| Pet Insurance (Dogs & Cats) | facts | [New India dog insurance page](https://www.newindia.co.in/rural/insurance-for-dogs); [Bajaj pet policy wording, UIN IRDAN113RP0065V01202223](https://www.bajajgeneralinsurance.com/download-documents/pet-insurance-new/Pet-Insurance-wordings-Final.pdf) |
| Personal Cyber & Digital Fraud Insurance | price | [New India MyCyber prospectus, pages 1 and 2, UIN IRDAN190RP0111V01202223](https://www.newindia.co.in/assets/docs/know-more/liability/mycber-insurance/MyCyber%20Insurance%20Prospectus.pdf) |
| Commercial Vehicle (Goods, Taxi, Bus, Tractor) | price | [MoRTH notification G.S.R. 394(E), Motor Vehicles (Third Party Insurance Base Premium and Liability) Rules, 2022](https://www.rahejaqbe.com/uploads/images/motor-insurance/GSR_394(E)_Third_Party_Premium_and_liability.pdf) |
| Commercial Property & Fire (SFSP / Bharat Sookshma & Laghu Udyam) | facts | [New India Sookshma Udyam prospectus](https://www.newindia.co.in/assets/docs/know-more/fire/new-india-bharat-flexi-sookshma-udyam-suraksha-policy/Prospectus.pdf); [New India Laghu Udyam prospectus](https://www.newindia.co.in/assets/docs/know-more/fire/new-india-bharat-flexi-laghu-udyam-suraksha-policy/Prospectus.pdf) |
| Burglary & Money-in-Transit Insurance | facts | [New India burglary insurance page](https://www.newindia.co.in/burglary-insurance); [New India money insurance page](https://www.newindia.co.in/loss-of-money-insurance) |
| Marine Cargo & Transit Insurance | facts | [New India marine base product note, UIN IRDAN190RP0021V01100001](https://www.newindia.co.in/https%3A//www.newindia.co.in/assets/docs/know-more/marine/alop/Marine%20Cargo%20base%20product%20-%20Inland%20transit%20specific%20voyage%20policy%20ITC-B%20%281%29.pdf) |
| Professional Indemnity (Doctors, CAs, Architects, IT/Consultants) | facts | [New India professional indemnity page](https://www.newindia.co.in/professional-indemnity-insurance) |
| Commercial General Liability (CGL) & Public Liability | quote | Links only: [New India: all products](https://www.newindia.co.in/home/all-products) |
| Directors & Officers (D&O) Liability | quote | Links only: [SBI General: directors and officers](https://www.sbigeneral.in/directors-and-officers), [Bajaj General: directors and officers](https://www.bajajgeneralinsurance.com/commercial-insurance/directors-and-officers-insurance.html) |
| Employees' / Workmen's Compensation | facts | [New India Employees Compensation policy wording, UIN IRDAN190P0077V01100001](https://www.newindia.co.in/assets/docs/know-more/miscellaneous/employee-compensation/Employees%20Compensation%20Policy%20Clause.pdf) |
| Group Health (GMC) & Group Personal Accident (GPA) | quote | Links only: [New India: group mediclaim](https://www.newindia.co.in/health-insurance/standard-group-mediclaim-policy), [SBI General: all products](https://www.sbigeneral.in/product) |
| Commercial Cyber Liability & Data Breach | quote | Links only: [Bajaj General: corporate cyber](https://www.bajajgeneralinsurance.com/commercial-insurance/corporate-cyber-insurance.html), [SBI General: all products](https://www.sbigeneral.in/product) |
| Engineering (Contractors All Risk, Erection All Risk, Machinery Breakdown) | facts | [New India CPM prospectus](https://www.newindia.co.in/https%3A//www.newindia.co.in/assets/docs/know-more/engineering/contractors-plant-machinery/Prospectus.pdf) |
| Crop & Weather Insurance (PMFBY / WBCIS) | price | [PMFBY revamped operational guidelines, section 13, table 1, page 30](https://pmfby.gov.in/pdf/Revamped%20OGs_Final.pdf) |
| Livestock, Cattle & Poultry Insurance | price | [New India Cattle Insurance prospectus, page 2, UIN IRDAN190RP0152V01100001](https://www.newindia.co.in/assets/docs/know-more/rural/cattle/Cattle%20Insurance%20Prospectus.pdf); [New India Sheep and Goat Insurance prospectus, page 1, UIN IRDAN10RP0154V01100001](https://www.newindia.co.in/assets/docs/know-more/rural/sheep_goat/Sheep%20and%20Goat%20Insurance%20Prospectus.pdf); [DAHD National Livestock Mission operational guidelines (January 2025), livestock insurance, page 45](https://www.dahd.gov.in/static/uploads/2026/04/646d8392917491a43e1ce4686613d661.pdf) |
| Trade Credit Insurance | quote | Links only: [SBI General: all products](https://www.sbigeneral.in/product), [ECGC (export credit)](https://www.ecgc.in/) |
| Surety Insurance Bonds (Infrastructure & Contracts) | quote | Links only: [SBI General: surety bond](https://www.sbigeneral.in/surety-bond-bima) |
| Event Cancellation & Public Liability | facts | [New India event cancellation page](https://www.newindia.co.in/traditional-business/event-cancellation) |

## How each premium is worked out, with one check by hand

All dates checked: 2026-12-23. "Page" means the PDF page.

| Calculator | Document and place | Working | Hand check |
|---|---|---|---|
| Motor third-party, private | G.S.R. 394(E), Table I page 8, Tables IV and V page 10, VI page 11, notes II-IV page 13 | rate; hybrid rate x 0.925 rounded to the rupee; plus 18% GST | 1200 cc car: 3,416 x 1.18 = 4,030.88 |
| Commercial third-party | same, Tables I-III pages 8-10, V and VII pages 10-12 | basic + per passenger x passengers; GST 5% on goods carriage, 18% on the rest | taxi under 1000 cc, 4 passengers: (6,040 + 4 x 1,162) x 1.18 = 12,611.84 |
| Health | New India Mediclaim chart: zone 1 pages 1-3, zone 2 pages 3-6 | chart cell per person, added up | age 34, zone 1, Rs 5 lakh: 9,117 |
| Term life | Pramerica rate sheet, pages 2-5 (one page per sum assured band) | rate per 1,000 x cover; women rated 3 years younger | man 30, 20 years, Rs 10 lakh: 6.5485 x 1,000 = 6,548.50 |
| Travel | Overseas Travel Ease prospectus, premium table page 9, loading pages 4 and 10 | chart cell; 50% loading at 71-75, 100% from 76 | age 30, 10 days, USD 50,000: 650 |
| Accident | Universal Sompo premium chart; Bajaj premium chart | rate per 1,000 x cover | Rs 10 lakh: 0.82 x 1,000 = 820; 0.45 x 1,000 = 450 |
| Critical illness | New India Criti Protect chart (one page); entry ages and sum insured in its prospectus | rate per 1,000 x cover | 30, 9 illnesses, Rs 5 lakh, 1 year: 1.37 x 500 = 685 |
| Cancer | New India Cancer Guard chart, pages 1-3; eligible sum insured in prospectus question 6 | chart cell | man under 10, no tobacco, Rs 5 lakh: 639 |
| Senior citizen | New India Sixty Plus table, page 1 | primary, plus spouse; 5% off a single woman | couple, Rs 3 lakh, new, 10% co-pay: 20,534 + 18,744 = 39,278 |
| Cyber | New India MyCyber prospectus, pages 1-2 | printed premium plus 18% GST (the rate is our assumption) | Rs 50,000: 750 x 1.18 = 885 |
| Endowment | LIC New Jeevan Anand brochure, section 6, page 9 | printed sample | age 30, 35 years, Rs 2 lakh: 6,968 |
| Whole life | LIC Jeevan Umang brochure, section 6, page 5 | printed sample | age 40, paying 25 years: 9,036 |
| Child plan | LIC Jeevan Tarun brochure, section 6, page 10 | printed sample | child 8, option 3: 16,386 |
| Annuity | LIC Jeevan Akshay-VII brochure section 8 page 9; New Jeevan Shanti page 7 | printed example | age 60, price returned, Rs 10 lakh: 64,000 a year |
| Livestock, subsidised | NLM guidelines January 2025, pages 45 and 56 | value x cap rate x 15% | Rs 60,000, plains, 1 year: 60,000 x 4.5% x 15% = 405 |
| Livestock, direct | New India cattle prospectus page 2; sheep and goat page 1 | value x rate, minimum Rs 100 | exotic cow with disability cover, Rs 60,000: 7% = 4,200 |
| Crop | PMFBY revamped guidelines, section 13, table 1, page 30 | sum insured per hectare x hectares x cap | rabi, 40,000 x 1.5 ha x 1.5% = 900 |

Policy details (the "What it covers" rows) are in `data/details.json`, one entry per insurer with its document, link and date. Places read:

- New India Mediclaim prospectus: who can buy page 1, renewal-only amounts page 3, renewal pages 6-7, co-payment page 7, room rent page 9, cataract page 10, other sub-limits pages 12-13, waiting periods pages 17-19.
- Overseas Travel Ease prospectus: age limits and loading page 4, deductible page 5, exclusions page 6, limits Annexure 1 page 8.
- Motor wording (SBI General): IDV table page 2, no-claim bonus page 3. ICICI wording: page 3.
- Bajaj Saral Suraksha wording: base cover page 3, pages 4-5 exclusions.

## Third-party motor rates, and what to change when new ones are notified

In force: G.S.R. 394(E), 25 May 2022, from 1 June 2022. The copy read is on Raheja QBE's site (the morth.gov.in link returned an HTML page). An increase has been proposed but no new notification was found on 2026-12-23.

When a new one is notified:

1. `data/motor-tp.json`: private car and two-wheeler bands, `source_url`, `checked_on`, `notification`.
2. `data/rates.json`, `commercial_vehicle`: goods, taxi, three-wheeler, bus and tractor figures. This is a second copy of the same notification; change both.
3. Check the hybrid discount, rounding rule and GST (goods carriage 5%, others 18%).
4. Replace `samples/motor-tp-gazette-extract.txt` and `motor-tp-commercial-extract.txt`, and update the expected figures in the tests.
5. Remove the "increase has been proposed" note in `api.mjs` and `rates.json`.

## IRDAI Handbook: claims figures, and loading next year's edition

`data/insurers.json` comes from the Handbook on Indian Insurance Statistics 2024-25 (link inside the file, a zip of spreadsheets).

| Table | Content |
|---|---|
| Part I: 15, 18, 23, 37 | life death claims, time taken, solvency, grievances |
| Part II: 44, 49, 53, 56 | incurred claim ratio, solvency, claim status, grievances |
| Part III: 62-65 | health, personal accident, overseas and domestic travel claim ratios |
| Part III: sheet "78" (it is Table 80) | network hospitals |

The line-of-business figures in `data/catalog.json` (`claims`) are the Grand Total row of Table 44 for 2024-25: fire 72.93, marine 73.63, health with accident 85.34, other segments 68.62.

To load a new edition:

1. Download the zip by hand in a browser from irdai.gov.in (its robots.txt disallows automated fetching) and unzip it into an empty folder.
2. In `tools/handbook.py` change the years, the "as at" date, `checked_on` and the zip name in the URL pattern. Check table numbers and column letters: they are hard-coded.
3. Put the new URL in a text file in double quotes (the current `data/insurers.json` works for the old one), then run `python3 -I "Insurance COmpare/tools/handbook.py" <folder> new.json <url file>`.
4. An unmatched insurer name stops the run; add it to the `LIFE` or `GEN` list. Compare with the old file, then replace it.
5. Update the four Table 44 totals in `data/catalog.json` and the "2024-25" text in `public/app.js`.

Run on the 2024-25 files, the tool reproduces the current `insurers.json` exactly (65 records).

Life insurers have no incurred claim ratio. General and health claim counts cover all lines, including motor. Network counts are as filed and not comparable.

## Sources

All plain GET, no key, no login, no special headers. No rate limit was hit or published. None offers a quote API.

| Source | What we read | Freshness | robots.txt and terms (2026-12-23) |
|---|---|---|---|
| newindia.co.in documents and product pages | charts, prospectuses, wordings, product facts | by UIN | robots blocks `/portal/` and a few others; terms not reviewed |
| licindia.in brochures | sample premiums, annuity examples, ULIP charges | by UIN | robots allows all; terms not reviewed |
| pramericalife.in | term rate sheet | posted 2025-04 | robots and terms not found |
| universalsompo.com | accident chart | 2021 UIN | not found |
| bajajgeneralinsurance.com | accident chart and wording, pet wording, product pages | by UIN | robots `Allow: /` for `*`, some folders blocked |
| sbigeneral.in, content.sbigeneral.in | motor wording, Arogya Sanjeevani (stale 2019-20), product pages | varies | allows except `/buy-online/`, yet the motor wording kept in `motor-rules.json` is under it (see Open issues) |
| Raheja QBE copy of G.S.R. 394(E) | third-party rates | 2022 | gazette |
| pmfby.gov.in guidelines | farmer share caps | revamped scheme, 2020 onward | no robots file (the site returns its app page) |
| dahd.gov.in NLM guidelines | livestock rates and subsidy | January 2025 | robots `Allow: /` |
| financialservices.gov.in, jansuraksha.gov.in | PMJJBY, PMSBY | current | not found |
| pib.gov.in PRID 2163555 | 56th GST Council rates | 2025-09 | not reviewed |
| taxguru.in (secondary) | GST exemption for individual insurance | 2025-09 | not reviewed |
| irdai.gov.in | Handbook, motor circular | yearly | robots disallows `*`: download by hand only |

Trimmed responses: the text of each document used is in `samples/`; `samples/http-observations.txt` has the robots and status records.

### Insurers without a public price chart, and failed sources

| Source | What happened | Why stopped |
|---|---|---|
| Royal Sundaram accident chart, Care zone page | 403 | block |
| policybazaar.com | 403 on robots.txt | block |
| acko.com | 200, but terms ban robots and scraping | terms |
| godigit.com | pages ask for a mobile number; quote paths disallowed | personal data |
| InsuranceDekho, Coverfox, Ditto | marketing pages only; quote paths disallowed on Coverfox and Ditto | no chart |
| bimasugam.co.in | robots allows; home page and sitemap gave 404 to a plain request | needs a browser |
| idv.gicouncil.in | login screen | login |
| rohini.iib.gov.in | only login and register seen | no public search |
| Star, HDFC ERGO, ICICI Lombard, Niva Bupa, Care health charts | no current chart was obtained | not exhaustively searched |
| Bajaj cyber and pet | only "starting at" marketing prices | not a chart |
| LIC Jeevan Arogya (hospital cash) | brochure found by search; no sample premium table seen, and one LIC page marks the plan withdrawn | no current price |
| Home, gadget, jewellery, maternity, OPD, income protection, business liability, cyber, credit, surety, engineering, event, marine, group covers | no published rate in what was read | priced by quote |
| New India Griha Suvidha leaflet | package premiums, but from the service tax era | too old to show |

## Stored data

| File | Origin | Refresh |
|---|---|---|
| `motor-tp.json` | G.S.R. 394(E) | on notification |
| `motor-rules.json` | insurer wordings, IRDAI circular | when wording changes |
| `health.json` | New India chart (2,222 premiums); SBI and New India Arogya Sanjeevani | when the UIN changes |
| `term.json` | Pramerica (4,392 rates) | yearly check |
| `travel.json` | New India (360 premiums) | when the UIN changes |
| `pa.json` | two accident rate sheets | yearly check |
| `schemes.json` | PMJJBY, PMSBY | 1 June each year |
| `zones.json` | insurer pages | yearly check |
| `rates.json` | charts and schemes for `price`; typed from the documents above | yearly check; LIC annuity rates change more often |
| `catalog.json` | levels, search words, checks, facts, links | with any new source |
| `kinds.json` | the list of 33 kinds supplied for this page | when kinds change |
| `details.json` | prospectuses and wordings | with the matching chart |
| `insurers.json` | IRDAI Handbook | yearly |
| `insurer-links.json` | insurer home pages; `false` means the link was not opened | yearly |

To add a calculator: add the kind to `rates.json` (with `source` and `fields`), a function of the same name in `CALC` in `price.mjs`, set its level in `catalog.json`, and add a test with a figure read by eye from the source.

## When it breaks

| Symptom | Likely cause | Confirm | Fix |
|---|---|---|---|
| "Loading the list" stays, or an error instead of the list | `catalog` failed, usually bad JSON in `data/` | open `/api/insurance/catalog` | fix the file it names |
| A source link is dead | insurer moved the document | open the link | find the new file on the product page, update `source_url` and `checked_on`, re-check figures |
| A price differs from the insurer | chart revised | compare the UIN | replace data and the sample, run tests |
| Zone says location lookup did not answer | map service down | call `health` with `zone=1` | wait, or choose the zone by hand |
| A kind is missing from search | words missing | test `found()` | add words in `catalog.json` |
| Logos show as initials | no logo for that name | `shared/logos/index.json` | logos belong to `shared/` |

## Open issues

1. Engine size is typed by hand: no make and model lookup. No official free dataset with model and cc was confirmed. Most promising: the Canteen Stores Department (Ministry of Defence) four-wheeler list with cc, `https://csdindia.gov.in/Four%20Wheeler%20Details-%20as%20on%2017%20Dec.pdf` (December 2020 by the search result). Requests to it and to robots.txt got no response, so it was never opened. Next: try from a normal browser; then VAHAN, SIAM and data.gov.in, which were not checked. It would cover only cars sold through CSD.
2. GST on standalone travel and accident policies is taken as nil from a secondary reading; no official FAQ confirms it. Cyber GST 18% and tax on cattle cover are also unconfirmed.
3. SBI General Arogya Sanjeevani chart is stale (2019-20) and is not priced. New India publishes a full Arogya Sanjeevani chart, a top-up chart and a Senior Citizen Mediclaim chart that are not yet on the page.
4. `motor-rules.json` cites a wording under `sbigeneral.in/buy-online/`, which robots.txt disallows. Replace it with the same wording from another path.
5. Level "quote" kinds. Next to try: LIC Arogya Rakshak and Jeevan Arogya brochures for hospital cash; other insurers' prospectuses for maternity, OPD and gadget cover, where New India documents had no rate.
6. LIC figures are sample rows only (no interpolation, no money-back table). The annuity is two examples.
7. LIC New Cancer Cover sample premiums (Rs 50 lakh) were seen and are not shown. No cardiac, diabetes or vector price chart.
8. Ombudsman company-wise complaint tables are images and were not transcribed (`cioins.co.in/annualreports/AnnualReport2024-2025.pdf`).
9. Zone 2 residents can choose to pay the zone 1 price and avoid the co-payment; the page does not say so.
10. Universal Sompo sells accident cover up to Rs 15 crore; the page stops at Rs 1 crore. Bajaj's wording says maximum entry age "at least 70"; the page uses 70. The New India Mediclaim chart shows UIN ...V092425 while the prospectus shows ...V082425.
11. Terms of use were not reviewed for most insurer sites.
