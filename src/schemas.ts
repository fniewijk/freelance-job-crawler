import { z } from 'zod';

export const coordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180)
});

const dateValue = z.union([z.string(), z.number()]);
const workModeSchema = z.enum(['remote', 'hybrid', 'onsite', 'unknown']);

export const jobSchema = z.object({
  source: z.string().optional(),
  sourceKey: z.string().optional(),
  title: z.string(),
  url: z.string(),
  publishedAt: dateValue,
  company: z.string().optional(),
  location: z.string().optional(),
  description: z.string().optional(),
  employmentType: z.string().optional(),
  workMode: workModeSchema.optional(),
  countryCode: z.string().regex(/^[a-z]{2}$/i).optional(),
  remoteCountries: z.array(z.string().regex(/^[a-z]{2}$/i)).optional(),
  updatedAt: dateValue.optional(),
  closingAt: dateValue.optional(),
  evidence: z.object({
    keywords: z.array(z.object({
      keyword: z.string(), field: z.enum(['title', 'description']), text: z.string()
    })),
    freelance: z.object({
      field: z.enum(['title', 'description', 'employmentType']), text: z.string()
    }).optional(),
    workMode: workModeSchema,
    remoteNetherlands: z.boolean(),
    ageDays: z.number().optional(),
    location: coordinatesSchema.extend({
      label: z.string().optional(), city: z.string().optional(),
      countryCode: z.string().regex(/^[a-z]{2}$/i).optional(),
      confidence: z.enum(['source', 'address', 'city-centre', 'approximate', 'region-only'])
    }).optional()
  }).optional(),
  originals: z.array(z.object({
    url: z.string(), source: z.string().optional(), sourceKey: z.string().optional(),
    title: z.string(), publishedAt: dateValue
  })).optional(),
  duplicateCount: z.number().int().nonnegative().optional(),
  duplicateKind: z.enum(['url', 'likely']).optional(),
  coordinates: coordinatesSchema.nullable().optional()
}).passthrough();

export const sourceSchema = z.object({
  type: z.string().min(1),
  pages: z.number().int().min(1).max(10).optional(),
  query: z.string().optional(),
  queries: z.array(z.string().trim().min(1)).min(1).max(20).optional(),
  categories: z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).min(1).max(10).optional(),
  path: z.string().optional()
}).refine(source => source.query === undefined || source.queries === undefined, {
  message: 'Use query or queries, not both.'
});

export const configSchema = z.object({
  origin: coordinatesSchema.extend({ name: z.string().optional() }),
  maxAgeDays: z.number().positive(),
  maxDistanceKm: z.number().positive(),
  includeRemoteNetherlands: z.boolean(),
  keywords: z.array(z.object({
    terms: z.array(z.string().trim().min(1)).min(1),
    weight: z.number().positive()
  })).min(1),
  sources: z.array(sourceSchema).min(1),
  geocoding: z.object({
    countryCode: z.string().regex(/^[a-z]{2}$/i),
    userAgent: z.string().trim().min(1)
  })
});

export const partialConfigSchema = configSchema.partial().extend({
  origin: configSchema.shape.origin.partial().optional(),
  geocoding: configSchema.shape.geocoding.partial().optional()
});
