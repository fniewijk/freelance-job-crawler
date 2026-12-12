import type { Job, OriginalJobLink } from './types.js';

export function canonicalUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key) || /^(fbclid|gclid)$/i.test(key) ||
      /(^|\.)linkedin\.com$/i.test(url.hostname) && /^(trackingId|refId|trk)$/i.test(key)) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  return url.href;
}

function normalize(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function titleTokens(title: string): Set<string> {
  return new Set(normalize(title.replace(/\bfull[\s-]*stack\b/ig, 'fullstack')
    .replace(/\bengineer\b/ig, 'developer'))
    .split(' ').filter(term => !['freelance', 'zzp', 'contract', 'm', 'w', 'd', 'f', 'x'].includes(term)));
}

function similarTitles(a: string, b: string): boolean {
  const left = titleTokens(a);
  const right = titleTokens(b);
  for (const term of ['senior', 'junior', 'medior', 'lead', 'frontend', 'backend']) {
    if (left.has(term) !== right.has(term)) return false;
  }
  const common = [...left].filter(term => right.has(term)).length;
  const similarity = common / new Set([...left, ...right]).size;
  return common >= 2 && (similarity >= 0.8 || common >= 3 && similarity >= 0.75);
}

function roleKey(job: Job): string | undefined {
  const company = normalize(job.company || '');
  const location = normalize(job.evidence?.location?.city || job.location || '');
  return company && location
    ? JSON.stringify([company, location, job.evidence?.workMode ?? job.workMode ?? 'unknown'])
    : undefined;
}

function originals(job: Job): OriginalJobLink[] {
  const own = {
    url: job.url, source: job.source, sourceKey: job.sourceKey,
    title: job.title, publishedAt: job.publishedAt
  };
  if (!job.originals?.length) return [own];
  return job.originals.some(link => link.url === job.url) ? job.originals : [own, ...job.originals];
}

export function deduplicateJobs<T extends Job>(jobs: T[]): T[] {
  const groups: T[] = [];
  const byUrl = new Map<string, T>();
  const byRole = new Map<string, T[]>();
  for (const job of jobs) {
    const links = originals(job);
    const urls = links.map(link => canonicalUrl(link.url));
    const key = roleKey(job);
    let group = urls.map(url => byUrl.get(url)).find(candidate => candidate !== undefined);
    const exact = !!group;
    group ??= key ? byRole.get(key)?.find(candidate => similarTitles(candidate.title, job.title)) : undefined;
    if (!group) {
      group = { ...job, originals: [...links], duplicateCount: job.duplicateCount ?? 0 };
      groups.push(group);
    } else {
      group.duplicateKind = group.duplicateKind === 'likely' || !exact ? 'likely' : 'url';
      group.duplicateCount = (group.duplicateCount ?? 0) + (job.duplicateCount ?? 0) + 1;
      const seen = new Set<string>();
      group.originals = [...originals(group), ...links].filter(link => {
        const identity = JSON.stringify([link.url, link.sourceKey, link.source]);
        if (seen.has(identity)) return false;
        seen.add(identity);
        return true;
      });
    }
    for (const url of urls) byUrl.set(url, group);
    if (key) {
      const bucket = byRole.get(key) ?? [];
      if (!bucket.includes(group)) bucket.push(group);
      byRole.set(key, bucket);
    }
  }
  return groups;
}

export function unmatchedCandidates(candidates: Job[], matches: Job[]): Job[] {
  const matchedUrls = new Set(matches.flatMap(job => originals(job).map(link => canonicalUrl(link.url))));
  return deduplicateJobs([...matches, ...candidates]).filter(job =>
    !originals(job).some(link => matchedUrls.has(canonicalUrl(link.url))));
}
