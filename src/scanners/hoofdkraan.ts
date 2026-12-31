import { DomUtils, parseDocument } from 'htmlparser2';
import type { Scanner } from '../types.js';
import { getHtml } from './http.js';
import {
  byClass, detailPagesSchema, expired, fetchDetails, htmlText, jobPosting, jobUrl, publicationDate
} from './html.js';

const origin = 'https://www.hoofdkraan.nl';

function status(html: string): string {
  const document = parseDocument(html);
  const label = DomUtils.findAll(element => element.name === 'span' &&
    DomUtils.textContent(element).trim() === 'Status:', document.children)[0];
  if (!label?.parent) throw new Error('Hoofdkraan job is missing its status.');
  return DomUtils.textContent(label.parent).replace(/\s+/g, ' ').trim().replace(/^Status:\s*/, '');
}

export const hoofdkraan: Scanner = {
  paginated: true,

  async fetch(source, page) {
    const urls: string[] = [];
    for (const category of source.categories ?? ['websites-en-applicaties']) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(category)) throw new Error('Invalid Hoofdkraan category.');
      const url = new URL(`/opdrachten/${category}`, origin);
      url.searchParams.set('offset', String((page - 1) * 10));
      if (source.query) url.searchParams.set('q', source.query);
      const html = await getHtml(url);
      const document = parseDocument(html);
      const cards = byClass(document.children, 'projectResult');
      if (!cards.length && !/geen opdrachten gevonden/i.test(htmlText(html))) {
        throw new Error('Hoofdkraan did not return recognizable public listings.');
      }
      urls.push(...cards.filter(card => status(DomUtils.getOuterHTML(card)) === 'Open').map(card => {
        const link = DomUtils.getElementsByTagName('a', card.children)[0];
        if (!link?.attribs.href) throw new Error('Hoofdkraan job is missing its link.');
        return jobUrl(link.attribs.href, origin, /^\/j\/[^/]+\/\d+$/);
      }));
    }
    return fetchDetails(urls);
  },

  parse(payload) {
    return detailPagesSchema.parse(payload).flatMap(({ url, html }) => {
      if (status(html) !== 'Open') return [];
      const posting = jobPosting(html, 'Hoofdkraan');
      if (expired(posting.validThrough)) return [];
      return [{
        source: 'Hoofdkraan',
        title: posting.title,
        url: jobUrl(url, origin, /^\/j\/[^/]+\/\d+$/),
        description: htmlText(posting.description),
        location: posting.jobLocation?.address?.addressLocality || undefined,
        publishedAt: publicationDate(posting.datePosted),
        closingAt: publicationDate(posting.validThrough) || undefined,
        employmentType: 'Freelance'
      }];
    });
  }
};
