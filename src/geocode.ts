import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { coordinatesSchema } from './schemas.js';
import { validCoordinates } from './match.js';
import { writeAtomic } from './storage.js';
import type { Coordinates, GeocodingConfig } from './types.js';

export type Geocoder = (location: unknown) => Promise<Coordinates | null>;

const cacheSchema = z.record(z.string(), z.object({
  point: coordinatesSchema,
  timestamp: z.number()
}));
const responseSchema = z.array(z.object({ lat: z.string(), lon: z.string() }));
const cacheAge = 30 * 86400000;

export function createGeocoder(config: GeocodingConfig, cachePath = 'data/geocode-cache.json'): Geocoder {
  let cachePromise: Promise<z.infer<typeof cacheSchema>> | undefined;
  let lastRequest = 0;
  async function loadCache(): Promise<z.infer<typeof cacheSchema>> {
    try {
      return cacheSchema.parse(JSON.parse(await readFile(cachePath, 'utf8')));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return {};
      throw error;
    }
  }
  return async location => {
    if (typeof location !== 'string' || !location.trim()) return null;
    const cache = await (cachePromise ??= loadCache());
    const key = `${config.countryCode.toLowerCase()}:${location.trim().toLowerCase()}`;
    const cached = cache[key];
    if (cached && Date.now() - cached.timestamp >= 0 && Date.now() - cached.timestamp < cacheAge) {
      return cached.point;
    }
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
    const results = responseSchema.parse(await response.json());
    const point = results[0] ? {
      latitude: Number(results[0].lat), longitude: Number(results[0].lon)
    } : null;
    if (!validCoordinates(point)) return null;
    cache[key] = { point, timestamp: Date.now() };
    await writeAtomic(cachePath, JSON.stringify(cache, null, 2) + '\n');
    return point;
  };
}
