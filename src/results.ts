import type { Job, RankedJob, RejectedJob, RejectionReason, SourceSummary } from './types.js';
import { rejectionLabels } from './types.js';
import { writeAtomic } from './storage.js';
import { unmatchedCandidates } from './deduplicate.js';

export type { ScanResults, SourceSummary } from './types.js';
import type { ScanResults } from './types.js';

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char] ?? char);
}

function safeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function renderLink(value: unknown, label: string, extra = ''): string {
  const href = safeHttpUrl(value);
  return href
    ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer"${extra}>${escapeHtml(label)}</a>`
    : escapeHtml(label);
}

function renderDate(value: string | number): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Unknown date';
  const dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const formatted = new Intl.DateTimeFormat('nl-NL', {
    timeZone: 'Europe/Amsterdam',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...(dateOnly ? {} : { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
  }).format(date);
  return `<time datetime="${dateOnly ? value : date.toISOString()}">${escapeHtml(formatted)}</time>`;
}

function renderOptionalDate(label: string, value?: string | number): string {
  return value === undefined ? '' : `<p>${label}: ${renderDate(value)}</p>`;
}

function getWorkMode(job: Job): string {
  return job.evidence?.workMode ?? job.workMode ?? 'unknown';
}

function getTechnologies(job: Job): string[] {
  const matchedKeywords = 'matchedKeywords' in job && Array.isArray(job.matchedKeywords)
    ? job.matchedKeywords.filter((keyword): keyword is string => typeof keyword === 'string') : [];
  return [...new Set([
    ...(job.evidence?.keywords ?? []).map(item => item.keyword),
    ...matchedKeywords
  ])];
}

function getSources(job: Job): string[] {
  return [...new Set([job.source, ...(job.originals ?? []).map(link => link.source)]
    .filter((source): source is string => !!source))];
}

function renderOriginalLinks(job: Job): string {
  const originals = [...(job.originals ?? [])];
  if (!originals.some(original => original.url === job.url)) {
    originals.unshift({
      url: job.url,
      source: job.source,
      title: job.title,
      publishedAt: job.publishedAt
    });
  }
  const duplicateCount = job.duplicateCount ?? (originals.length > 1 ? originals.length : 0);
  if (!originals.length && !duplicateCount && !job.duplicateKind) return '';
  const groupLabel = job.duplicateKind === 'likely' ? 'Likely duplicate group' : 'Duplicate group';
  const heading = duplicateCount || job.duplicateKind
    ? `<p><strong>${groupLabel}${duplicateCount ? ` (${escapeHtml(duplicateCount)} duplicate postings)` : ''}</strong></p>`
    : '';
  const links = originals.map((original, index) => {
    const source = original.source ? `${original.source}: ` : '';
    const label = `${source}${original.title || `Original posting ${index + 1}`}`;
    return `<li>${renderLink(original.url, label)} · Published ${renderDate(original.publishedAt)}</li>`;
  }).join('');
  return `${heading}<details><summary>Original posting links (${originals.length})</summary><ul>${links}</ul></details>`;
}

function renderEvidence(job: Job): string {
  const evidence = job.evidence;
  if (!evidence) return '';
  const keywords = evidence.keywords?.length
    ? `<details><summary>Technology evidence</summary><ul>${evidence.keywords.map(item =>
      `<li>${escapeHtml(item.keyword)} (${escapeHtml(item.field)}): ${escapeHtml(item.text)}</li>`).join('')}</ul></details>`
    : '';
  const freelance = evidence.freelance
    ? `<p><strong>Freelance evidence:</strong> ${escapeHtml(evidence.freelance.text)} (${escapeHtml(evidence.freelance.field)})</p>`
    : '';
  const mode = `<p><strong>Work mode:</strong> ${escapeHtml(evidence.workMode)}</p>`;
  const remote = evidence.remoteNetherlands
    ? '<p>Remote work from the Netherlands is indicated.</p>'
    : '';
  const location = evidence.location
    ? `<p><strong>Resolved location:</strong> ${escapeHtml(evidence.location.label ?? evidence.location.city ?? 'Unknown label')}` +
      `${evidence.location.countryCode ? `, ${escapeHtml(evidence.location.countryCode)}` : ''}` +
      ` · confidence: ${escapeHtml(evidence.location.confidence)}</p>`
    : '';
  const point = evidence.location;
  const map = point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude)
    ? `<p>${renderLink(`https://www.openstreetmap.org/?mlat=${point.latitude}&mlon=${point.longitude}#map=12/${point.latitude}/${point.longitude}`, 'Map of resolved location (approximate)')}</p>` : '';
  const age = evidence.ageDays === undefined
    ? ''
    : `<p class="age">Original publication age at scan: ${escapeHtml(evidence.ageDays)} days</p>`;
  return `<div class="evidence">${keywords}${freelance}${mode}${remote}${location}${map}${age}</div>`;
}

function renderJobDetails(job: Job): string {
  const href = safeHttpUrl(job.url);
  const title = href
    ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${escapeHtml(job.title)}</a>`
    : escapeHtml(job.title);
  return `
    <h2>${title}</h2>
    <p>${escapeHtml(job.company)} · ${escapeHtml(job.location)} · ${escapeHtml(job.source)}</p>
    <p>Published: ${renderDate(job.publishedAt)}</p>
    ${renderOptionalDate('Updated', job.updatedAt)}
    ${renderOptionalDate('Closing date', job.closingAt)}
    ${renderEvidence(job)}
    <details class="description"><summary>Full description</summary><p>${escapeHtml(job.description)}</p></details>
    ${renderOriginalLinks(job)}`;
}

function renderRankedJob(job: RankedJob): string {
  const technologies = getTechnologies(job);
  const search = [
    job.title, job.company, job.location, job.source, job.description,
    ...technologies, job.evidence?.freelance?.text, job.evidence?.location?.label
  ].filter(Boolean).join(' ').toLocaleLowerCase();
  const distance = job.distanceKm;
  const distanceText = job.remoteMatch
    ? 'Remote match; distance is not applicable'
    : distance === null
      ? 'Distance unavailable'
      : `Approx. ${escapeHtml(distance.toFixed(1))} km straight-line distance`;
  return `<article class="job"
    data-search="${escapeHtml(search)}"
    data-sources="${escapeHtml(getSources(job).join('\n'))}"
    data-technologies="${escapeHtml(technologies.join(' ').toLocaleLowerCase())}"
    data-work-mode="${escapeHtml(getWorkMode(job))}"
    data-score="${escapeHtml(job.score)}"
    data-published-at="${escapeHtml(new Date(job.publishedAt).getTime())}"
    data-distance="${distance === null || job.remoteMatch ? '' : escapeHtml(distance)}">
    ${renderJobDetails(job)}
    <p><strong>${escapeHtml(job.score)}/100 (${escapeHtml(job.bin)})</strong> · ${distanceText}</p>
  </article>`;
}

function renderCandidate(job: Job): string {
  return `<article class="candidate">${renderJobDetails(job)}</article>`;
}

function renderSources(sources: SourceSummary[] | undefined): string {
  if (!sources?.length) return '';
  const rows = sources.map(source => {
    const sourceName = source.name || source.source;
    const name = source.url ? renderLink(source.url, sourceName) : escapeHtml(sourceName);
    const rejectionCounts = Object.entries(source.rejectionCounts ?? {})
      .filter((entry): entry is [RejectionReason, number] => typeof entry[1] === 'number' && entry[1] > 0)
      .map(([reason, count]) => `${escapeHtml(rejectionLabels[reason])}: ${escapeHtml(count)}`).join('; ');
    const warnings = source.warnings?.length
      ? `<ul>${source.warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>`
      : '';
    return `<tr><th scope="row">${name}</th>
      <td>${escapeHtml(source.fetched)}</td>
      <td>${escapeHtml(source.queries ?? '—')}</td>
      <td>${escapeHtml(source.candidates)}</td>
      <td>${escapeHtml(source.matched)}</td>
      <td>${escapeHtml(source.duplicates ?? 0)}</td>
      <td>${source.failed ? 'Failed / incomplete' : 'Complete'}</td>
      <td>${rejectionCounts || '—'}${warnings}</td></tr>`;
  }).join('');
  return `<section aria-labelledby="sources"><h2 id="sources">Sources</h2>
    <div class="table-wrap"><table><thead><tr>
      <th scope="col">Source</th><th scope="col">Fetched</th><th scope="col">Queries</th>
      <th scope="col">Candidates</th><th scope="col">Matched</th><th scope="col">Duplicates</th>
      <th scope="col">Status</th><th scope="col">Rejections and warnings</th>
    </tr></thead><tbody>${rows}</tbody></table></div>
    <p>Source rejection totals describe items excluded during source processing. Source candidate counts are before geographic filtering and include matches; the Candidates section below excludes matches. Saved matches are grouped to remove duplicate postings.</p>
  </section>`;
}

function renderSettings(settings: ScanResults['settings']): string {
  if (!settings) return '';
  return `<section aria-labelledby="settings"><h2 id="settings">Configured filters</h2>
    <dl><dt>Origin</dt><dd>${escapeHtml(settings.origin)}</dd>
    <dt>Maximum publication age</dt><dd>${escapeHtml(settings.maxAgeDays)} days</dd>
    <dt>Maximum distance</dt><dd>${escapeHtml(settings.maxDistanceKm)} km</dd>
    <dt>Include remote work from the Netherlands</dt><dd>${settings.includeRemoteNetherlands ? 'Yes' : 'No'}</dd></dl>
  </section>`;
}

function renderWarnings(warnings: string[] | undefined): string {
  if (!warnings?.length) return '';
  return `<section class="warning" aria-labelledby="health-warnings"><h2 id="health-warnings">Health warnings</h2>
    <ul>${warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join('')}</ul></section>`;
}

function renderRejections(rejections: RejectedJob[] | undefined): string {
  if (!rejections?.length) return '';
  const rows = rejections.map(({ job, reasons }) => `<article>
    ${renderJobDetails(job)}
    <p><strong>Rejected:</strong> ${reasons.map(reason => escapeHtml(rejectionLabels[reason])).join('; ')}</p>
  </article>`).join('');
  return `<section aria-labelledby="rejections"><h2 id="rejections">Rejected listings (${rejections.length})</h2>
    <p>These are rejected source copies, grouped where possible. Another copy of a role may still qualify.</p>
    <details><summary>Show rejected listings and reasons</summary>${rows}</details></section>`;
}

const clientScript = `
document.documentElement.classList.add('js');
const form = document.querySelector('#listing-filters');
const list = document.querySelector('#job-list');
if (form && list) {
const cards = Array.from(list.querySelectorAll('article[data-search]'));
const search = form.querySelector('#search');
const source = form.querySelector('#source-filter');
const technology = form.querySelector('#technology-filter');
const workMode = form.querySelector('#work-mode-filter');
const sort = form.querySelector('#sort');
const count = document.querySelector('#visible-count');
function updateListings() {
  const query = search.value.trim().toLocaleLowerCase();
  const selectedSource = source.value;
  const selectedTechnology = technology.value;
  const selectedMode = workMode.value;
  cards.forEach(card => {
    card.hidden = !(card.dataset.search.includes(query)
      && (!selectedSource || card.dataset.sources.split('\\n').includes(selectedSource))
      && (!selectedTechnology || card.dataset.technologies.split(' ').includes(selectedTechnology))
      && (!selectedMode || card.dataset.workMode === selectedMode));
  });
  const visible = cards.filter(card => !card.hidden);
  const direction = sort.value;
  if (direction) visible.sort((a, b) => {
    const left = Number(a.dataset[direction]);
    const right = Number(b.dataset[direction]);
    const leftMissing = !Number.isFinite(left) || (direction === 'distance' && a.dataset.distance === '');
    const rightMissing = !Number.isFinite(right) || (direction === 'distance' && b.dataset.distance === '');
    if (leftMissing !== rightMissing) return leftMissing ? 1 : -1;
    return leftMissing ? 0 : (direction === 'score' ? right - left : direction === 'publishedAt' ? right - left : left - right);
  });
  visible.forEach(card => list.append(card));
  count.textContent = visible.length + (visible.length === 1 ? ' listing' : ' listings');
}
form.addEventListener('input', updateListings);
form.addEventListener('change', updateListings);
form.addEventListener('submit', event => event.preventDefault());
}
`;

function renderControls(jobs: RankedJob[]): string {
  const sources = [...new Set(jobs.flatMap(getSources))].sort();
  const technologies = [...new Set(jobs.flatMap(getTechnologies))].sort();
  const workModes = [...new Set(jobs.map(getWorkMode))].sort();
  return `<form id="listing-filters" aria-label="Filter matching jobs">
    <label>Search listings <input id="search" type="search" autocomplete="off"></label>
    <label>Source <select id="source-filter"><option value="">All sources</option>${sources.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('')}</select></label>
    <label>Technology <select id="technology-filter"><option value="">All technologies</option>${technologies.map(value => `<option value="${escapeHtml(value.toLocaleLowerCase())}">${escapeHtml(value)}</option>`).join('')}</select></label>
    <label>Work mode <select id="work-mode-filter"><option value="">All modes</option>${workModes.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('')}</select></label>
    <label>Sort by <select id="sort"><option value="">Current order</option><option value="score">Score (highest first)</option><option value="publishedAt">Publication date (newest first)</option><option value="distance">Distance (nearest first)</option></select></label>
    <output id="visible-count" aria-live="polite">${jobs.length} ${jobs.length === 1 ? 'listing' : 'listings'}</output>
  </form><p>Search, filters and sorting are optional enhancements; all listings remain available without JavaScript.</p>`;
}

function renderRejectionLabels(): string {
  return Object.entries(rejectionLabels).map(([reason, label]) =>
    `<dt>${escapeHtml(reason)}</dt><dd>${escapeHtml(label)}</dd>`).join('');
}

export function renderResults(results: ScanResults): string {
  const jobs = results.jobs ?? [];
  const candidates = unmatchedCandidates(results.candidates ?? [], jobs);
  const status = results.failures.length
    ? `Incomplete scan. Failed sources: ${results.failures.join(', ')}.`
    : 'Scan complete.';
  const sourceOptions = renderControls(jobs);
  const sourceSection = renderSources(results.sources);
  const rejectionLabelsSection = results.rejections?.length
    ? `<details><summary>Rejection reason definitions</summary><dl>${renderRejectionLabels()}</dl></details>`
    : '';
  const candidateRows = candidates.map(renderCandidate).join('\n');
  const listingRows = jobs.map(renderRankedJob).join('\n');
  const listingSection = `<section aria-labelledby="matching-jobs"><h2 id="matching-jobs">Matching jobs (${jobs.length})</h2>
    ${jobs.length ? `${sourceOptions}<div id="job-list">${listingRows}</div>` : '<p>No matching jobs found.</p>'}
  </section>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Freelance jobs</title><style>
body{font:16px/1.5 system-ui,sans-serif;max-width:1100px;margin:2rem auto;padding:0 1rem;color:#17233b;background:#f5f7fb}
article{background:white;border:1px solid #dce2ed;border-radius:8px;padding:1rem;margin:1rem 0;overflow-wrap:anywhere}
.candidate{background:#fff8e6;border-color:#ead6a1}
h2{font-size:1.2rem;margin:.2rem 0}a{color:#154da0}p{margin:.5rem 0;white-space:pre-wrap}
details{margin:.6rem 0}summary{cursor:pointer;font-weight:600}ul{padding-left:1.4rem}
table{width:100%;border-collapse:collapse}th,td{text-align:left;vertical-align:top;padding:.45rem;border-bottom:1px solid #dce2ed}
.table-wrap{overflow-x:auto}form{display:flex;flex-wrap:wrap;gap:.8rem;align-items:end;background:white;padding:1rem;border-radius:8px}
label{display:grid;gap:.2rem}input,select{font:inherit;padding:.35rem;max-width:100%}output{font-weight:600}
dl{display:grid;grid-template-columns:max-content 1fr;gap:.2rem .8rem}dt{font-weight:600}
.warning{border-left:4px solid #b45309;background:#fff7ed;padding:.6rem 1rem;margin:1rem 0}
.age{display:inline-block;background:#e8eef9;border-radius:4px;padding:.1rem .4rem}
.js article[hidden]{display:none}
</style></head><body><h1>Freelance jobs</h1>
<p>${escapeHtml(status)} Scanned ${renderDate(results.scannedAt)} · ${jobs.length} results.</p>
<nav aria-label="Report links"><a href="results.json">JSON results</a> · <a href="#matching-jobs">Matches</a> · <a href="#candidates">Candidates</a>${results.rejections?.length ? ' · <a href="#rejections">Rejected listings</a>' : ''}</nav>
${renderWarnings(results.warnings)}
${renderSettings(results.settings)}
${sourceSection}
${listingSection}
${renderRejections(results.rejections)}
${rejectionLabelsSection}
<section aria-labelledby="candidates"><h2 id="candidates">Candidates (${candidates.length})</h2>
<p>Candidates pass the publication-age, technology and freelance checks but are not included in the matches above. Matched roles and their duplicate postings are excluded. Remaining postings are grouped within and across platforms; every original link is retained. Likely groups are heuristic, not verified identical roles.</p>
${candidateRows || '<p>No candidates found.</p>'}
</section>
<script defer>${clientScript}</script>
</body></html>\n`;
}

export async function saveResults(results: ScanResults): Promise<void> {
  await writeAtomic('data/results.json', JSON.stringify(results, null, 2) + '\n');
  await writeAtomic('data/results.html', renderResults(results));
}
