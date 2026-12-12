import { DomUtils, parseDocument } from 'htmlparser2';
import type { Job, Scanner } from '../types.js';
import { getHtml } from './http.js';
import { byClass, content } from './html.js';

export const linkedin: Scanner = {
  paginated: true,
  stopOnRateLimit: true,

  async fetch(source, page) {
    const url = new URL('https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search');
    url.searchParams.set('keywords', source.query || 'freelance developer');
    url.searchParams.set('location', 'Netherlands');
    url.searchParams.set('start', String((page - 1) * 10));
    url.searchParams.set('sortBy', 'DD');
    return getHtml(url, { minIntervalMs: 5000, rateLimitRetryMs: 30000, maxRetryMs: 120000 });
  },

  parse(payload): Job[] {
    if (typeof payload !== 'string') throw new Error('Expected LinkedIn listing HTML.');
    const document = parseDocument(payload);
    const cards = byClass(document.children, 'job-search-card');
    if (!cards.length && DomUtils.textContent(document).trim()) {
      throw new Error('LinkedIn did not return recognizable public job cards.');
    }
    return cards.map(card => {
      const title = content(card.children, 'base-search-card__title');
      const href = byClass(card.children, 'base-card__full-link')[0]?.attribs.href;
      if (!title || !href) throw new Error('LinkedIn job card is missing a title or link.');
      const url = new URL(href);
      if (!/(^|\.)linkedin\.com$/.test(url.hostname) || !url.pathname.startsWith('/jobs/view/')) {
        throw new Error('Unexpected LinkedIn job link.');
      }
      url.search = '';
      url.hash = '';
      const time = DomUtils.getElementsByTagName('time', card.children)[0];
      return {
        source: 'LinkedIn',
        title,
        company: content(card.children, 'base-search-card__subtitle'),
        location: content(card.children, 'job-search-card__location'),
        url: url.href,
        publishedAt: time?.attribs.datetime ?? ''
      };
    });
  }
};
