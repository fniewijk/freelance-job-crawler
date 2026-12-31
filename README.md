# Freelance job crawler

A manual TypeScript scanner for recent, nearby freelance listings. It defaults to
Utrecht, a maximum age of 14 days and a maximum distance of 30 km. The default
keywords target behavioural design, UX and user research, service and experience
design, consulting and innovation, and sustainability. Results are printed as
JSON, sorted by score and saved locally; nothing is sent to Telegram or scheduled
automatically.

## Run

Requires Node.js 22.9 or newer. The code is TypeScript and runs directly
through tsx (no build step):

```sh
npm install
npm run scan
npm test
npm run typecheck
```

Each scan replaces `data/results.json` and `data/results.html` in the working
directory. Open `data/results.html` directly in a browser to view the latest
results offline. A differently shaded Candidates section at the bottom shows
listings that passed the age, technology and freelance filters but did not
become matches after geographic filtering. Matched roles and their duplicate
postings are excluded from this section and the JSON `candidates` array.
Source-table candidate counts still describe records before geographic filtering.
Matches and candidates are deduplicated within and
across platforms, retaining every original posting link. JSON contains
`candidates`, grouped `rejections` with reasons, source summaries and matched
`jobs`; stdout remains the array of jobs. Old or undated postings appear only
in rejection diagnostics, never in matches or candidates.
The `data/` directory is ignored by Git.

The offline HTML includes search, source/technology/work-mode filters, sorting
by score/date/distance, collapsible descriptions and rejection diagnostics.
Posting, source, approximate map and JSON links are clickable. Filters apply
to matches; a grouped match can be found through any of its original sources.
Evidence shows actual keyword/freelance excerpts, location confidence, age,
and original publication, update and closing dates when supplied.
JavaScript is optional: all listings remain readable without it.

Progress goes to stderr: an animated bar in a terminal, readable stage/count
lines when redirected. To capture JSON without npm's own banner, use
`npm run --silent scan > matches.json`; progress and errors remain visible.

All implemented online sources are enabled by default:

- `arbeitnow-nl`: the [Dutch Arbeitnow API](https://www.arbeitnow.nl/api/job-board-api), no credentials required.
- `adzuna`: Netherlands search, requires `ADZUNA_APP_ID` and `ADZUNA_APP_KEY` in `.env`.
- `freelance-nl`: the unauthenticated search endpoint used by Freelance.nl's public website.
- `linkedin`: public LinkedIn job-search cards; no login or cookies.
- `freep`: Freep's public assignment search and detail endpoints; detachment-only listings are excluded.
- `freelancer-nl`: public Freelancer.nl listings and detail-page microdata.
- `hoofdkraan`: public Websites & Applicaties assignments and structured detail data.
- `striive`: the public JSON endpoint used by Striive's assignment search.
- `planet-interim`: public Planet Interim listings and structured detail data.
- `arbeitnow`: the [international Arbeitnow API](https://www.arbeitnow.com/api/job-board-api), primarily German jobs, no credentials required.
- `twine`: public first-party developer projects and structured detail data.
- `remotive`: [public remote-jobs API](https://github.com/remotive-com/remote-jobs-api).

The JSON file importer is opt-in because it requires a local file.
Check each source's
current usage terms before using it. Source failures are reported on stderr and
cause a nonzero exit; results from other sources are still printed and saved.
Partial reports are marked incomplete in both the JSON and HTML. Successful
queries/pages are retained even if another query fails.
Configured sources are fetched concurrently; geocoding remains sequential.
Per-source fetched, candidate and saved counts appear on stderr and in the
JSON/HTML reports, with duplicate and rejection counts. These counts describe
normalized source records, including repeated query hits; they exclude items
already filtered out by a website or its parser. Source matched counts count
groups containing that source, so they need not sum to the unique match total.
A source can return jobs successfully but have none survive
the age, technology, freelance, distance and duplicate filters.
Except for LinkedIn's slower policy below, job API requests retry once on HTTP
429 or 5xx, with a one-second delay or the server's `Retry-After` delay (up to
30 seconds).

## Configuration

Create a `config.json` and pass it with `npm run scan -- --config config.json`.
Omitted settings use the defaults in `src/config.ts`. This example uses a
smaller query list than the current defaults:

```json
{
  "origin": { "name": "Utrecht", "latitude": 52.0907, "longitude": 5.1214 },
  "maxAgeDays": 10,
  "maxDistanceKm": 30,
  "includeRemoteNetherlands": true,
  "keywords": [
    { "terms": ["nodejs", "node.js", "node"], "weight": 3 },
    { "terms": ["reactjs", "react.js", "react"], "weight": 3 },
    { "terms": ["python"], "weight": 1 },
    { "terms": ["lead", "CTO"], "weight": 2 }
  ],
  "sources": [
    { "type": "arbeitnow-nl", "pages": 1 },
    { "type": "adzuna", "pages": 1, "queries": ["freelance developer", "freelance software engineer", "freelance full stack", "freelance react", "freelance node.js", "freelance python"] },
    { "type": "freelance-nl", "pages": 1, "queries": ["developer", "software engineer", "full stack", "react", "node.js", "python"] },
    { "type": "linkedin", "pages": 1, "queries": ["freelance developer", "freelance software engineer", "freelance full stack", "freelance react", "freelance node.js", "freelance python"] },
    { "type": "freep", "pages": 1, "queries": ["developer", "software engineer", "full stack", "react", "node.js", "python"] },
    { "type": "freelancer-nl", "pages": 1, "queries": ["developer", "software engineer", "full stack", "react", "node.js", "python"] },
    { "type": "hoofdkraan", "pages": 1 },
    { "type": "striive", "pages": 1, "queries": ["developer", "software engineer", "full stack", "react", "node.js", "python"] },
    { "type": "planet-interim", "pages": 1 },
    { "type": "arbeitnow", "pages": 1 }
  ],
  "geocoding": { "countryCode": "nl", "userAgent": "MyGigScanner/1.0 contact@example.com" }
}
```

Changing the origin name does not change its coordinates; set both coordinates
for a different origin. Sources replace the default list. Searchable sources
accept either one `query` or 1–20 `queries`, not both. Repeated query strings
are collapsed case-insensitively; queries run sequentially within each source.
More queries increase coverage, requests and scan duration.
Hoofdkraan and Twine also accept a `categories` array of URL slugs, for example
`["websites-en-applicaties"]` or `["developers", "web-developers"]`
respectively. Hoofdkraan defaults to Websites & Applicaties when a custom source
entry omits categories. Twine's scanner defaults to graphic and motion design
if categories are omitted; the default configuration explicitly selects developer categories.
Paginated sources
support 1–10 pages. Striive and Planet Interim currently support only one
response/page and reject larger `pages` settings, as does Remotive. Adzuna searches the Netherlands and requires an
[Adzuna developer account](https://developer.adzuna.com/): copy `.env.example`
to `.env`, set `ADZUNA_APP_ID` and `ADZUNA_APP_KEY`. To run without credentials,
provide a configuration whose sources list excludes Adzuna; otherwise its
failure is reported and the scan exits nonzero. `.env` and `config.json` are
ignored by Git. Never put passwords or API
keys in the configuration or imported listings.

Listings must match at least one configured keyword group in their title or
description. They must also explicitly mention freelance, ZZP, self-employed,
zelfstandig ondernemer, or contractor in their title, description, or employment
type. "Zelfstandig werken" alone does not establish freelance status.
Explicit no-ZZP restrictions and ZZP-to-payroll-only roles are excluded even
when the listing also contains positive freelance keywords.
Listings are evaluated individually, not selected once per company. Dates must be
known, not in the future, and strictly less than `maxAgeDays` old. Distance
must be strictly less than `maxDistanceKm`; unknown locations, foreign
resolutions and province/region-only coordinates are excluded.
With `includeRemoteNetherlands: true`, fully remote listings explicitly open
to people in the Netherlands may bypass distance filtering. A Netherlands
remote location, explicit eligibility text or `remoteCountries: ["NL"]`
establishes eligibility; a company merely being Dutch does not.
Hybrid or explicitly onsite-only roles cannot use this exception.
Remote matches do not receive a proximity bonus and can have `distanceKm: null`.
Disable the option for local-only results. Listings can
still be closed or inaccurate, so check the original posting before applying.
Source publication dates are preserved, never replaced with the fetch time.
The HTML report displays them consistently in Dutch, using the
`Europe/Amsterdam` timezone (CET/CEST). Date-only values, such as LinkedIn's,
are shown without an invented time. JSON keeps the source-normalized values
for machine use; HTML `<time>` attributes contain ISO dates/timestamps.
Arbeitnow's Unix seconds are converted to milliseconds; Freelance.nl's
`publishAt`, Freep's `created_date`, and LinkedIn's `<time datetime>` are used
as supplied. `scannedAt` records when the scan ran, not when a job was posted.
Freelancer.nl uses detail-page `datePosted` microdata; Hoofdkraan and Planet
Interim use JobPosting `datePosted`; Striive uses API `publishedDate`, never
`updatedAt` or its website's hard-coded JSON-LD date. Slash-separated dates are
normalized to ISO dates. Timestamps without a timezone from these sources are
kept as calendar dates rather than interpreted using the machine's timezone.
Date-only freshness uses the Amsterdam calendar date. A recent page-update
timestamp is not treated as a job's publication date. Updated/closing dates
are shown separately; known expired roles are rejected.

For locations without coordinates, the scanner sends the location text to
[Nominatim](https://nominatim.org/), limited to one request per second and
cached in `data/geocode-cache.json` for 30 days, separately by country.
Unresolved locations are reused only within the current scan, not cached
between scans. Delete this file to clear the persistent cache.
Set a meaningful `userAgent` with contact
information and follow the service's current usage policy. Locations are resolved
globally, then accepted only if the result's country matches `countryCode`.
This avoids treating Bern, Switzerland as the Dutch village with the same name.
Country and resolution metadata are retained for transparent rejections.
Older cache entries without this metadata are refreshed automatically.
Geocoding is approximate and can be
ambiguous; a city center is not necessarily the actual work location.
Dutch cities returned as municipal boundaries are marked approximate, not
mistaken for province-wide locations. Cached resolutions are refreshed when
their metadata format changes.

Scoring awards up to 70 points for matched keyword groups (proportional to
their weights, once per group). A title hit counts twice a description-only
hit. Local jobs get up to 30 points for proximity, decreasing
linearly to zero at the distance limit. Scores of 65+ are `high`, 35–64 are
`medium`, and lower scores are `low`. Each result includes the score, bin,
matched keywords, approximate distance, and original URL.

Deduplication removes tracking parameters/fragments while retaining meaningful
URL identifiers. It also groups similar titles from the same company, resolved
city/location and work mode, preserving seniority and frontend/backend
distinctions. Missing company/location prevents heuristic grouping.
The highest-ranked match represents each group; `originals`, `duplicateCount`
and `duplicateKind` expose its provenance. "Likely" groups are heuristic:
review their original links before treating them as one vacancy.

Source-health warnings flag a previously nonempty source returning zero
normalized records under the same query/page settings, or at least 20% of
records having missing/invalid publication dates. The previous scan is the
baseline; these warnings do not claim a definitive parser failure. Query and
geocoding errors are reported explicitly and mark the scan incomplete.

## Public website scanners

The Freelance.nl, LinkedIn, Freep, Freelancer.nl, Hoofdkraan, Striive and Planet Interim scanners use public, unauthenticated
requests. They run only when the CLI is invoked; nothing is scheduled.
These website endpoints are not stable API contracts and may change or block
requests. HTTP errors, GraphQL errors and unrecognizable LinkedIn pages are
reported as source failures, not silently turned into successful empty scans.
No login automation, CAPTCHA solving, proxy rotation or cookie extraction is
implemented.

- Freelance.nl searches `query` (default `developer`), asks for newest listings
  and fetches 15 per page. Each assignment is evaluated individually.
- LinkedIn searches `query` (default `freelance developer`) in the Netherlands.
  Only public search-card metadata is used; descriptions and employment type
  are not available in those cards. The query itself is not evidence that a
  listing is freelance. Generic titles without explicit freelance/ZZP evidence
  or a configured technology match will therefore be excluded. Rate limiting
  (HTTP 429) is common and may make a scan incomplete. LinkedIn request starts,
  including retries, are spaced at least five seconds apart. A 429 gets one
  retry after `Retry-After`, or 30 seconds if that header is absent/invalid.
  If the requested wait exceeds two minutes or the retry is still rate-limited,
  remaining LinkedIn searches are skipped for that scan. Successful earlier
  searches and other platforms' results are retained.
  Five seconds is a conservative application default, not an official safe
  LinkedIn quota or a guarantee against 429s. LinkedIn's
  [official API guidance](https://learn.microsoft.com/en-us/linkedin/shared/api-guide/concepts/rate-limits)
  does not publish standard limits and concerns authenticated APIs, not this
  public guest feed. The HTTP
  [`Retry-After` header](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After)
  specifies the minimum wait as seconds or an HTTP date.
- Freep filters public assignment titles by `query` (default `developer`),
  excludes detachment-only listings, and loads up to 15 details per page.
  Detail requests are sequential with a one-second pause. City names come from
  the detail response; province centers are not substituted for job locations.
  Closed assignments are excluded.
- Freelancer.nl sends `query` to its public search and uses 24-result pages.
  Detail microdata supplies the publication date, description and employment
  type. Expired listings are excluded.
- Hoofdkraan scans configured categories, with optional `query`
  and 10-result pages. Only open projects are loaded; paused/closed/expired
  projects are excluded. A recent "Laatst gewijzigd" value never replaces the
  original publication date.
- Twine scans developer categories in the default configuration and loads
  first-party project details. Publication date and remote country eligibility
  come from structured job data; external job-board cards are not imported.
- Remotive's public feed is cached in `data/remotive-cache.json` for six hours
  to reduce requests; its jobs are delayed by 24 hours. Listings link back to
  Remotive, and a contract job or worldwide label alone is not taken as proof
  of freelance status or Netherlands eligibility.
- Striive uses `https://striive-cms.codebridge.nl/api/jobs?open=true` with optional
  `query`, avoiding the website's image-heavy HTML. One response contains at
  most 25 assignments. Permanent, closed and expired assignments are excluded;
  being listed on Striive alone is not assumed to establish freelance status.
- Planet Interim loads the first public listing page and its detail pages.
  Optional `query` filters the visible cards locally, not the entire database.
  Explicit detachment titles and expired assignments are excluded. Only public
  data is used; restricted fields are not requested. Publication dates are
  those declared in structured data; republishing may refresh them.

HTML sources load detail pages sequentially, with one second between requests
per source. All sources still apply the shared freshness, technology, freelance
and distance filters after parsing.

## Other sources

Additional platforms investigated but not enabled:

- [Younited](https://www.younited.nl/opdrachten): public listings and details work,
  but sampled pages and the public listing script did not expose a verified
  publication date. Start/end dates, deadlines and "Nog X dagen" are not
  publication dates.
- [IT-Contracts](https://www.it-contracts.nl/nieuwste-freelance-ict-opdrachten):
  both the public listing and a technology search returned no projects, so no
  usable listing/date contract could be verified.
- [Jellow](https://www.jellow.nl/voor-freelancers/): profile-based matching and
  account registration/login; no public assignment feed was verified from the
  public site, sitemap or platform entry page.
- [Malt](https://www.malt.com/en-nl/): the marketing site was intermittently
  accessible, but requests also returned 403; no usable public assignment/date
  feed was verified.
- [Freelapp](https://freelapp.nl/): its listing date has not been verified as
  the original source's publication date, and a sampled detail page requested
  human verification.
- [Upwork](https://www.upwork.com/developer/documentation/graphql/api/docs/index.html):
  its API requires approved OAuth access, and its retention requirements need
  to be reconciled with locally persisted results before integration.

These are not registered as empty-success adapters. Add one only after its
public listing and publication-date contract can be verified.

Do not enter LinkedIn/freelance.nl passwords into this application.
For additional sources, export or manually enter listings in a JSON file. The JSON adapter
can combine these with online sources:

```json
{
  "sources": [{ "type": "json", "path": "jobs.json" }]
}
```

The path is relative to the working directory. `jobs.json` is an array:

```json
[
  {
    "source": "Manual",
    "title": "Freelance Node.js developer",
    "company": "Example",
    "url": "https://example.com/job/123",
    "location": "Utrecht, Netherlands",
    "publishedAt": "2026-12-10T12:00:00Z",
    "description": "React and Python experience",
    "coordinates": { "latitude": 52.0907, "longitude": 5.1214 }
  }
]
```

Use the actual publication date and URL. Coordinates are optional; without
them the location is geocoded. `employmentType` is an optional additional
field used to detect freelance work. A JSON import is data, not a login.

## Adding a website

Each website lives in its own module under `src/scanners/` and separates the
two steps of a scan:

- `fetch(source, page, env)` — the scanner: downloads one page of raw payload
  from the website (or reads a file).
- `parse(payload)` — the parser: turns a raw payload into normalized `Job`
  objects, without any I/O. This makes parsers easy to unit test with fixture
  payloads.

To add a website, create a module implementing the `Scanner` interface from
`src/types.ts` and register it in the `scanners` map in
`src/scanners/index.ts`. The registry key is the `type` used in the
configuration's `sources` list, which decides which websites a scan uses.
Configuration validation picks up new types automatically.
Configuration, imported JSON, API responses and cache files are validated at
runtime with Zod; invalid input is reported rather than silently accepted.
