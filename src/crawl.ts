import { assessJob, locationRejections, rankJob, validCoordinates } from './match.js';
import { deduplicateJobs, unmatchedCandidates } from './deduplicate.js';
import { createLocationResolver } from './geocode.js';
import { sourceHealthWarnings } from './health.js';
import { collectSource, sourceMetadata, sourceQueries } from './scanners/index.js';
import type { LocationResolver } from './geocode.js';
import type { Config, Env, Job, LocationInfo, RankedJob, RejectedJob, ScanResults, SourceSummary } from './types.js';

interface CrawlOptions {
  env?: Env;
  previous?: Pick<ScanResults, 'sources'>;
  resolveLocation?: LocationResolver;
  onProgress?: (label: string, completed: number, total: number) => void;
  onError?: (message: string) => void;
  now?: number;
}

export async function crawl(config: Config, options: CrawlOptions = {}): Promise<ScanResults> {
  const now = options.now ?? Date.now();
  const resolve = options.resolveLocation ?? createLocationResolver(config.geocoding);
  const locations = new Map<string, Promise<LocationInfo | null>>();
  const totalQueries = config.sources.reduce((total, source) => total + sourceQueries(source).length, 0);
  let completedQueries = 0;
  options.onProgress?.('Fetching sources', 0, totalQueries);
  const scans = await Promise.all(config.sources.map(source =>
    collectSource(source, options.env, event => {
      options.onProgress?.(`${event.skipped ? 'Skipped' : 'Fetched'} ${event.source}${event.query ? `: ${event.query}` : ''}`,
        ++completedQueries, totalQueries);
    })));
  const summaries: SourceSummary[] = [];
  const failures = new Set<string>();
  const matches: RankedJob[] = [];
  const candidates: Job[] = [];
  const rejections: RejectedJob[] = [];
  const allJobs = scans.reduce((total, scan) => total + scan.jobs.length, 0);
  let processed = 0;
  options.onProgress?.('Evaluating listings', 0, allJobs);
  for (const [index, scan] of scans.entries()) {
    const source = config.sources[index];
    const metadata = sourceMetadata[source.type];
    const rejectionCounts: SourceSummary['rejectionCounts'] = {};
    const sourceWarnings: string[] = [];
    const summary: SourceSummary = {
      source: source.type, name: metadata?.name, url: metadata?.url,
      fetched: scan.jobs.length, candidates: 0, matched: 0, failed: scan.errors.length > 0,
      queries: sourceQueries(source).length,
      querySignature: JSON.stringify({ queries: sourceQueries(source), pages: source.pages ?? 1,
        ...(source.categories ? { categories: source.categories } : {}) }),
      rejectionCounts, duplicates: 0, warnings: sourceWarnings
    };
    summaries.push(summary);
    if (scan.errors.length) failures.add(source.type);
    for (const error of scan.errors) options.onError?.(error);
    const tagged = scan.jobs.map(job => ({ ...job, sourceKey: source.type }));
    summary.duplicates = tagged.length - deduplicateJobs(tagged).length;
    for (const raw of tagged) {
      const assessment = assessJob(raw, config, now);
      let job = assessment.job;
      const reasons = assessment.reasons;
      if (!reasons.length) {
        summary.candidates++;
        let location: LocationInfo | null = null;
        const remote = config.includeRemoteNetherlands && job.evidence?.remoteNetherlands;
        if (validCoordinates(job.coordinates)) {
          location = {
            ...job.coordinates, confidence: 'source', label: job.location, countryCode: job.countryCode
          };
        } else if (!remote) {
          try {
            const key = (job.location ?? '').trim().toLowerCase();
            let lookup = locations.get(key);
            if (!lookup) {
              lookup = resolve(job.location);
              locations.set(key, lookup);
            }
            location = await lookup;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const warning = `Location ${job.location || '(missing)'}: ${message}`;
            if (!sourceWarnings.includes(warning)) options.onError?.(`${source.type}: ${warning}`);
            sourceWarnings.push(warning);
            failures.add(source.type);
            summary.failed = true;
            reasons.push('geocoding-error');
          }
        }
        if (job.evidence) {
          job = { ...job, evidence: { ...job.evidence, location: location ?? undefined } };
        }
        candidates.push(job);
        if (!reasons.length) reasons.push(...locationRejections(job, location, config));
        if (!reasons.length) {
          const ranked = rankJob(job, location, config);
          if (ranked) matches.push(ranked);
          else throw new Error(`Eligible listing could not be ranked: ${job.url}`);
        }
      }
      if (reasons.length) {
        rejections.push({ job, reasons });
        for (const reason of reasons) {
          rejectionCounts[reason] = (rejectionCounts[reason] ?? 0) + 1;
        }
      }
      options.onProgress?.(`Evaluating ${source.type}`, ++processed, allJobs);
    }
    summary.warnings = [...new Set([
      ...sourceWarnings,
      ...scan.errors,
      ...sourceHealthWarnings(summary, tagged,
        options.previous?.sources?.find(previous => previous.source === source.type))
    ])];
  }
  options.onProgress?.('Grouping duplicate listings', 0, 1);
  matches.sort((a, b) => b.score - a.score ||
    new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  const jobs = deduplicateJobs(matches);
  for (const summary of summaries) {
    summary.matched = jobs.filter(job => matches.some(match => match.sourceKey === summary.source &&
      (match.url === job.url || job.originals?.some(link => link.url === match.url)))).length;
  }
  const rejectedGroups = deduplicateJobs(rejections.map(rejection => rejection.job));
  options.onProgress?.('Grouping duplicate listings', 1, 1);
  return {
    scannedAt: new Date(now).toISOString(), failures: [...failures], jobs,
    candidates: unmatchedCandidates(candidates, jobs), sources: summaries,
    rejections: rejectedGroups.map(job => ({
      job, reasons: [...new Set(rejections.filter(rejection =>
        job.originals?.some(link => link.url === rejection.job.url && link.sourceKey === rejection.job.sourceKey))
        .flatMap(rejection => rejection.reasons))]
    })),
    warnings: summaries.flatMap(summary =>
      (summary.warnings ?? []).map(warning => `${summary.name ?? summary.source}: ${warning}`)),
    settings: {
      origin: config.origin.name ?? `${config.origin.latitude}, ${config.origin.longitude}`,
      maxAgeDays: config.maxAgeDays,
      maxDistanceKm: config.maxDistanceKm, includeRemoteNetherlands: config.includeRemoteNetherlands
    }
  };
}
