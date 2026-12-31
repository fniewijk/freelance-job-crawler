import { readFile } from "node:fs/promises";
import type { Config } from "./types.js";
import { scanners, sourceMetadata } from "./scanners/index.js";
import { configSchema, partialConfigSchema } from "./schemas.js";

const profileQueries = [
  "behavioural design",
  "behavioral design",
  "behavioural scientist",
  "behavioral scientist",
  "behaviour change",
  "behavior change",
  "service design",
  "UX research",
  "user research",
  "UX designer",
  "user experience",
  "experience design",
  "design strategy",
  "information architecture",
  "customer experience",
  "sustainability consultant",
  "circular economy",
  "innovation consultant",
];

export const defaults: Config = {
  origin: { name: "Utrecht", latitude: 52.0907, longitude: 5.1214 },
  maxAgeDays: 14,
  maxDistanceKm: 30,
  includeRemoteNetherlands: true,
  keywords: [
    {
      terms: [
        "behavioural design",
        "behavioral design",
        "behavioural science",
        "behavioral science",
        "behaviour change",
        "behavior change",
      ],
      weight: 4,
    },
    {
      terms: [
        "UX research",
        "user research",
        "usability",
        "information architecture",
        "user experience",
        "UX",
      ],
      weight: 4,
    },
    {
      terms: [
        "service design",
        "experience design",
        "design strategy",
        "customer experience",
      ],
      weight: 3,
    },
    {
      terms: [
        "research",
        "insights",
        "strategy",
        "consulting",
        "innovation",
      ],
      weight: 2,
    },
    {
      terms: [
        "sustainability",
        "circular economy",
        "biomaterial",
        "impact",
      ],
      weight: 2,
    },
    { terms: ["nodejs", "node.js", "node"], weight: 1 },
    { terms: ["reactjs", "react.js", "react"], weight: 1 },
    { terms: ["python"], weight: 1 },
  ],
  sources: [
    { type: "arbeitnow-nl", pages: 1 },
    {
      type: "adzuna",
      pages: 1,
      queries: profileQueries.map((query) => `freelance ${query}`),
    },
    { type: "freelance-nl", pages: 1, queries: profileQueries },
    {
      type: "linkedin",
      pages: 1,
      queries: profileQueries.map((query) => `freelance ${query}`),
    },
    { type: "freep", pages: 1, queries: profileQueries },
    { type: "freelancer-nl", pages: 1, queries: profileQueries },
    {
      type: "hoofdkraan",
      pages: 1,
      categories: ["design-en-multimedia", "advies-en-consultancy", "websites-en-applicaties"],
    },
    { type: "striive", pages: 1, queries: profileQueries },
    { type: "planet-interim", pages: 1 },
    { type: "arbeitnow", pages: 1 },
    {
      type: "twine",
      pages: 1,
      categories: ["ui-ux-designers", "graphic-designers", "product-designers"],
    },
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
