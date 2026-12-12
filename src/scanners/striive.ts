import { z } from 'zod';
import type { Scanner } from '../types.js';
import { getJson } from './http.js';
import { expired, htmlText, publicationDate, validateSinglePage } from './html.js';

const responseSchema = z.object({
  total: z.number().int().nonnegative(),
  data: z.array(z.object({
    id: z.string().uuid(),
    title: z.string().min(1),
    content: z.string().nullish(),
    location: z.string().nullish(),
    clientName: z.string().nullish(),
    publishedDate: z.string().nullish(),
    updatedAt: z.string().nullish(),
    closingDateClient: z.string().nullish(),
    status: z.number().int(),
    jobStatus: z.number().int(),
    permanentJob: z.boolean()
  }))
});

export const striive: Scanner = {
  paginated: false,
  validateSource: validateSinglePage,

  async fetch(source) {
    const url = new URL('https://striive-cms.codebridge.nl/api/jobs');
    url.searchParams.set('open', 'true');
    if (source.query) url.searchParams.set('query', source.query);
    return getJson(url);
  },

  parse(payload) {
    return responseSchema.parse(payload).data
      .filter(listing => listing.status === 2 && listing.jobStatus === 2 &&
        !listing.permanentJob && !expired(listing.closingDateClient))
      .map(listing => ({
        source: 'Striive',
        title: listing.title,
        url: `https://striive.com/nl/opdrachten?id=${listing.id}`,
        description: htmlText(listing.content),
        company: listing.clientName ?? undefined,
        location: listing.location ?? undefined,
        publishedAt: publicationDate(listing.publishedDate),
        updatedAt: publicationDate(listing.updatedAt) || undefined,
        closingAt: publicationDate(listing.closingDateClient) || undefined
      }));
  }
};
