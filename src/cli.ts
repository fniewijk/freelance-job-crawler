import { loadConfig } from './config.js';
import { scanSource } from './scanners/index.js';
import { createGeocoder } from './geocode.js';
import { isCandidate, rankJob, validCoordinates } from './match.js';
import { saveResults } from './results.js';
import type { Coordinates, Job, RankedJob } from './types.js';

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main(args: string[]): Promise<void> {
  if (args.includes('--help')) {
    console.log('Usage: npm run scan -- [--config config.json]\nPrints matching freelance jobs as JSON.');
    return;
  }
  if (args.length && (args.length !== 2 || args[0] !== '--config')) {
    throw new Error('Usage: npm run scan -- [--config config.json]');
  }
  const config = await loadConfig(args[1]);
  const geocode = createGeocoder(config.geocoding);
  const results: RankedJob[] = [];
  const seen = new Set<string>();
  const failures: string[] = [];
  const scans = await Promise.allSettled(config.sources.map(source => scanSource(source)));
  for (const [index, scan] of scans.entries()) {
    const source = config.sources[index];
    if (scan.status === 'rejected') {
      console.error(`${source.type}: ${message(scan.reason)}`);
      failures.push(source.type);
      continue;
    }
    const jobs: Job[] = scan.value;
    for (const job of jobs) {
      if (!isCandidate(job, config) || seen.has(job.url)) continue;
      let coordinates: Coordinates | null | undefined = job.coordinates;
      if (!validCoordinates(coordinates)) {
        try {
          coordinates = await geocode(job.location);
        } catch (error) {
          console.error(`${source.type}: ${message(error)}`);
          failures.push(source.type);
          break;
        }
      }
      const result = rankJob(job, coordinates, config);
      if (result) {
        results.push(result);
        seen.add(job.url);
      }
    }
  }
  results.sort((a, b) => b.score - a.score ||
    new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  await saveResults({ scannedAt: new Date().toISOString(), failures, jobs: results });
  console.log(JSON.stringify(results, null, 2));
  if (failures.length) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(message(error));
  process.exitCode = 1;
});
