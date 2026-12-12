import timers from 'node:timers/promises';

interface RequestPolicy {
  minIntervalMs?: number;
  rateLimitRetryMs?: number;
  maxRetryMs?: number;
}

interface RequestSchedule {
  ready: Promise<void>;
  lastStarted?: number;
}

const schedules = new Map<string, RequestSchedule>();

export class HttpRequestError extends Error {
  constructor(url: URL, public readonly status: number) {
    super(`Request failed (${status}) for ${url.origin}${url.pathname}`);
    this.name = 'HttpRequestError';
  }
}

async function pace(origin: string, intervalMs: number): Promise<void> {
  const schedule = schedules.get(origin) ?? { ready: Promise.resolve() };
  const ready = schedule.ready.then(async () => {
    if (schedule.lastStarted !== undefined) {
      const wait = schedule.lastStarted + intervalMs - Date.now();
      if (wait > 0) await timers.setTimeout(wait);
    }
    schedule.lastStarted = Date.now();
  });
  schedule.ready = ready;
  schedules.set(origin, schedule);
  await ready;
}

async function request(url: URL, init: RequestInit, policy: RequestPolicy = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('User-Agent', 'freelance-job-crawler/1.0');
  for (let attempt = 0; ; attempt++) {
    if (policy.minIntervalMs) await pace(url.origin, policy.minIntervalMs);
    const response = await fetch(url, {
      ...init,
      headers,
      signal: AbortSignal.timeout(20000)
    });
    if (response.ok) return response;
    if (attempt === 0 && (response.status === 429 || (response.status >= 500 && response.status < 600))) {
      const retryAfter = response.headers.get('retry-after');
      const date = retryAfter && /[a-z]/i.test(retryAfter) ? Date.parse(retryAfter) : NaN;
      const fallbackMs = response.status === 429 ? policy.rateLimitRetryMs ?? 1000 : 1000;
      const delayMs = retryAfter && /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : Number.isFinite(date) ? Math.max(0, date - Date.now()) : fallbackMs;
      if (delayMs <= (policy.maxRetryMs ?? 30000)) {
        await timers.setTimeout(delayMs);
        continue;
      }
    }
    throw new HttpRequestError(url, response.status);
  }
}

export async function getJson(url: URL, init: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  const response = await request(url, { ...init, headers });
  return response.json();
}

export async function getHtml(url: URL, policy: RequestPolicy = {}): Promise<string> {
  const response = await request(url, { headers: { Accept: 'text/html' } }, policy);
  return response.text();
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ') : '';
}
