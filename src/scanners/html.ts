import { setTimeout as sleep } from 'node:timers/promises';
import { DomUtils, parseDocument } from 'htmlparser2';
import { z } from 'zod';
import type { SourceConfig } from '../types.js';
import { getHtml, text } from './http.js';

export type HtmlNodes = ReturnType<typeof parseDocument>['children'];

export function byClass(nodes: HtmlNodes, name: string) {
  return DomUtils.findAll(element => (element.attribs.class ?? '').split(/\s+/).includes(name), nodes);
}

export function content(nodes: HtmlNodes, name: string): string {
  const element = byClass(nodes, name)[0];
  return element ? DomUtils.textContent(element).replace(/\s+/g, ' ').trim() : '';
}

export function htmlText(value: string | null | undefined): string {
  return DomUtils.textContent(parseDocument(text(value))).replace(/\s+/g, ' ').trim();
}

export function jobUrl(href: string, origin: string, path: RegExp): string {
  const url = new URL(href, origin);
  if (url.origin !== origin || !path.test(url.pathname)) {
    throw new Error(`Unexpected job link from ${origin}.`);
  }
  url.hash = '';
  return url.href;
}

export const detailPagesSchema = z.array(z.object({ url: z.string().url(), html: z.string() }));

export async function fetchDetails(urls: string[]): Promise<z.infer<typeof detailPagesSchema>> {
  const details: z.infer<typeof detailPagesSchema> = [];
  for (const url of new Set(urls)) {
    if (details.length) await sleep(1000);
    details.push({ url, html: await getHtml(new URL(url)) });
  }
  return details;
}

export function validateSinglePage(source: SourceConfig): void {
  if ((source.pages ?? 1) !== 1) throw new Error(`${source.type} currently supports only one page.`);
}

export function publicationDate(value: string | null | undefined): string {
  if (!value) return '';
  const normalized = value.replace(/^(\d{4})\/(\d{2})\/(\d{2})/, '$1-$2-$3');
  if (!/^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(normalized)) return '';
  const date = normalized.slice(0, 10);
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return '';
  // Unzoned source times stay calendar dates instead of inheriting the scanner's timezone.
  return /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized) ? normalized : date;
}

const postingSchema = z.object({
  title: z.string().min(1),
  description: z.string().nullish(),
  datePosted: z.string().nullish(),
  validThrough: z.string().nullish(),
  employmentType: z.union([z.string(), z.array(z.string())]).nullish(),
  hiringOrganization: z.object({ name: z.string().nullish() }).nullish(),
  jobLocation: z.object({
    address: z.object({ addressLocality: z.string().nullish() }).nullish()
  }).nullish()
});

function findPosting(value: unknown): unknown {
  if (Array.isArray(value)) {
    for (const item of value) {
      const posting = findPosting(item);
      if (posting) return posting;
    }
  } else if (value && typeof value === 'object') {
    if ('@type' in value && (value['@type'] === 'JobPosting' ||
      Array.isArray(value['@type']) && value['@type'].includes('JobPosting'))) return value;
    if ('@graph' in value) return findPosting(value['@graph']);
  }
  return undefined;
}

export function jobPosting(html: string, source: string): z.infer<typeof postingSchema> {
  const document = parseDocument(html);
  const scripts = DomUtils.findAll(element =>
    element.name === 'script' && element.attribs.type === 'application/ld+json', document.children);
  for (const script of scripts) {
    // Hoofdkraan embeds literal line breaks inside its JSON description strings.
    const posting = findPosting(JSON.parse(DomUtils.textContent(script).replace(/[\r\n\t]/g, ' ')));
    if (posting) return postingSchema.parse(posting);
  }
  throw new Error(`${source} did not return recognizable JobPosting data.`);
}

export function expired(value: string | null | undefined): boolean {
  const date = publicationDate(value);
  if (!date) return false;
  return Date.parse(date.length === 10 ? `${date}T23:59:59.999Z` : date) < Date.now();
}
