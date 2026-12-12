import { z } from 'zod';
import { setTimeout as sleep } from 'node:timers/promises';
import { DomUtils, parseDocument } from 'htmlparser2';
import type { Scanner } from '../types.js';
import { getJson, text } from './http.js';

const listingSchema = z.object({
  slug: z.string().min(1),
  title: z.string(),
  deta: z.boolean()
});

const detailSchema = listingSchema.extend({
  status: z.string(),
  created_date: z.string().nullish(),
  closing_date: z.string().nullish(),
  location_name: z.string().nullish(),
  company_name: z.string().nullish(),
  content: z.string().nullish()
});

export const freep: Scanner = {
  paginated: true,

  async fetch(source, page) {
    const listings = z.array(listingSchema).parse(await getJson(new URL('https://api.freep.nl/v1/assignments')));
    const query = (source.query || 'developer').toLowerCase();
    const selected = listings.filter(listing => !listing.deta && listing.title.toLowerCase().includes(query))
      .slice((page - 1) * 15, page * 15);
    const details: unknown[] = [];
    for (const listing of selected) {
      if (details.length) await sleep(1000);
      details.push(await getJson(new URL(`https://api.freep.nl/v1/assignment/${encodeURIComponent(listing.slug)}/`)));
    }
    return details;
  },

  parse(payload) {
    return z.array(detailSchema).parse(payload)
      .filter(listing => !listing.deta && listing.status === 'open')
      .map(listing => ({
        source: 'Freep',
        title: listing.title,
        company: listing.company_name ?? undefined,
        location: listing.location_name ?? undefined,
        url: `https://www.freep.nl/opdracht/${encodeURIComponent(listing.slug)}`,
        description: DomUtils.textContent(parseDocument(text(listing.content))),
        publishedAt: listing.created_date ?? '',
        closingAt: listing.closing_date ?? undefined,
        employmentType: 'Freelance'
      }));
  }
};
