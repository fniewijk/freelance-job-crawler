import type { Job, SourceSummary } from './types.js';

export function sourceHealthWarnings(summary: SourceSummary, jobs: Job[], previous?: SourceSummary): string[] {
  const warnings: string[] = [];
  if (!summary.failed && summary.fetched === 0 && previous && previous.fetched > 0 &&
    previous.querySignature === summary.querySignature) {
    warnings.push(`Returned zero usable listings; previous scan returned ${previous.fetched}. Check the source or parser.`);
  }
  const missingDates = jobs.filter(job => !Number.isFinite(new Date(job.publishedAt).getTime())).length;
  if (jobs.length && missingDates / jobs.length >= 0.2) {
    warnings.push(`${missingDates}/${jobs.length} listings lack valid publication dates; the source's date fields may have changed.`);
  }
  return warnings;
}
