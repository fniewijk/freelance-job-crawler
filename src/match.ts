import type { Config, Coordinates, Job, RankedJob } from './types.js';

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

export function isCandidate(job: Job, config: Config, now = Date.now()): boolean {
  if (!job || typeof job.title !== 'string' || typeof job.url !== 'string') return false;
  try {
    if (!['http:', 'https:'].includes(new URL(job.url).protocol)) return false;
  } catch {
    return false;
  }
  const published = new Date(job.publishedAt).getTime();
  const age = now - published;
  if (!Number.isFinite(published) || age < 0 || age >= config.maxAgeDays * 86400000) return false;
  const text = `${job.title} ${job.description || ''} ${job.employmentType || ''}`;
  return /\b(freelance|freelancer|freelancing|zzp(?:'er|er)?|zelfstandig(?:e)?|self-employed|contractor)\b/i.test(text);
}

export function rankJob(job: Job, coordinates: Coordinates | null | undefined, config: Config): RankedJob | null {
  if (!validCoordinates(coordinates)) return null;
  const distance = distanceKm(config.origin, coordinates);
  if (distance >= config.maxDistanceKm) return null;
  const text = `${job.title} ${job.description || ''}`;
  const matched = config.keywords.filter(group => group.terms.some(term => containsTerm(text, term)));
  const total = config.keywords.reduce((sum, group) => sum + group.weight, 0);
  const keywordScore = matched.reduce((sum, group) => sum + group.weight, 0) / total;
  const score = Math.round(70 * keywordScore + 30 * (1 - distance / config.maxDistanceKm));
  return {
    ...job, distanceKm: Math.round(distance * 10) / 10, score,
    bin: score >= 65 ? 'high' : score >= 35 ? 'medium' : 'low',
    matchedKeywords: matched.map(group => group.terms[0])
  };
}
