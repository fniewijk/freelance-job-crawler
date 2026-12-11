import type { Env, Job, Scanner, SourceConfig } from '../types.js';
import { arbeitnow } from './arbeitnow.js';
import { adzuna } from './adzuna.js';
import { jsonFile } from './json.js';

/** Register new websites here; enable them through the `sources` list in the configuration. */
export const scanners: Record<string, Scanner> = {
  arbeitnow,
  adzuna,
  json: jsonFile
};

export async function scanSource(source: SourceConfig, env: Env = process.env): Promise<Job[]> {
  if (!Object.hasOwn(scanners, source.type)) throw new Error(`Unknown source type "${source.type}".`);
  const scanner = scanners[source.type];
  const pages = scanner.paginated ? source.pages ?? 1 : 1;
  const jobs: Job[] = [];
  for (let page = 1; page <= pages; page++) {
    jobs.push(...scanner.parse(await scanner.fetch(source, page, env)));
  }
  return jobs;
}
