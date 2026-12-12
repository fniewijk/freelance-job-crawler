import { z } from 'zod';
import type { Scanner } from '../types.js';
import { getJson, text } from './http.js';

const responseSchema = z.object({ data: z.array(z.object({
  title: z.string(), company_name: z.string().nullish(), url: z.string(),
  location: z.string().nullish(),
  remote: z.boolean().optional(),
  created_at: z.union([z.number(), z.string().regex(/^\d+$/)]),
  description: z.string().nullish(), job_types: z.array(z.string()).nullish()
})) });

export const arbeitnow: Scanner = {
  paginated: true,

  async fetch(_source, page) {
    const url = new URL('https://www.arbeitnow.com/api/job-board-api');
    url.searchParams.set('page', String(page));
    return getJson(url);
  },

  parse(payload) {
    const data = responseSchema.parse(payload).data;
    return data.map(job => ({
      source: 'Arbeitnow',
      title: job.title,
      company: job.company_name ?? undefined,
      url: job.url,
      location: job.location ?? undefined,
      publishedAt: Number(job.created_at) * 1000,
      description: text(job.description),
      employmentType: (job.job_types ?? []).join(' '),
      workMode: job.remote ? 'remote' as const : undefined
    }));
  }
};

export const arbeitnowNl: Scanner = {
  ...arbeitnow,
  async fetch(_source, page) {
    const url = new URL('https://www.arbeitnow.nl/api/job-board-api');
    url.searchParams.set('page', String(page));
    return getJson(url);
  },
  parse(payload) {
    return arbeitnow.parse(payload).map(job => ({ ...job, source: 'Arbeitnow.nl' }));
  }
};
