import type {
  Config, Coordinates, Job, JobEvidence, LocationInfo, RankedJob, RejectionReason, WorkMode
} from './types.js';

export function distanceKm(a: Coordinates, b: Coordinates): number {
  const radians = (degrees: number): number => degrees * Math.PI / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) *
    Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function validCoordinates(point: unknown): point is Coordinates {
  const candidate = point as Coordinates | null | undefined;
  return !!candidate && Number.isFinite(candidate.latitude) && Math.abs(candidate.latitude) <= 90 &&
    Number.isFinite(candidate.longitude) && Math.abs(candidate.longitude) <= 180;
}

function containsTerm(text: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i').test(text);
}

function matchingKeywordGroups(job: Job, config: Config) {
  const text = `${job.title} ${job.description || ''}`;
  return config.keywords.filter(group => group.terms.some(term => containsTerm(text, term)));
}

function excerpt(text: string, index: number, length: number): string {
  return text.slice(Math.max(0, index - 60), index + length + 90).replace(/\s+/g, ' ').trim();
}

function workMode(job: Job): WorkMode {
  const text = `${job.title} ${job.location || ''} ${job.description || ''}`;
  if (/\bhybrid[e]?\b|\b(?:[1-5]|one|two|three|four|five|een|twee|drie|vier|vijf)\s+(?:days?|dagen?)\b[^.!?]{0,40}\b(?:on-?site|op\s+(?:kantoor|locatie)|(?:in|at)\s+(?:the\s+)?office)\b/i.test(text)) return 'hybrid';
  if (/\bremote (?:work )?is not (?:possible|allowed)|\b(?:no|geen) (?:remote|thuiswerk)/i.test(text)) return 'onsite';
  if (job.workMode && job.workMode !== 'unknown') return job.workMode;
  if (/\bremote\b|\bop afstand\b/i.test(job.location || '') ||
    /\b(?:fully|volledig|geheel)\s+remote\b|\b100\s*%\s*remote\b/i.test(text)) return 'remote';
  if (/\b(?:onsite|on-site|op locatie)\b/i.test(text)) return 'onsite';
  return 'unknown';
}

const dutchCalendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit'
});

function remoteNetherlands(job: Job, mode: WorkMode): boolean {
  if (mode !== 'remote') return false;
  const description = job.description || '';
  if (/\b(?:not|niet)[^.!?]{0,40}\b(?:netherlands|nederland)\b|\b(?:netherlands|nederland)[^.!?]{0,40}\b(?:not eligible|excluded|uitgesloten)\b/i.test(description)) return false;
  if (job.remoteCountries?.some(country => country.toLowerCase() === 'nl')) return true;
  const location = job.location || '';
  if (/\b(?:netherlands|nederland)\b/i.test(location)) return true;
  return /\bremote[^.!?]{0,60}\b(?:within|in|from|vanuit)\s+(?:the\s+)?(?:netherlands|nederland)\b|\b(?:must|moet|candidates|applicants|kandidaten)[^.!?]{0,60}\b(?:based|resident|reside|wonen|woonachtig)[^.!?]{0,30}\b(?:netherlands|nederland)\b/i.test(description);
}

export function assessJob(job: Job, config: Config, now = Date.now()): {
  job: Job; reasons: RejectionReason[];
} {
  const reasons: RejectionReason[] = [];
  try {
    if (!['http:', 'https:'].includes(new URL(job.url).protocol)) reasons.push('invalid-url');
  } catch {
    reasons.push('invalid-url');
  }
  const published = new Date(job.publishedAt).getTime();
  const dateOnly = typeof job.publishedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(job.publishedAt);
  const age = dateOnly ? Date.parse(dutchCalendar.format(now)) - published : now - published;
  if (!Number.isFinite(published)) reasons.push('missing-date');
  else if (age < 0) reasons.push('future-date');
  else if (age >= config.maxAgeDays * 86400000) reasons.push('too-old');
  if (job.closingAt !== undefined) {
    const closed = typeof job.closingAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(job.closingAt)
      ? job.closingAt < dutchCalendar.format(now)
      : new Date(job.closingAt).getTime() < now;
    if (closed) reasons.push('closed');
  }
  const keywords: JobEvidence['keywords'] = [];
  for (const group of config.keywords) {
    for (const field of ['title', 'description'] as const) {
      const value = job[field] || '';
      const term = group.terms.find(term => containsTerm(value, term));
      if (term) {
        keywords.push({
          keyword: group.terms[0], field,
          text: excerpt(value, value.toLowerCase().indexOf(term.toLowerCase()), term.length)
        });
        break;
      }
    }
  }
  if (!keywords.length) reasons.push('no-keywords');
  const text = `${job.title} ${job.description || ''} ${job.employmentType || ''}`;
  const unavailable = /\bgeen\s+(?:inzet\s+van\s+)?zzp|\bniet\s+geschikt\s+voor\s+zzp|\bzzp[^.!?]{0,100}\b(?:niet\s+toegestaan|niet\s+mogelijk)\b/i.test(text);
  const payrollOnly = /\b(?:alleen|uitsluitend)\s+beschikbaar\s+voor[^.!?]{0,80}\bzzp[^.!?]{0,80}\bdie\b[^.!?]{0,80}\bpayroll\b|\bzzp[^.!?]{0,80}\b(?:alleen|uitsluitend|verplicht)\b[^.!?]{0,60}\bpayroll\b/i.test(text);
  let freelance: JobEvidence['freelance'];
  for (const field of ['title', 'employmentType', 'description'] as const) {
    const value = job[field] || '';
    const match = /\b(freelance|freelancer|freelancing|zzp(?:'er|er)?|zelfstandig(?:e)?\s+ondernemer|self-employed|contractor)\b/i.exec(value);
    if (match) {
      freelance = { field, text: excerpt(value, match.index, match[0].length) };
      break;
    }
  }
  if (unavailable) reasons.push('no-zzp');
  else if (payrollOnly) reasons.push('payroll-only');
  else if (!freelance) reasons.push('not-freelance');
  const mode = workMode(job);
  return {
    job: { ...job, evidence: {
      keywords, freelance, workMode: mode, remoteNetherlands: remoteNetherlands(job, mode),
      ageDays: Number.isFinite(published) ? Math.floor(age / 86400000) : undefined,
      location: job.evidence?.location
    } },
    reasons
  };
}

export function isCandidate(job: Job, config: Config, now = Date.now()): boolean {
  return assessJob(job, config, now).reasons.length === 0;
}

export function locationRejections(job: Job, location: LocationInfo | null, config: Config): RejectionReason[] {
  if (config.includeRemoteNetherlands && remoteNetherlands(job, workMode(job))) return [];
  if (!location || !validCoordinates(location)) return ['unknown-location'];
  if (location.countryCode && location.countryCode.toLowerCase() !== config.geocoding.countryCode.toLowerCase()) {
    return ['outside-country'];
  }
  if (location.confidence === 'region-only') return ['region-only'];
  return distanceKm(config.origin, location) >= config.maxDistanceKm ? ['outside-radius'] : [];
}

export function rankJob(job: Job, coordinates: Coordinates | null | undefined, config: Config): RankedJob | null {
  const remoteMatch = config.includeRemoteNetherlands && remoteNetherlands(job, workMode(job));
  const distance = validCoordinates(coordinates) ? distanceKm(config.origin, coordinates) : null;
  if (!remoteMatch && (distance === null || distance >= config.maxDistanceKm)) return null;
  const matched = matchingKeywordGroups(job, config);
  if (!matched.length) return null;
  const total = config.keywords.reduce((sum, group) => sum + 2 * group.weight, 0);
  const keywordScore = matched.reduce((sum, group) => sum + group.weight *
    (group.terms.some(term => containsTerm(job.title, term)) ? 2 : 1), 0) / total;
  const proximity = !remoteMatch && distance !== null ? 30 * (1 - distance / config.maxDistanceKm) : 0;
  const score = Math.round(70 * keywordScore + proximity);
  return {
    ...job, evidence: job.evidence ?? assessJob(job, config).job.evidence,
    distanceKm: distance === null ? null : Math.round(distance * 10) / 10, score, remoteMatch,
    bin: score >= 65 ? 'high' : score >= 35 ? 'medium' : 'low',
    matchedKeywords: matched.map(group => group.terms[0])
  };
}
