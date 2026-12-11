import { readFile } from 'node:fs/promises';
import type { Config } from './types.js';
import { scanners } from './scanners/index.js';
import { configSchema, partialConfigSchema } from './schemas.js';

export const defaults: Config = {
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

export async function loadConfig(path?: string): Promise<Config> {
  const supplied = partialConfigSchema.parse(path ? JSON.parse(await readFile(path, 'utf8')) : {});
  const config = configSchema.parse({
    ...defaults, ...supplied,
    origin: { ...defaults.origin, ...supplied.origin },
    geocoding: { ...defaults.geocoding, ...supplied.geocoding }
  });
  for (const source of config.sources) {
    if (!Object.hasOwn(scanners, source.type)) {
      throw new Error(`sources must use one of: ${Object.keys(scanners).join(', ')}.`);
    }
    scanners[source.type].validateSource?.(source);
  }
  return config;
}
