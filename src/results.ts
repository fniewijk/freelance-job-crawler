import type { RankedJob } from './types.js';
import { writeAtomic } from './storage.js';

export interface ScanResults {
  scannedAt: string;
  failures: string[];
  jobs: RankedJob[];
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char] ?? char);
}

export function renderResults(results: ScanResults): string {
  const rows = results.jobs.map(job => `<article>
    <h2><a href="${escapeHtml(job.url)}" rel="noopener noreferrer">${escapeHtml(job.title)}</a></h2>
    <p>${escapeHtml(job.company)} · ${escapeHtml(job.location)} · ${escapeHtml(job.source)}</p>
    <p><strong>${job.score}/100 (${job.bin})</strong> · ${job.distanceKm} km · ${escapeHtml(job.publishedAt)}</p>
    <p>${escapeHtml(job.description)}</p>
  </article>`).join('\n');
  const status = results.failures.length
    ? `Incomplete scan. Failed sources: ${results.failures.join(', ')}.`
    : 'Scan complete.';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Freelance jobs</title><style>
body{font:16px/1.5 system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;color:#17233b;background:#f5f7fb}
article{background:white;border:1px solid #dce2ed;border-radius:8px;padding:1rem;margin:1rem 0;overflow-wrap:anywhere}
h2{font-size:1.2rem;margin:.2rem 0} a{color:#154da0} p{margin:.5rem 0;white-space:pre-wrap}
</style></head><body><h1>Freelance jobs</h1>
<p>${escapeHtml(status)} Scanned ${escapeHtml(results.scannedAt)} · ${results.jobs.length} results.</p>
${rows || '<p>No matching jobs found.</p>'}
</body></html>\n`;
}

export async function saveResults(results: ScanResults): Promise<void> {
  await writeAtomic('data/results.json', JSON.stringify(results, null, 2) + '\n');
  await writeAtomic('data/results.html', renderResults(results));
}
