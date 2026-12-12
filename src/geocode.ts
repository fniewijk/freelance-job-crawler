import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { coordinatesSchema } from './schemas.js';
import { validCoordinates } from './match.js';
import { writeAtomic } from './storage.js';
import type { Coordinates, GeocodingConfig, LocationInfo } from './types.js';

export type Geocoder = (location: unknown) => Promise<Coordinates | null>;
export type LocationResolver = (location: unknown) => Promise<LocationInfo | null>;

const locationSchema = coordinatesSchema.extend({
  label: z.string().optional(),
  city: z.string().optional(),
  countryCode: z.string(),
  confidence: z.enum(['address', 'city-centre', 'approximate', 'region-only'])
});

const cacheSchema = z.record(z.string(), z.object({
  point: coordinatesSchema,
  timestamp: z.number(),
  resolutionVersion: z.number().int().optional(),
  countryCode: z.string().optional(),
  resolution: locationSchema.optional()
}));
const responseSchema = z.array(z.object({
  lat: z.string(),
  lon: z.string(),
  display_name: z.string().optional(),
  addresstype: z.string().optional(),
  type: z.string().optional(),
  address: z.object({
    country_code: z.string(),
    city: z.string().optional(), town: z.string().optional(),
    village: z.string().optional(), hamlet: z.string().optional()
  })
}));
const cacheAge = 30 * 86400000;
const resolutionVersion = 1;

export function createGeocoder(config: GeocodingConfig, cachePath = 'data/geocode-cache.json'): Geocoder {
  const resolve = createLocationResolver(config, cachePath);
  return async location => {
    const result = await resolve(location);
    return result?.countryCode === config.countryCode.toLowerCase()
      ? { latitude: result.latitude, longitude: result.longitude } : null;
  };
}

export function createLocationResolver(
  config: GeocodingConfig, cachePath = 'data/geocode-cache.json'
): LocationResolver {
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
    const countryCode = config.countryCode.toLowerCase();
    const key = `${countryCode}:${location.trim().toLowerCase()}`;
    const cached = cache[key];
    if (cached?.resolution && cached.resolutionVersion === resolutionVersion &&
      cached.countryCode === cached.resolution.countryCode &&
      Date.now() - cached.timestamp >= 0 && Date.now() - cached.timestamp < cacheAge) {
      return cached.resolution;
    }
    const wait = 1000 - (Date.now() - lastRequest);
    if (wait > 0) await sleep(wait);
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('q', location.trim().replace(/,\s*hybride?$/i, ''));
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '1');
    url.searchParams.set('addressdetails', '1');
    lastRequest = Date.now();
    const response = await fetch(url, {
      headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error(`Geocoding failed (${response.status}).`);
    const results = responseSchema.parse(await response.json());
    const result = results[0];
    if (!result) return null;
    const point = {
      latitude: Number(result.lat), longitude: Number(result.lon)
    };
    if (!validCoordinates(point)) return null;
    const kind = result.addresstype || result.type || '';
    const confidence = ['state', 'county', 'country', 'region', 'province'].includes(kind)
      ? 'region-only' : ['city', 'town', 'village', 'hamlet', 'suburb', 'borough', 'quarter'].includes(kind)
        ? 'city-centre' : ['road', 'house', 'building'].includes(kind) ? 'address' : 'approximate';
    const resolution: z.infer<typeof locationSchema> = {
      ...point, countryCode: result.address.country_code.toLowerCase(), confidence,
      label: result.display_name,
      city: result.address.city || result.address.town || result.address.village || result.address.hamlet
    };
    cache[key] = { point, timestamp: Date.now(), resolutionVersion, countryCode: resolution.countryCode, resolution };
    await writeAtomic(cachePath, JSON.stringify(cache, null, 2) + '\n');
    return resolution;
  };
}
