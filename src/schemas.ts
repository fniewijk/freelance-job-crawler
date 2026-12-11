import { z } from 'zod';

export const coordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180)
});

export const jobSchema = z.object({
  source: z.string().optional(),
  title: z.string(),
  url: z.string(),
  publishedAt: z.union([z.string(), z.number()]),
  company: z.string().optional(),
  location: z.string().optional(),
  description: z.string().optional(),
  employmentType: z.string().optional(),
  coordinates: coordinatesSchema.nullable().optional()
}).passthrough();

export const sourceSchema = z.object({
  type: z.string().min(1),
  pages: z.number().int().min(1).max(10).optional(),
  query: z.string().optional(),
  path: z.string().optional()
});

export const configSchema = z.object({
  origin: coordinatesSchema.extend({ name: z.string().optional() }),
  maxAgeDays: z.number().positive(),
  maxDistanceKm: z.number().positive(),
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
