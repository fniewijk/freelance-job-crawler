import { readFile } from "node:fs/promises";
import type { Config } from "./types.js";
import { scanners, sourceMetadata } from "./scanners/index.js";
import { configSchema, partialConfigSchema } from "./schemas.js";

const developerQueries = [
  "developer",
  "software engineer",
  "product engineer",
  "lead developer",
  "full stack",
  "react",
  "node.js",
  "python",
];

export const defaults: Config = {
  origin: { name: "Utrecht", latitude: 52.0907, longitude: 5.1214 },
  maxAgeDays: 14,
  maxDistanceKm: 30,
  includeRemoteNetherlands: true,
  keywords: [
    { terms: ["nodejs", "node.js", "node"], weight: 3 },
    { terms: ["reactjs", "react.js", "react"], weight: 3 },
    { terms: ["python"], weight: 1 },
  ],
  sources: [
    { type: "arbeitnow-nl", pages: 1 },
    {
      type: "adzuna",
      pages: 1,
      queries: developerQueries.map((query) => `freelance ${query}`),
    },
    { type: "freelance-nl", pages: 1, queries: developerQueries },
    {
      type: "linkedin",
      pages: 1,
      queries: developerQueries.map((query) => `freelance ${query}`),
    },
    { type: "freep", pages: 1, queries: developerQueries },
    { type: "freelancer-nl", pages: 1, queries: developerQueries },
    { type: "hoofdkraan", pages: 1, categories: ["websites-en-applicaties"] },
    { type: "striive", pages: 1, queries: developerQueries },
    { type: "planet-interim", pages: 1 },
    { type: "arbeitnow", pages: 1 },
    { type: "twine", pages: 1, categories: ["developers", "web-developers"] },
    { type: "remotive" },
  ],
  geocoding: { countryCode: "nl", userAgent: "freelance-job-crawler/1.0" },
};

export async function loadConfig(path?: string): Promise<Config> {
  const supplied = partialConfigSchema.parse(
    path ? JSON.parse(await readFile(path, "utf8")) : {},
  );
  const config = configSchema.parse({
    ...defaults,
    ...supplied,
    origin: { ...defaults.origin, ...supplied.origin },
    geocoding: { ...defaults.geocoding, ...supplied.geocoding },
  });
  for (const source of config.sources) {
    if (!Object.hasOwn(scanners, source.type)) {
      throw new Error(
        `sources must use one of: ${Object.keys(scanners).join(", ")}.`,
      );
    }
    if (source.queries && !sourceMetadata[source.type]?.searchable) {
      throw new Error(
        `${source.type} does not support multiple search queries.`,
      );
    }
    if (source.categories && !sourceMetadata[source.type]?.categories) {
      throw new Error(`${source.type} does not support categories.`);
    }
    scanners[source.type].validateSource?.(source);
  }
  return config;
}
