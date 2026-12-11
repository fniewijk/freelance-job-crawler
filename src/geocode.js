import { setTimeout as sleep } from 'node:timers/promises';
import { validCoordinates } from './match.js';

export function createGeocoder(config) {
  const cache = new Map();
  let lastRequest = 0;
  return async location => {
    if (typeof location !== 'string' || !location.trim()) return null;
    const key = location.trim().toLowerCase();
    if (cache.has(key)) return cache.get(key);
    const wait = 1000 - (Date.now() - lastRequest);
    if (wait > 0) await sleep(wait);
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', location);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '1');
    url.searchParams.set('countrycodes', config.countryCode);
    lastRequest = Date.now();
    const response = await fetch(url, {
      headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error(`Geocoding failed (${response.status}).`);
    const results = await response.json();
    if (!Array.isArray(results)) throw new Error('Unexpected geocoding response.');
    const point = results[0] ? {
      latitude: Number(results[0].lat), longitude: Number(results[0].lon)
    } : null;
    const result = validCoordinates(point) ? point : null;
    cache.set(key, result);
    return result;
  };
}
