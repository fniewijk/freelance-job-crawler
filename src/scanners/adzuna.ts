import { z } from 'zod';
import type { Scanner } from '../types.js';
import { getJson, text } from './http.js';

const responseSchema = z.object({ results: z.array(z.object({
  title: z.string(), company: z.object({ display_name: z.string().nullish() }).nullish(),
  redirect_url: z.string(), location: z.object({ display_name: z.string().nullish() }).nullish(),
  created: z.string(), description: z.string().nullish(), contract_type: z.string().nullish()
})) });

export const adzuna: Scanner = {
  paginated: true,

  async fetch(source, page, env) {
    if (!env.ADZUNA_APP_ID || !env.ADZUNA_APP_KEY) {
      throw new Error('Adzuna requires ADZUNA_APP_ID and ADZUNA_APP_KEY.');
    }
    const url = new URL(`https://api.adzuna.com/v1/api/jobs/nl/search/${page}`);
    url.searchParams.set('app_id', env.ADZUNA_APP_ID);
    url.searchParams.set('app_key', env.ADZUNA_APP_KEY);
    url.searchParams.set('what', source.query || 'freelance developer');
    url.searchParams.set('results_per_page', '50');
    return getJson(url);
  },

  parse(payload) {
    const results = responseSchema.parse(payload).results;
    return results.map(job => ({
      source: 'Adzuna',
      title: job.title,
      company: job.company?.display_name ?? undefined,
      url: job.redirect_url,
      location: job.location?.display_name ?? undefined,
      publishedAt: job.created,
      description: text(job.description),
      employmentType: job.contract_type ?? undefined
    }));
  }
};
