import { readFile } from 'node:fs/promises';

export const defaults = {
  origin: { name: 'Utrecht', latitude: 52.0907, longitude: 5.1214 },
  maxAgeDays: 14,
  maxDistanceKm: 20,
  keywords: [
    { terms: ['nodejs', 'node.js', 'node'], weight: 3 },
    { terms: ['reactjs', 'react.js', 'react'], weight: 3 },
    { terms: ['python'], weight: 1 }
  ],
  sources: [{ type: 'arbeitnow', pages: 1 }],
  geocoding: { countryCode: 'nl', userAgent: 'freelance-job-crawler/1.0' }
};

export async function loadConfig(path) {
  const supplied = path ? JSON.parse(await readFile(path, 'utf8')) : {};
  const config = {
    ...defaults, ...supplied,
    origin: { ...defaults.origin, ...supplied.origin },
    geocoding: { ...defaults.geocoding, ...supplied.geocoding }
  };
  validateConfig(config);
  return config;
}

function validateConfig(config) {
  const { latitude, longitude } = config.origin;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    throw new Error('Origin must have valid latitude and longitude.');
  }
  if (!Number.isFinite(config.maxAgeDays) || config.maxAgeDays <= 0 ||
      !Number.isFinite(config.maxDistanceKm) || config.maxDistanceKm <= 0) {
    throw new Error('maxAgeDays and maxDistanceKm must be positive numbers.');
  }
  if (!Array.isArray(config.keywords) || !config.keywords.length ||
      config.keywords.some(k => !Array.isArray(k.terms) || !k.terms.length ||
        k.terms.some(t => typeof t !== 'string' || !t.trim()) ||
        !Number.isFinite(k.weight) || k.weight <= 0)) {
    throw new Error('keywords must contain terms and positive weights.');
  }
  if (!Array.isArray(config.sources) || !config.sources.length ||
      config.sources.some(s => !s || !['arbeitnow', 'adzuna', 'json'].includes(s.type) ||
        (s.type === 'json' && (typeof s.path !== 'string' || !s.path)) ||
        (s.pages !== undefined && (!Number.isInteger(s.pages) || s.pages < 1 || s.pages > 10)))) {
    throw new Error('sources must contain valid adapters; pages must be between 1 and 10.');
  }
  if (typeof config.geocoding.userAgent !== 'string' || !config.geocoding.userAgent.trim() ||
      typeof config.geocoding.countryCode !== 'string' || !/^[a-z]{2}$/i.test(config.geocoding.countryCode)) {
    throw new Error('geocoding requires a userAgent and a two-letter countryCode.');
  }
}
