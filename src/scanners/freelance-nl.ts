import { z } from 'zod';
import { DomUtils, parseDocument } from 'htmlparser2';
import type { Scanner } from '../types.js';
import { getJson, text } from './http.js';

const query = `query PublicSearch($query: SearchQueryInput!, $sortMethod: String!, $limit: Int!, $offset: Int!) {
  publicSearch(query: $query, sortMethod: $sortMethod, limit: $limit, offset: $offset) {
    results { assignment { id title description place publishAt status } }
  }
}`;

const responseSchema = z.object({
  data: z.object({
    publicSearch: z.object({
      results: z.array(z.object({
        assignment: z.object({
          id: z.number().int().positive(),
          title: z.string().min(1),
          description: z.string().nullish(),
          place: z.string().nullish(),
          publishAt: z.string().nullish(),
          status: z.string()
        })
      }))
    })
  })
});

export const freelanceNl: Scanner = {
  paginated: true,

  async fetch(source, page) {
    return getJson(new URL('https://www.freelance.nl/public-api'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        variables: {
          query: { onLocation: false, searchTags: [source.query || 'developer'] },
          sortMethod: 'newest',
          limit: 15,
          offset: (page - 1) * 15
        }
      })
    });
  },

  parse(payload) {
    if (typeof payload === 'object' && payload !== null && 'errors' in payload) {
      throw new Error('Freelance.nl returned GraphQL errors.');
    }
    return responseSchema.parse(payload).data.publicSearch.results
      .filter(({ assignment }) => assignment.status === 'PUBLISHED')
      .map(({ assignment }) => {
        const slug = `${assignment.id}-${assignment.title}`.normalize('NFKD')
          .replace(/[\u0300-\u036f]/g, '').toLowerCase()
          .replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');
        return {
          source: 'Freelance.nl',
          title: assignment.title,
          description: DomUtils.textContent(parseDocument(text(assignment.description))),
          location: assignment.place ?? undefined,
          url: `https://www.freelance.nl/opdracht/${slug}`,
          publishedAt: assignment.publishAt ?? '',
          employmentType: 'Freelance'
        };
      });
  }
};
