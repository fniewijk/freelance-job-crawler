import { readFile } from 'node:fs/promises';

async function getJson(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'freelance-job-crawler/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`Request failed (${response.status}) for ${url.origin}${url.pathname}`);
  return response.json();
}

function text(value) {
  return typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ') : '';
}

export async function scanSource(source, env = process.env) {
  if (source.type === 'json') {
    const jobs = JSON.parse(await readFile(source.path, 'utf8'));
    if (!Array.isArray(jobs)) throw new Error('JSON source must contain an array of jobs.');
    return jobs;
  }
  const jobs = [];
  for (let page = 1; page <= (source.pages ?? 1); page++) {
    if (source.type === 'arbeitnow') {
      const url = new URL('https://www.arbeitnow.com/api/job-board-api');
      url.searchParams.set('page', page);
      const data = await getJson(url);
      if (!Array.isArray(data.data)) throw new Error('Unexpected Arbeitnow response.');
      jobs.push(...data.data.map(job => ({
        source: 'Arbeitnow', title: job.title, company: job.company_name,
        url: job.url, location: job.location, publishedAt: Number(job.created_at) * 1000,
        description: text(job.description), employmentType: (job.job_types ?? []).join(' ')
      })));
    } else if (source.type === 'adzuna') {
      if (!env.ADZUNA_APP_ID || !env.ADZUNA_APP_KEY) {
        throw new Error('Adzuna requires ADZUNA_APP_ID and ADZUNA_APP_KEY.');
      }
      const url = new URL(`https://api.adzuna.com/v1/api/jobs/nl/search/${page}`);
      url.searchParams.set('app_id', env.ADZUNA_APP_ID);
      url.searchParams.set('app_key', env.ADZUNA_APP_KEY);
      url.searchParams.set('what', source.query || 'freelance developer');
      url.searchParams.set('results_per_page', '50');
      const data = await getJson(url);
      if (!Array.isArray(data.results)) throw new Error('Unexpected Adzuna response.');
      jobs.push(...data.results.map(job => ({
        source: 'Adzuna', title: job.title, company: job.company?.display_name,
        url: job.redirect_url, location: job.location?.display_name, publishedAt: job.created,
        description: text(job.description), employmentType: job.contract_type
      })));
    }
  }
  return jobs;
}
