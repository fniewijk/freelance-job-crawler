export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface Job {
  source?: string;
  title: string;
  url: string;
  publishedAt: string | number;
  company?: string;
  location?: string;
  description?: string;
  employmentType?: string;
  coordinates?: Coordinates | null;
}

export interface RankedJob extends Job {
  distanceKm: number;
  score: number;
  bin: 'high' | 'medium' | 'low';
  matchedKeywords: string[];
}

export interface KeywordGroup {
  terms: string[];
  weight: number;
}

export interface SourceConfig {
  type: string;
  pages?: number;
  query?: string;
  path?: string;
}

export interface GeocodingConfig {
  countryCode: string;
  userAgent: string;
}

export interface Config {
  origin: Coordinates & { name?: string };
  maxAgeDays: number;
  maxDistanceKm: number;
  keywords: KeywordGroup[];
  sources: SourceConfig[];
  geocoding: GeocodingConfig;
}

export type Env = Record<string, string | undefined>;

export interface Scanner {
  /** Websites that return everything at once set this to false; pages are then ignored. */
  paginated: boolean;
  /** Extra validation of the source entry at configuration time. */
  validateSource?(source: SourceConfig): void;
  /** Fetch one page of raw payload from the website. */
  fetch(source: SourceConfig, page: number, env: Env): Promise<unknown>;
  /** Parse a raw payload into normalized jobs. */
  parse(payload: unknown): Job[];
}
