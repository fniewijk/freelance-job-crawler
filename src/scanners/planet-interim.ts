import { DomUtils, parseDocument } from 'htmlparser2';
import type { Scanner } from '../types.js';
import { getHtml } from './http.js';
import {
  byClass, detailPagesSchema, expired, fetchDetails, htmlText, jobPosting, jobUrl,
  publicationDate, validateSinglePage
} from './html.js';

const origin = 'https://planetinterim.nl';
const detailPath = /^\/[^/]+\/\d+\/p13\/default\.html$/;

export const planetInterim: Scanner = {
  paginated: false,
  validateSource: validateSinglePage,

  async fetch(source) {
    const document = parseDocument(await getHtml(new URL('/opdrachten', origin)));
    const cards = byClass(document.children, 'pi-card');
    if (!cards.length) throw new Error('Planet Interim did not return recognizable public listings.');
    const urls = cards.filter(card => !source.query ||
      DomUtils.textContent(card).toLowerCase().includes(source.query.toLowerCase())).map(card => {
      const link = DomUtils.getElementsByTagName('a', card.children)[0];
      if (!link?.attribs.href) throw new Error('Planet Interim job is missing its link.');
      return jobUrl(link.attribs.href, origin, detailPath);
    });
    return fetchDetails(urls);
  },

  parse(payload) {
    return detailPagesSchema.parse(payload).flatMap(({ url, html }) => {
      const posting = jobPosting(html, 'Planet Interim');
      if (/\(detach\.\)/i.test(posting.title) || expired(posting.validThrough)) return [];
      return [{
        source: 'Planet Interim',
        title: posting.title,
        url: jobUrl(url, origin, detailPath),
        publishedAt: publicationDate(posting.datePosted),
        closingAt: publicationDate(posting.validThrough) || undefined,
        description: htmlText(posting.description),
        location: posting.jobLocation?.address?.addressLocality || undefined,
        employmentType: Array.isArray(posting.employmentType)
          ? posting.employmentType.join(' ') : posting.employmentType ?? undefined
      }];
    });
  }
};
