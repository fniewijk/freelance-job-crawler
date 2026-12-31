import { DomUtils, parseDocument } from 'htmlparser2';
import type { Scanner } from '../types.js';
import { getHtml } from './http.js';
import { detailPagesSchema, expired, fetchDetails, htmlText, jobUrl, publicationDate } from './html.js';

const origin = 'https://www.twine.net';

export const twine: Scanner = {
  paginated: true,
  validateSource(source) {
    if (source.query || source.queries) throw new Error('Twine supports categories, not search queries.');
  },
  async fetch(source, page) {
    const urls: string[] = [];
    for (const category of source.categories ?? ['graphic-designers', 'motion-graphic-designers']) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(category)) throw new Error('Invalid Twine category.');
      const url = new URL(`/jobs/${category}`, origin);
      url.searchParams.set('page', String(page));
      const document = parseDocument(await getHtml(url));
      const sections = DomUtils.findAll(element => element.attribs['data-testid'] === 'jobs-day', document.children);
      if (!sections.length && !/no jobs here yet/i.test(DomUtils.textContent(document))) {
        throw new Error('Twine did not return recognizable public listings.');
      }
      for (const section of sections) {
        const links = DomUtils.findAll(element => element.name === 'a' &&
          /^\/projects\//.test(element.attribs.href ?? ''), section.children);
        urls.push(...links.map(link => jobUrl(link.attribs.href, origin, /^\/projects\/[^/]+$/)));
      }
    }
    return fetchDetails(urls);
  },
  parse(payload) {
    return detailPagesSchema.parse(payload).flatMap(({ url, html }) => {
      const document = parseDocument(html);
      const posting = DomUtils.findAll(element =>
        /schema\.org\/JobPosting$/.test(element.attribs.itemtype ?? ''), document.children)[0];
      if (!posting) throw new Error('Twine did not return recognizable JobPosting data.');
      const properties = (name: string) => DomUtils.findAll(element =>
        (element.attribs.itemprop ?? '').split(/\s+/).includes(name), posting.children);
      const value = (name: string) => {
        const element = properties(name)[0];
        return element ? element.attribs.content ?? DomUtils.textContent(element).trim() : '';
      };
      const heading = DomUtils.findAll(element => element.name === 'h1', posting.children)[0];
      const title = heading?.attribs.title || (heading ? DomUtils.textContent(heading).trim() : '') || value('title');
      if (!title) throw new Error('Twine job is missing its title.');
      if (expired(value('validThrough'))) return [];
      const requirements = properties('applicantLocationRequirements');
      const netherlands = requirements.some(item => DomUtils.findAll(element =>
        element.attribs.itemprop === 'name' &&
        /^(netherlands|nederland)$/i.test(element.attribs.content ?? DomUtils.textContent(element).trim()),
      item.children).length > 0);
      const remote = value('jobLocationType') === 'TELECOMMUTE';
      const description = properties('description')[0];
      return [{
        source: 'Twine',
        title,
        url: jobUrl(url, origin, /^\/projects\/[^/]+$/),
        publishedAt: publicationDate(value('datePosted')),
        closingAt: publicationDate(value('validThrough')) || undefined,
        description: description ? htmlText(DomUtils.getInnerHTML(description)) : '',
        employmentType: value('employmentType'),
        location: value('addressLocality') || undefined,
        workMode: remote ? 'remote' as const : undefined,
        remoteCountries: remote && netherlands ? ['NL'] : undefined
      }];
    });
  }
};
