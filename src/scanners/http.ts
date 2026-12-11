import { setTimeout as sleep } from 'node:timers/promises';

export async function getJson(url: URL): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'freelance-job-crawler/1.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(20000)
    });
    if (response.ok) return response.json();
    if (attempt === 0 && (response.status === 429 || (response.status >= 500 && response.status < 600))) {
      const retryAfter = response.headers.get('retry-after');
      const date = retryAfter ? Date.parse(retryAfter) : NaN;
      const seconds = retryAfter && /^\d+$/.test(retryAfter)
        ? Number(retryAfter)
        : Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : 1;
      if (seconds <= 30) {
        await sleep(seconds * 1000);
        continue;
      }
    }
    throw new Error(`Request failed (${response.status}) for ${url.origin}${url.pathname}`);
  }
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ') : '';
}
