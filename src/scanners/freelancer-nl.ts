import { DomUtils, parseDocument } from 'htmlparser2';
import type { Scanner } from '../types.js';
import { getHtml } from './http.js';
import {
  byClass, content, detailPagesSchema, expired, fetchDetails, htmlText, jobUrl, publicationDate
} from './html.js';

const origin = 'https://freelancer.nl';

export const freelancerNl: Scanner = {
  paginated: true,

  async fetch(source, page) {
    const url = new URL('/opdrachten', origin);
    url.searchParams.set('page', String(page));
    if (source.query) url.searchParams.set('q', source.query);
    const document = parseDocument(await getHtml(url));
    if (!byClass(document.children, 'list-results').length) {
      throw new Error('Freelancer.nl did not return recognizable public listings.');
    }
    const links = DomUtils.findAll(element => element.name === 'a' &&
      /Bekijk en Reageer/i.test(DomUtils.textContent(element)), document.children);
    return fetchDetails(links.map(link =>
      jobUrl(link.attribs.href, origin, /^\/opdrachten\/.+/)));
  },

  parse(payload) {
    return detailPagesSchema.parse(payload).flatMap(({ url, html }) => {
      const document = parseDocument(html);
      const posting = DomUtils.findAll(element =>
        /schema\.org\/JobPosting$/.test(element.attribs.itemtype ?? ''), document.children)[0];
      if (!posting) throw new Error('Freelancer.nl did not return recognizable JobPosting data.');
      const property = (name: string): string => {
        const element = DomUtils.findAll(element =>
          (element.attribs.itemprop ?? '').split(/\s+/).includes(name), posting.children)[0];
        return element ? element.attribs.content ?? element.attribs.datetime ??
          DomUtils.textContent(element).replace(/\s+/g, ' ').trim() : '';
      };
      const title = property('title');
      if (!title) throw new Error('Freelancer.nl job is missing its title.');
      const detailValue = (name: string): string => {
        const detail = byClass(posting.children, 'detail').find(element =>
          content(element.children, 'label') === name);
        return detail ? content(detail.children, 'value') : '';
      };
      const status = detailValue('Status');
      if (!status) throw new Error('Freelancer.nl job is missing its status.');
      if (status !== 'Open' || expired(property('validThrough'))) return [];
      const description = DomUtils.findAll(element =>
        element.attribs.itemprop === 'description', posting.children)[0];
      return [{
        source: 'Freelancer.nl',
        title,
        url: jobUrl(url, origin, /^\/opdrachten\/.+/),
        publishedAt: publicationDate(property('datePosted')),
        closingAt: publicationDate(property('validThrough')) || undefined,
        location: detailValue('Locatie') || undefined,
        description: description ? htmlText(DomUtils.getInnerHTML(description)) : '',
        employmentType: property('employmentType')
      }];
    });
  }
};
