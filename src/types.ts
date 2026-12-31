export interface Coordinates {
  latitude: number;
  longitude: number;
}

export type WorkMode = 'remote' | 'hybrid' | 'onsite' | 'unknown';

export const rejectionLabels = {
  'invalid-url': 'Invalid posting URL',
  'missing-date': 'Missing or invalid publication date',
  'future-date': 'Publication date is in the future',
  'too-old': 'Older than the configured age limit',
  'no-keywords': 'No configured technology match',
  'not-freelance': 'No explicit freelance evidence',
  'no-zzp': 'Explicitly excludes ZZP',
  'payroll-only': 'Payroll-only role',
  'closed': 'Application deadline has passed',
  'unknown-location': 'Location could not be resolved',
  'region-only': 'Only a region/country could be resolved',
  'outside-country': 'Location is outside the configured country',
  'outside-radius': 'Outside the configured distance limit',
  'geocoding-error': 'Location lookup failed'
} as const;

export type RejectionReason = keyof typeof rejectionLabels;

export interface LocationInfo extends Coordinates {
  label?: string;
  city?: string;
  countryCode?: string;
  confidence: 'source' | 'address' | 'city-centre' | 'approximate' | 'region-only';
}

export interface KeywordEvidence {
  keyword: string;
  field: 'title' | 'description';
  text: string;
}

export interface JobEvidence {
  keywords: KeywordEvidence[];
  freelance?: { field: 'title' | 'description' | 'employmentType'; text: string };
  workMode: WorkMode;
  remoteNetherlands: boolean;
  ageDays?: number;
  location?: LocationInfo;
}

export interface OriginalJobLink {
  url: string;
  source?: string;
  sourceKey?: string;
  title: string;
  publishedAt: string | number;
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
  sourceKey?: string;
  workMode?: WorkMode;
  countryCode?: string;
  remoteCountries?: string[];
  updatedAt?: string | number;
  closingAt?: string | number;
  evidence?: JobEvidence;
  originals?: OriginalJobLink[];
  duplicateCount?: number;
  duplicateKind?: 'url' | 'likely';
}

export interface RankedJob extends Job {
  distanceKm: number | null;
  score: number;
  bin: 'high' | 'medium' | 'low';
  matchedKeywords: string[];
  remoteMatch?: boolean;
}

export interface KeywordGroup {
  terms: string[];
  weight: number;
}

export interface SourceConfig {
  type: string;
  pages?: number;
  query?: string;
  queries?: string[];
  categories?: string[];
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
  includeRemoteNetherlands: boolean;
  keywords: KeywordGroup[];
  sources: SourceConfig[];
  geocoding: GeocodingConfig;
}

export interface RejectedJob {
  job: Job;
  reasons: RejectionReason[];
}

export interface SourceSummary {
  source: string;
  name?: string;
  url?: string;
  fetched: number;
  candidates: number;
  matched: number;
  failed: boolean;
  duplicates?: number;
  queries?: number;
  querySignature?: string;
  rejectionCounts?: Partial<Record<RejectionReason, number>>;
  warnings?: string[];
}

export interface ScanResults {
  scannedAt: string;
  failures: string[];
  jobs: RankedJob[];
  candidates?: Job[];
  sources?: SourceSummary[];
  rejections?: RejectedJob[];
  warnings?: string[];
  settings?: {
    origin: string;
    maxAgeDays: number;
    maxDistanceKm: number;
    includeRemoteNetherlands: boolean;
  };
}

export type Env = Record<string, string | undefined>;

export interface Scanner {
  stopOnRateLimit?: boolean;
  /** Websites that return everything at once set this to false; pages are then ignored. */
  paginated: boolean;
  /** Extra validation of the source entry at configuration time. */
  validateSource?(source: SourceConfig): void;
  /** Fetch one page of raw payload from the website. */
  fetch(source: SourceConfig, page: number, env: Env): Promise<unknown>;
  /** Parse a raw payload into normalized jobs. */
  parse(payload: unknown): Job[];
}
