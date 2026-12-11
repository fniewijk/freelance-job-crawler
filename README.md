# Freelance job crawler

A manual Node.js scanner for recent, nearby freelance listings. It defaults to
Utrecht, a maximum age of 14 days and a maximum distance of 20 km. Node.js and
React matches count more than Python. Results are printed as JSON, sorted by
score; nothing is sent to Telegram or scheduled automatically.

## Run

Requires Node.js 22.9 or newer; there are no packages to install.

```sh
npm run scan
npm test
```

The default source is the [Arbeitnow job board API](https://www.arbeitnow.com/api/job-board-api),
which requires internet access and may have limited Dutch freelance listings.
It is a general job board, not a freelance-specific feed. Check the source's
current usage terms before using it. Source failures are reported on stderr and
cause a nonzero exit; results from other sources are still printed.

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
cached for the duration of a scan. Set a meaningful `userAgent` with contact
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
automatic LinkedIn/freelance.nl integration. Additional source adapters can
be added in `src/scanners.js`; they should return the same fields.
