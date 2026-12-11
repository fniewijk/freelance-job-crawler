# Freelance job crawler

A manual TypeScript scanner for recent, nearby freelance listings. It defaults to
Utrecht, a maximum age of 14 days and a maximum distance of 20 km. Node.js and
React matches count more than Python. Results are printed as JSON, sorted by
score and saved locally; nothing is sent to Telegram or scheduled automatically.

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
results offline. JSON contains the scan time, failures and jobs; stdout remains
the array of jobs. The `data/` directory is ignored by Git.

The default source is the [Arbeitnow job board API](https://www.arbeitnow.com/api/job-board-api),
which requires internet access and may have limited Dutch freelance listings.
It is a German-focused general job board, not a Dutch or freelance-specific
feed; it is the default because it does not require credentials, not because
it is optimal for the Netherlands. Enable Adzuna for a Netherlands-specific
search. Check the source's
current usage terms before using it. Source failures are reported on stderr and
cause a nonzero exit; results from other sources are still printed and saved.
Partial reports are marked incomplete in both the JSON and HTML.
Configured sources are fetched concurrently; geocoding remains sequential.
Job API requests retry once on HTTP 429 or 5xx, with a one-second delay or
the server's `Retry-After` delay (up to 30 seconds).

## Configuration

Create a `config.json` and pass it with `npm run scan -- --config config.json`.
Omitted settings use the defaults:

```json
{
  "origin": { "name": "Utrecht", "latitude": 52.0907, "longitude": 5.1214 },
  "maxAgeDays": 14,
  "maxDistanceKm": 20,
  "keywords": [
    { "terms": ["nodejs", "node.js", "node"], "weight": 3 },
    { "terms": ["reactjs", "react.js", "react"], "weight": 3 },
    { "terms": ["python"], "weight": 1 }
  ],
  "sources": [
    { "type": "arbeitnow", "pages": 1 },
    { "type": "adzuna", "pages": 1, "query": "freelance developer" }
  ],
  "geocoding": { "countryCode": "nl", "userAgent": "MyGigScanner/1.0 contact@example.com" }
}
```

Changing the origin name does not change its coordinates; set both coordinates
for a different origin. Sources replace the default list, and each online
source supports 1–10 pages. Adzuna searches the Netherlands and requires an
[Adzuna developer account](https://developer.adzuna.com/): copy `.env.example`
to `.env`, set `ADZUNA_APP_ID` and `ADZUNA_APP_KEY`, and enable the source as
above. `.env` and `config.json` are ignored by Git. Never put passwords or API
keys in the configuration or imported listings.

Listings must explicitly mention freelance, ZZP, self-employed, zelfstandig,
or contractor in their title, description, or employment type. Dates must be
known, not in the future, and strictly less than `maxAgeDays` old. Distance
must be strictly less than `maxDistanceKm`; unknown locations are excluded,
including remote jobs without a resolvable physical location. Listings can
still be closed or inaccurate, so check the original posting before applying.

For locations without coordinates, the scanner sends the location text to
[Nominatim](https://nominatim.org/), limited to one request per second and
cached in `data/geocode-cache.json` for 30 days, separately by country.
Unresolved locations are not cached. Delete this file to clear the cache.
Set a meaningful `userAgent` with contact
information and follow the service's current usage policy. The country code
limits geocoding to that country. Geocoding is approximate and can be
ambiguous; a city center is not necessarily the actual work location.

Scoring awards up to 70 points for matched keyword groups (proportional to
their weights, once per group), and up to 30 points for proximity, decreasing
linearly to zero at the distance limit. Scores of 65+ are `high`, 35–64 are
`medium`, and lower scores are `low`. Each result includes the score, bin,
matched keywords, approximate distance, and original URL.

## Other sources

Direct freelance.nl and LinkedIn login/scanning is **not implemented**. Their
access rules and available APIs could not be verified; do not enter those
passwords into this application. Use their own search/alerts and, where
permitted, export or manually enter listings in a JSON file. The JSON adapter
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
field used to detect freelance work. A JSON import is data, not a login or
automatic LinkedIn/freelance.nl integration.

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
