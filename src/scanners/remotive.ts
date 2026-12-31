import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Scanner } from '../types.js';
import { writeAtomic } from '../storage.js';
import { getJson } from './http.js';
import { htmlText, publicationDate, validateSinglePage } from './html.js';

const responseSchema = z.object({ jobs: z.array(z.object({
  title: z.string().min(1), url: z.string().url(),
  company_name: z.string().nullish(), description: z.string().nullish(),
  publication_date: z.string().nullish(), candidate_required_location: z.string().nullish(),
  job_type: z.string().nullish()
})) });
const cacheSchema = z.object({ fetchedAt: z.number(), response: responseSchema });
const cacheAge = 6 * 60 * 60 * 1000;

export function createRemotive(cachePath = 'data/remotive-cache.json'): Scanner {
  return {
    paginated: false,
    validateSource(source) {
      validateSinglePage(source);
      if (source.query || source.queries) throw new Error('Remotive currently fetches one unfiltered feed.');
    },
    async fetch() {
      let cached: z.infer<typeof cacheSchema> | undefined;
      try {
        cached = cacheSchema.parse(JSON.parse(await readFile(cachePath, 'utf8')));
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
      const age = cached ? Date.now() - cached.fetchedAt : Infinity;
      if (cached && age >= 0 && age < cacheAge) return cached.response;
      const response = responseSchema.parse(await getJson(new URL('https://remotive.com/api/remote-jobs')));
      await writeAtomic(cachePath, JSON.stringify({ fetchedAt: Date.now(), response }) + '\n');
      return response;
    },
    parse(payload) {
      return responseSchema.parse(payload).jobs.map(job => ({
        source: 'Remotive',
        title: job.title,
        url: job.url,
        company: job.company_name ?? undefined,
        description: htmlText(job.description),
        publishedAt: publicationDate(job.publication_date),
        location: job.candidate_required_location ?? undefined,
        employmentType: job.job_type ?? undefined,
        workMode: 'remote' as const
      }));
    }
  };
}

export const remotive = createRemotive();
