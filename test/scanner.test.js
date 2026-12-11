import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { defaults, loadConfig } from '../src/config.js';
import { distanceKm, isCandidate, rankJob } from '../src/match.js';
import { scanSource } from '../src/scanners.js';
import { createGeocoder } from '../src/geocode.js';

const now = Date.parse('2026-12-11T00:00:00Z');
const job = {
  title: 'Freelance Node.js and React developer', description: 'Python experience',
  url: 'https://example.com/job', publishedAt: '2026-12-10T00:00:00Z',
  location: 'Utrecht', coordinates: defaults.origin
};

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
  assert.equal(best.score, 100);
  assert.equal(best.bin, 'high');
  assert.deepEqual(best.matchedKeywords, ['nodejs', 'reactjs', 'python']);
  const further = rankJob(job, { latitude: 52.18, longitude: 5.1214 }, defaults);
  assert.ok(further.score < best.score);
  assert.equal(rankJob(job, { latitude: 52.3676, longitude: 4.9041 }, defaults), null);
  assert.equal(rankJob(job, null, defaults), null);
  const low = rankJob({ ...job, title: 'Freelance developer', description: 'not nodejsplus' },
    { latitude: 52.25, longitude: 5.1214 }, defaults);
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
    await assert.rejects(loadConfig(path), /positive/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('online adapters normalize responses and do not expose credentials in HTTP errors', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => {
      if (url.hostname === 'www.arbeitnow.com') {
        return { ok: true, json: async () => ({ data: [{
          title: 'Freelance developer', url: job.url, created_at: now / 1000,
          company_name: 'Example', location: 'Utrecht', description: '<p>Hello</p>', job_types: ['Contract']
        }] }) };
      }
      return { ok: false, status: 403 };
    };
    const jobs = await scanSource({ type: 'arbeitnow' });
    assert.equal(jobs[0].publishedAt, now);
    assert.equal(jobs[0].description, ' Hello ');
    await assert.rejects(scanSource({ type: 'adzuna' }), /requires ADZUNA/);
    await assert.rejects(scanSource({ type: 'adzuna' }, { ADZUNA_APP_ID: 'private-id', ADZUNA_APP_KEY: 'private-key' }),
      error => error.message.includes('403') && !error.message.includes('private'));
  } finally {
    globalThis.fetch = original;
  }
});

test('geocoding caches locations and rejects invalid coordinates', async () => {
  const original = globalThis.fetch;
  let requests = 0;
  try {
    globalThis.fetch = async () => {
      requests++;
      return { ok: true, json: async () => [{ lat: '52.0907', lon: '5.1214' }] };
    };
    const geocode = createGeocoder(defaults.geocoding);
    assert.deepEqual(await geocode('Utrecht'), { latitude: 52.0907, longitude: 5.1214 });
    assert.deepEqual(await geocode('utrecht'), { latitude: 52.0907, longitude: 5.1214 });
    assert.equal(await geocode(''), null);
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = original;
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
    const result = spawnSync(process.execPath, ['src/cli.js', '--config', configPath], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const jobs = JSON.parse(result.stdout);
    assert.deepEqual(jobs.map(j => j.url), ['https://example.com/job', 'https://example.com/2']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
