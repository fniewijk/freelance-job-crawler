import type { Env, Job, Scanner, SourceConfig } from '../types.js';
import { arbeitnow, arbeitnowNl } from './arbeitnow.js';
import { adzuna } from './adzuna.js';
import { jsonFile } from './json.js';
import { freelanceNl } from './freelance-nl.js';
import { linkedin } from './linkedin.js';
import { freep } from './freep.js';
import { freelancerNl } from './freelancer-nl.js';
import { hoofdkraan } from './hoofdkraan.js';
import { striive } from './striive.js';
import { planetInterim } from './planet-interim.js';
import { HttpRequestError } from './http.js';
import { twine } from './twine.js';
import { remotive } from './remotive.js';

/** Register new websites here; enable them through the `sources` list in the configuration. */
export const scanners: Record<string, Scanner> = {
  arbeitnow,
  'arbeitnow-nl': arbeitnowNl,
  adzuna,
  'freelance-nl': freelanceNl,
  linkedin,
  freep,
  'freelancer-nl': freelancerNl,
  hoofdkraan,
  striive,
  'planet-interim': planetInterim,
  twine,
  remotive,
  json: jsonFile
};

export const sourceMetadata: Record<string, {
  name: string; url?: string; searchable?: boolean; categories?: boolean;
}> = {
  arbeitnow: { name: 'Arbeitnow', url: 'https://www.arbeitnow.com' },
  'arbeitnow-nl': { name: 'Arbeitnow.nl', url: 'https://www.arbeitnow.nl' },
  adzuna: { name: 'Adzuna', url: 'https://www.adzuna.nl', searchable: true },
  'freelance-nl': { name: 'Freelance.nl', url: 'https://www.freelance.nl/opdrachten', searchable: true },
  linkedin: { name: 'LinkedIn', url: 'https://www.linkedin.com/jobs/', searchable: true },
  freep: { name: 'Freep', url: 'https://www.freep.nl/opdrachten', searchable: true },
  'freelancer-nl': { name: 'Freelancer.nl', url: 'https://freelancer.nl/opdrachten', searchable: true },
  hoofdkraan: { name: 'Hoofdkraan', url: 'https://www.hoofdkraan.nl/opdrachten', searchable: true, categories: true },
  striive: { name: 'Striive', url: 'https://striive.com/nl/opdrachten', searchable: true },
  'planet-interim': { name: 'Planet Interim', url: 'https://planetinterim.nl/opdrachten', searchable: true },
  twine: { name: 'Twine', url: 'https://www.twine.net/jobs', categories: true },
  remotive: { name: 'Remotive', url: 'https://remotive.com' },
  json: { name: 'JSON import' }
};

export function sourceQueries(source: SourceConfig): (string | undefined)[] {
  const queries = source.queries ?? (source.query ? [source.query] : []);
  return queries.length ? queries.map(query => query.trim()).filter((query, index, values) =>
    values.findIndex(value => value.toLowerCase() === query.toLowerCase()) === index) : [undefined];
}

function scannerFor(source: SourceConfig): Scanner {
  if (!Object.hasOwn(scanners, source.type)) throw new Error(`Unknown source type "${source.type}".`);
  const scanner = scanners[source.type];
  scanner.validateSource?.(source);
  return scanner;
}

export async function scanSource(source: SourceConfig, env: Env = process.env): Promise<Job[]> {
  const scanner = scannerFor(source);
  const pages = scanner.paginated ? source.pages ?? 1 : 1;
  const jobs: Job[] = [];
  for (const query of sourceQueries(source)) {
    for (let page = 1; page <= pages; page++) {
      jobs.push(...scanner.parse(await scanner.fetch({ ...source, queries: undefined, query }, page, env)));
    }
  }
  return jobs;
}

export interface SourceProgress {
  source: string;
  query?: string;
  skipped?: boolean;
}

export async function collectSource(
  source: SourceConfig, env: Env = process.env, onProgress?: (event: SourceProgress) => void
): Promise<{ jobs: Job[]; errors: string[] }> {
  const scanner = scannerFor(source);
  const pages = scanner.paginated ? source.pages ?? 1 : 1;
  const jobs: Job[] = [];
  const errors: string[] = [];
  const queries = sourceQueries(source);
  for (const [index, query] of queries.entries()) {
    let rateLimited = false;
    try {
      for (let page = 1; page <= pages; page++) {
        jobs.push(...scanner.parse(await scanner.fetch({ ...source, queries: undefined, query }, page, env)));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${source.type}${query ? ` [${query}]` : ''}: ${message}`);
      rateLimited = !!scanner.stopOnRateLimit && error instanceof HttpRequestError && error.status === 429;
    } finally {
      onProgress?.({ source: source.type, query });
    }
    if (rateLimited) {
      const remaining = queries.slice(index + 1);
      if (remaining.length) errors.push(`${source.type}: skipped ${remaining.length} remaining searches after rate limiting; try again later.`);
      for (const skipped of remaining) onProgress?.({ source: source.type, query: skipped, skipped: true });
      break;
    }
  }
  return { jobs, errors };
}
