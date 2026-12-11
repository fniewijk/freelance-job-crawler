import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defaults, loadConfig } from '../src/config.js';
import { distanceKm, isCandidate, rankJob } from '../src/match.js';
import { scanSource } from '../src/scanners/index.js';
import { createGeocoder } from '../src/geocode.js';
import { arbeitnow } from '../src/scanners/arbeitnow.js';
import { adzuna } from '../src/scanners/adzuna.js';
import { getJson } from '../src/scanners/http.js';
import { renderResults } from '../src/results.js';
import type { Job } from '../src/types.js';

const now = Date.parse('2026-12-11T00:00:00Z');
const job: Job = {
  source: 'Test', title: 'Freelance Node.js and React developer', description: 'Python experience',
  url: 'https://example.com/job', publishedAt: '2026-12-10T00:00:00Z',
  location: 'Utrecht', coordinates: defaults.origin
};

function mockFetch(implementation: (url: URL) => Promise<unknown>): typeof fetch {
  return implementation as unknown as typeof fetch;
}

test('age, freelance status and URLs are checked strictly', () => {
  assert.equal(isCandidate(job, defaults, now), true);
  assert.equal(isCandidate({ ...job, publishedAt: '2026-11-27T00:00:00Z' }, defaults, now), false);
  assert.equal(isCandidate({ ...job, publishedAt: '2026-12-12T00:00:00Z' }, defaults, now), false);
  assert.equal(isCandidate({ ...job, publishedAt: 'invalid' }, defaults, now), false);
  assert.equal(isCandidate({ ...job, url: 'javascript:alert(1)' }, defaults, now), false);
  assert.equal(isCandidate({ ...job, title: 'Developer', description: 'permanent contract' }, defaults, now), false);
  assert.equal(isCandidate({ ...job, title: 'ZZP developer' }, defaults, now), true);
  assert.equal(isCandidate({ ...job, publishedAt: '2026-11-27T00:00:00Z' }, { ...defaults, maxAgeDays: 15 }, now), true);
});

test('scores weighted keywords and proximity, and rejects distant or unknown locations', () => {
  assert.ok(distanceKm(defaults.origin, { latitude: 52.3676, longitude: 4.9041 }) > 20);
  const best = rankJob(job, defaults.origin, defaults);
  assert.ok(best);
  assert.equal(best.score, 100);
  assert.equal(best.bin, 'high');
  assert.deepEqual(best.matchedKeywords, ['nodejs', 'reactjs', 'python']);
  const further = rankJob(job, { latitude: 52.18, longitude: 5.1214 }, defaults);
  assert.ok(further);
  assert.ok(further.score < best.score);
  assert.equal(rankJob(job, { latitude: 52.3676, longitude: 4.9041 }, defaults), null);
  assert.equal(rankJob(job, null, defaults), null);
  const low = rankJob({ ...job, title: 'Freelance developer', description: 'not nodejsplus' },
    { latitude: 52.25, longitude: 5.1214 }, defaults);
  assert.ok(low);
  assert.equal(low.bin, 'low');
  assert.deepEqual(low.matchedKeywords, []);
});

test('configuration merges defaults and rejects invalid settings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gigs-'));
  try {
    const path = join(dir, 'config.json');
    await writeFile(path, JSON.stringify({ maxAgeDays: 30, origin: { latitude: 51 } }));
    const config = await loadConfig(path);
    assert.equal(config.maxAgeDays, 30);
    assert.equal(config.origin.longitude, defaults.origin.longitude);
    await writeFile(path, JSON.stringify({ maxDistanceKm: -1 }));
    await assert.rejects(loadConfig(path), /maxDistanceKm/);
    await writeFile(path, JSON.stringify({ sources: [{ type: 'unknown-site' }] }));
    await assert.rejects(loadConfig(path), /sources must use one of/);
    await writeFile(path, JSON.stringify({ sources: [{ type: 'constructor' }] }));
    await assert.rejects(loadConfig(path), /sources must use one of/);
    await writeFile(path, JSON.stringify({ sources: [{ type: 'json' }] }));
    await assert.rejects(loadConfig(path), /require a path/);
    await writeFile(path, JSON.stringify({ geocoding: { countryCode: 42 } }));
    await assert.rejects(loadConfig(path), /countryCode/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('online adapters normalize responses and do not expose credentials in HTTP errors', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = mockFetch(async url => {
      if (url.hostname === 'www.arbeitnow.com') {
        return { ok: true, json: async () => ({ data: [{
          title: 'Freelance developer', url: job.url, created_at: now / 1000,
          company_name: 'Example', location: 'Utrecht', description: '<p>Hello</p>', job_types: ['Contract']
        }] }) };
      }
      return { ok: false, status: 403 };
    });
    const jobs = await scanSource({ type: 'arbeitnow' });
    assert.equal(jobs[0].publishedAt, now);
    assert.equal(jobs[0].description, ' Hello ');
    await assert.rejects(scanSource({ type: 'adzuna' }, {}), /requires ADZUNA/);
    await assert.rejects(scanSource({ type: 'adzuna' }, { ADZUNA_APP_ID: 'private-id', ADZUNA_APP_KEY: 'private-key' }),
      (error: Error) => error.message.includes('403') && !error.message.includes('private'));
    await assert.rejects(scanSource({ type: 'unknown-site' }), /Unknown source type/);
  } finally {
    globalThis.fetch = original;
  }
});

test('geocoding caches locations and rejects invalid coordinates', async () => {
  const original = globalThis.fetch;
  const dir = await mkdtemp(join(tmpdir(), 'gigs-cache-'));
  let requests = 0;
  try {
    globalThis.fetch = mockFetch(async () => {
      requests++;
      return { ok: true, json: async () => [{ lat: '52.0907', lon: '5.1214' }] };
    });
    const cachePath = join(dir, 'cache.json');
    const geocode = createGeocoder(defaults.geocoding, cachePath);
    assert.deepEqual(await geocode('Utrecht'), { latitude: 52.0907, longitude: 5.1214 });
    assert.deepEqual(await geocode('utrecht'), { latitude: 52.0907, longitude: 5.1214 });
    assert.equal(await geocode(''), null);
    const nextScan = createGeocoder(defaults.geocoding, cachePath);
    assert.deepEqual(await nextScan('Utrecht'), { latitude: 52.0907, longitude: 5.1214 });
    assert.equal(requests, 1);
    const otherCountry = createGeocoder({ ...defaults.geocoding, countryCode: 'de' }, cachePath);
    await otherCountry('Utrecht');
    assert.equal(requests, 2);
    await writeFile(cachePath, JSON.stringify({
      'nl:utrecht': { point: { latitude: 52.0907, longitude: 5.1214 }, timestamp: Date.now() - 31 * 86400000 }
    }));
    await createGeocoder(defaults.geocoding, cachePath)('Utrecht');
    assert.equal(requests, 3);
  } finally {
    globalThis.fetch = original;
    await rm(dir, { recursive: true, force: true });
  }
});

test('manual CLI scan reads an import, filters, sorts, and deduplicates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gigs-'));
  try {
    const jobsPath = join(dir, 'jobs.json');
    const configPath = join(dir, 'config.json');
    const currentJob = { ...job, publishedAt: new Date().toISOString() };
    await writeFile(jobsPath, JSON.stringify([
      { ...currentJob, title: 'Freelance Python', description: '', url: 'https://example.com/2' },
      currentJob, currentJob,
      { ...currentJob, url: 'https://example.com/old', publishedAt: '2020-01-01' },
      { ...currentJob, url: 'https://example.com/far', coordinates: { latitude: 53, longitude: 5 } }
    ]));
    await writeFile(configPath, JSON.stringify({ sources: [{ type: 'json', path: jobsPath }] }));
    const result = spawnSync(process.execPath,
      ['--import', import.meta.resolve('tsx'), fileURLToPath(new URL('../src/cli.ts', import.meta.url)), '--config', configPath],
      { encoding: 'utf8', cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    const jobs = JSON.parse(result.stdout) as Job[];
    assert.deepEqual(jobs.map(j => j.url), ['https://example.com/job', 'https://example.com/2']);
    const stored = JSON.parse(await readFile(join(dir, 'data/results.json'), 'utf8'));
    assert.deepEqual(stored.jobs, jobs);
    assert.deepEqual(stored.failures, []);
    assert.match(await readFile(join(dir, 'data/results.html'), 'utf8'), /Freelance Node.js and React developer/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('partial scans are saved and marked incomplete', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gigs-partial-'));
  try {
    const jobsPath = join(dir, 'jobs.json');
    const configPath = join(dir, 'config.json');
    await writeFile(jobsPath, JSON.stringify([{ ...job, publishedAt: new Date().toISOString() }]));
    await writeFile(configPath, JSON.stringify({ sources: [
      { type: 'json', path: jobsPath }, { type: 'json', path: join(dir, 'missing.json') }
    ] }));
    const result = spawnSync(process.execPath,
      ['--import', import.meta.resolve('tsx'), fileURLToPath(new URL('../src/cli.ts', import.meta.url)), '--config', configPath],
      { encoding: 'utf8', cwd: dir });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /json:/);
    const stored = JSON.parse(await readFile(join(dir, 'data/results.json'), 'utf8'));
    assert.deepEqual(stored.failures, ['json']);
    assert.equal(stored.jobs.length, 1);
    assert.match(await readFile(join(dir, 'data/results.html'), 'utf8'), /Incomplete scan/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('fixture parsers validate and normalize both API payloads', async () => {
  const readFixture = async (name: string) => JSON.parse(await readFile(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
  const arbeit = arbeitnow.parse(await readFixture('arbeitnow'));
  const adz = adzuna.parse(await readFixture('adzuna'));
  assert.equal(arbeit[0].description, ' Hello ');
  assert.equal(arbeit[0].employmentType, 'Contract');
  assert.equal(adz[0].company, 'Example');
  assert.equal(adz[0].employmentType, 'contract');
  assert.throws(() => arbeitnow.parse({ data: [{ title: 2 }] }));
  assert.throws(() => adzuna.parse({ results: 'invalid' }));
});

test('retries transient API errors once without leaking URL credentials', async () => {
  const original = globalThis.fetch;
  let requests = 0;
  try {
    globalThis.fetch = mockFetch(async () => {
      requests++;
      return requests === 1
        ? { ok: false, status: 429, headers: new Headers({ 'retry-after': '0' }) }
        : { ok: true, json: async () => ({ success: true }) };
    });
    assert.deepEqual(await getJson(new URL('https://example.com/api?key=secret')), { success: true });
    assert.equal(requests, 2);
    globalThis.fetch = mockFetch(async () => {
      requests++;
      return { ok: false, status: 503, headers: new Headers({ 'retry-after': '0' }) };
    });
    await assert.rejects(getJson(new URL('https://example.com/api?key=secret')),
      (error: Error) => error.message.includes('503') && !error.message.includes('secret'));
    assert.equal(requests, 4);
  } finally {
    globalThis.fetch = original;
  }
});

test('HTML report escapes untrusted listings and flags partial scans', () => {
  const ranked = rankJob({ ...job, title: '<script>freelance</script>' }, defaults.origin, defaults);
  assert.ok(ranked);
  const html = renderResults({ scannedAt: 'now', failures: ['<bad>'], jobs: [ranked] });
  assert.match(html, /Incomplete scan/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;bad&gt;/);
});
