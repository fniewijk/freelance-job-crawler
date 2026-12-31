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
import { arbeitnow, arbeitnowNl } from '../src/scanners/arbeitnow.js';
import { adzuna } from '../src/scanners/adzuna.js';
import { freelanceNl } from '../src/scanners/freelance-nl.js';
import { linkedin } from '../src/scanners/linkedin.js';
import { freep } from '../src/scanners/freep.js';
import { freelancerNl } from '../src/scanners/freelancer-nl.js';
import { hoofdkraan } from '../src/scanners/hoofdkraan.js';
import { striive } from '../src/scanners/striive.js';
import { planetInterim } from '../src/scanners/planet-interim.js';
import { getJson } from '../src/scanners/http.js';
import { renderResults } from '../src/results.js';
import { scanners } from '../src/scanners/index.js';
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
  assert.equal(isCandidate({ ...job, publishedAt: '2026-11-27T00:00:00Z' },
    { ...defaults, maxAgeDays: 14 }, now), false);
  assert.equal(isCandidate({ ...job, publishedAt: '2026-12-12T00:00:00Z' }, defaults, now), false);
  assert.equal(isCandidate({ ...job, publishedAt: 'invalid' }, defaults, now), false);
  assert.equal(isCandidate({ ...job, url: 'javascript:alert(1)' }, defaults, now), false);
  assert.equal(isCandidate({ ...job, title: 'Developer', description: 'permanent contract' }, defaults, now), false);
  assert.equal(isCandidate({ ...job, title: 'ZZP React developer' }, defaults, now), true);
  assert.equal(isCandidate({ ...job, publishedAt: '2026-11-27T00:00:00Z' }, { ...defaults, maxAgeDays: 15 }, now), true);
});

test('requires a technology match and does not confuse independent work with freelance work', () => {
  const installer = {
    ...job, company: 'DeWarmte', title: 'Hoofdmonteur Warmtepompen',
    description: 'Je helpt nieuwe monteurs zelfstandig te werken.',
    employmentType: 'Full Time'
  };
  assert.equal(isCandidate(installer, defaults, now), false);
  assert.equal(rankJob(installer, defaults.origin, defaults), null);
  assert.equal(isCandidate({ ...installer, employmentType: 'Freelance' }, defaults, now), false);
  const developer = { ...installer, title: 'React developer' };
  assert.equal(isCandidate(developer, defaults, now), false);
  assert.equal(isCandidate({ ...developer, description: 'Je werkt als zelfstandige.' }, defaults, now), false);
  assert.equal(isCandidate({ ...developer, description: 'Voor een zelfstandig ondernemer.' }, defaults, now), true);
  assert.equal(isCandidate({ ...developer, employmentType: 'Freelance' }, defaults, now), true);
});

test('scores weighted keywords and proximity, and rejects distant or unknown locations', () => {
  const config = {
    ...defaults, maxDistanceKm: 20,
    keywords: [
      { terms: ['nodejs', 'node.js', 'node'], weight: 3 },
      { terms: ['reactjs', 'react.js', 'react'], weight: 3 },
      { terms: ['python'], weight: 1 }
    ]
  };
  assert.ok(distanceKm(defaults.origin, { latitude: 52.3676, longitude: 4.9041 }) > 20);
  const best = rankJob(job, defaults.origin, config);
  assert.ok(best);
  assert.equal(best.score, 95);
  assert.equal(best.bin, 'high');
  assert.deepEqual(best.matchedKeywords, ['nodejs', 'reactjs', 'python']);
  const further = rankJob(job, { latitude: 52.18, longitude: 5.1214 }, config);
  assert.ok(further);
  assert.ok(further.score < best.score);
  assert.equal(rankJob(job, { latitude: 52.3676, longitude: 4.9041 },
    config), null);
  assert.equal(rankJob(job, null, config), null);
  const low = rankJob({ ...job, title: 'Freelance developer', description: 'not nodejsplus' },
    { latitude: 52.25, longitude: 5.1214 }, config);
  assert.equal(low, null);
  const python = rankJob({ ...job, title: 'Freelance Python developer', description: '' },
    { latitude: 52.25, longitude: 5.1214 }, config);
  assert.ok(python);
  assert.equal(python.bin, 'low');
  assert.deepEqual(python.matchedKeywords, ['python']);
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
    await writeFile(path, JSON.stringify({
      sources: [{ type: 'adzuna', query: 'react', queries: ['python'] }]
    }));
    await assert.rejects(loadConfig(path), /Use query or queries/);
    await writeFile(path, JSON.stringify({ sources: [{ type: 'adzuna', queries: ['  '] }] }));
    await assert.rejects(loadConfig(path), /queries/);
    await writeFile(path, JSON.stringify({ sources: [{ type: 'arbeitnow', queries: ['react'] }] }));
    await assert.rejects(loadConfig(path), /does not support multiple/);
    await writeFile(path, JSON.stringify({
      includeRemoteNetherlands: false, sources: [{ type: 'adzuna', queries: ['react', 'python'] }]
    }));
    const multiQuery = await loadConfig(path);
    assert.equal(multiQuery.includeRemoteNetherlands, false);
    assert.deepEqual(multiQuery.sources[0].queries, ['react', 'python']);
    const queries = Array.from({ length: 20 }, (_, index) => `developer ${index}`);
    await writeFile(path, JSON.stringify({ sources: [{ type: 'adzuna', queries }] }));
    assert.deepEqual((await loadConfig(path)).sources[0].queries, queries);
    await writeFile(path, JSON.stringify({ sources: [{ type: 'adzuna', queries: [...queries, 'extra'] }] }));
    await assert.rejects(loadConfig(path), /queries/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('default configuration enables all online adapters, but not file imports', async () => {
  const config = await loadConfig();
  assert.deepEqual(config.sources.map(source => source.type).sort(),
    Object.keys(scanners).filter(type => type !== 'json').sort());
  assert.ok(scanners['freelancer-nl']);
  assert.equal(scanners['freelancer-com'], undefined);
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
      return { ok: true, json: async () => [{
        lat: '52.0907', lon: '5.1214', addresstype: 'municipality', address: { country_code: 'nl' }
      }] };
    });
    const cachePath = join(dir, 'cache.json');
    const geocode = createGeocoder(defaults.geocoding, cachePath);
    assert.deepEqual(await geocode('Utrecht'), { latitude: 52.0907, longitude: 5.1214 });
    const cachedCity = JSON.parse(await readFile(cachePath, 'utf8'))['nl:utrecht'];
    assert.equal(cachedCity.resolution.confidence, 'approximate');
    assert.deepEqual(await geocode('utrecht'), { latitude: 52.0907, longitude: 5.1214 });
    assert.equal(await geocode(''), null);
    const nextScan = createGeocoder(defaults.geocoding, cachePath);
    assert.deepEqual(await nextScan('Utrecht'), { latitude: 52.0907, longitude: 5.1214 });
    assert.equal(requests, 1);
    const otherCountry = createGeocoder({ ...defaults.geocoding, countryCode: 'de' }, cachePath);
    await otherCountry('Utrecht');
    assert.equal(requests, 2);
    await writeFile(cachePath, JSON.stringify({
      'nl:utrecht': {
        point: { latitude: 52.0907, longitude: 5.1214 },
        timestamp: Date.now() - 31 * 86400000, countryCode: 'nl'
      }
    }));
    await createGeocoder(defaults.geocoding, cachePath)('Utrecht');
    assert.equal(requests, 3);
  } finally {
    globalThis.fetch = original;
    await rm(dir, { recursive: true, force: true });
  }
});

test('geocoding rejects Swiss Bern instead of reusing an unverified Dutch namesake', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gigs-bern-'));
  const cachePath = join(dir, 'cache.json');
  try {
    const legacyCache = {
      'nl:bern': {
        point: { latitude: 51.7481467, longitude: 5.1655953 }, timestamp: Date.now()
      }
    };
    await writeFile(cachePath, JSON.stringify(legacyCache));
    const fetchMock = test.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input);
      assert.equal(url.searchParams.get('q'), 'Bern');
      assert.equal(url.searchParams.has('countrycodes'), false);
      assert.equal(url.searchParams.get('addressdetails'), '1');
      return Response.json([{
        lat: '46.948', lon: '7.4474', address: { country_code: 'ch' }
      }]);
    });
    try {
      const geocode = createGeocoder(defaults.geocoding, cachePath);
      assert.equal(await geocode('Bern'), null);
      assert.equal(fetchMock.mock.callCount(), 1);
      const cached = JSON.parse(await readFile(cachePath, 'utf8'))['nl:bern'];
      assert.equal(cached.resolution.countryCode, 'ch');
      assert.equal(await geocode('Bern'), null);
      assert.equal(fetchMock.mock.callCount(), 1);
    } finally {
      fetchMock.mock.restore();
    }
    const bern = { latitude: 46.948, longitude: 7.4474 };
    assert.ok(distanceKm(defaults.origin, bern) > 500);
    assert.equal(rankJob(job, bern, { ...defaults, maxDistanceKm: 100 }), null);
  } finally {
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
      { ...currentJob, title: 'Hoofdmonteur Warmtepompen', description: 'Je helpt monteurs zelfstandig te werken.',
        url: 'https://example.com/installer', company: 'Example', employmentType: 'Full Time' },
      { ...currentJob, title: 'Freelance Python', description: '', url: 'https://example.com/2' },
      { ...currentJob, company: 'Example' }, { ...currentJob, company: 'Example' },
      { ...currentJob, url: 'https://example.com/old', publishedAt: '2020-01-01' },
      { ...currentJob, url: 'https://example.com/future', publishedAt: new Date(Date.now() + 86400000).toISOString() },
      { ...currentJob, url: 'https://example.com/undated', publishedAt: '' },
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
    assert.deepEqual(stored.candidates.map((listing: Job) => listing.url), [
      'https://example.com/far'
    ]);
    assert.equal(stored.sources[0].fetched, 8);
    assert.equal(stored.sources[0].candidates, 4);
    assert.equal(stored.sources[0].matched, 2);
    assert.equal(stored.sources[0].failed, false);
    assert.equal(stored.sources[0].duplicates, 1);
    assert.equal(stored.sources[0].rejectionCounts['outside-radius'], 1);
    assert.ok(stored.rejections.some((item: { reasons: string[] }) => item.reasons.includes('missing-date')));
    assert.match(result.stderr, /Fetching|Fetched/);
    assert.match(result.stderr, /Evaluating/);
    const html = await readFile(join(dir, 'data/results.html'), 'utf8');
    assert.match(html, /Freelance Node.js and React developer/);
    const candidateSection = html.slice(html.indexOf('<section aria-labelledby="candidates">'));
    assert.doesNotMatch(candidateSection, /https:\/\/example.com\/(old|future|undated)/);
    assert.match(html, /Rejected listings/);
    assert.match(candidateSection, /Candidates \(1\)/);
    assert.match(candidateSection, /https:\/\/example.com\/far/);
    assert.ok(stored.jobs.every((listing: Job) => listing.publishedAt === currentJob.publishedAt));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('public listing parsers preserve original dates and only recent listings pass the filters', async () => {
  const freelanceJobs = freelanceNl.parse(JSON.parse(await readFile(
    new URL('./fixtures/freelance-nl.json', import.meta.url), 'utf8')));
  const linkedinJobs = linkedin.parse(await readFile(new URL('./fixtures/linkedin.html', import.meta.url), 'utf8'));
  assert.deepEqual(freelanceJobs.map(listing => listing.publishedAt), ['2020-01-01T10:00:00Z', '2026-12-10T10:00:00Z']);
  assert.equal(freelanceJobs[1].description?.trim(), 'React & Node.js.');
  assert.equal(freelanceJobs[1].url, 'https://www.freelance.nl/opdracht/101-react-developer');
  assert.deepEqual(linkedinJobs.map(listing => listing.publishedAt), ['2020-01-01', '2026-12-10']);
  assert.equal(linkedinJobs[1].company, 'Example & Company');
  assert.equal(linkedinJobs[1].url, 'https://nl.linkedin.com/jobs/view/react-role-101');
  for (const listings of [freelanceJobs, linkedinJobs]) {
    const candidates = listings.filter(listing => isCandidate(listing, defaults, now));
    assert.equal(candidates.length, 1);
    assert.match(candidates[0].title, /React/);
  }
  assert.equal(isCandidate({ ...freelanceJobs[1], publishedAt: '' }, defaults, now), false);
  assert.throws(() => linkedin.parse('<html><body>Sign in</body></html>'), /recognizable/);
  assert.throws(() => freelanceNl.parse({ errors: [{ message: 'Unavailable' }] }), /GraphQL/);
});

test('Freep excludes detachment-only and closed jobs and retains the actual publication date', async () => {
  const listing = {
    slug: 'react-developer', title: 'React developer', deta: false, status: 'open',
    company_name: 'Example', location_name: 'Utrecht', content: '<p>React</p><p>Node.js</p>',
    created_date: '2026-12-10T09:00:00+01:00'
  };
  const jobs = freep.parse([
    listing,
    { ...listing, slug: 'old', created_date: '2020-01-01T09:00:00+01:00' },
    { ...listing, slug: 'detachment', deta: true },
    { ...listing, slug: 'closed', status: 'closed' }
  ]);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].publishedAt, listing.created_date);
  assert.equal(jobs[0].location, 'Utrecht');
  assert.equal(jobs[0].url, 'https://www.freep.nl/opdracht/react-developer');
  assert.equal(jobs.filter(listing => isCandidate(listing, defaults, now)).length, 1);
  assert.equal(rankJob(jobs[0], defaults.origin, defaults)?.matchedKeywords.length, 2);

  const original = globalThis.fetch;
  const requests: string[] = [];
  try {
    globalThis.fetch = async input => {
      const url = input instanceof Request ? input.url : String(input);
      requests.push(url);
      return Response.json(url.endsWith('/assignments')
        ? [{ ...listing, deta: true }, { ...listing, slug: 'unrelated', title: 'Accountant' }, listing]
        : listing);
    };
    const fetched = await scanSource({ type: 'freep', query: 'react' });
    assert.equal(fetched.length, 1);
    assert.deepEqual(requests, [
      'https://api.freep.nl/v1/assignments', 'https://api.freep.nl/v1/assignment/react-developer/'
    ]);
  } finally {
    globalThis.fetch = original;
  }
});

test('excludes explicit no-ZZP and payroll-only roles without excluding ZZP-only projects', () => {
  for (const description of [
    'React developer, geen zzp.',
    'Freelance React developer. Niet geschikt voor ZZP.',
    "React developer. Deze rol is alleen beschikbaar voor ZZP'ers die op de payroll bij ons komen.",
    'React developer. ZZP uitsluitend via payroll mogelijk.',
    'React developer. Inzet van zzp is niet toegestaan.'
  ]) {
    assert.equal(isCandidate({ ...job, description }, defaults, now), false, description);
  }
  assert.equal(isCandidate({
    ...job, description: "Deze opdracht is alleen geschikt voor ZZP'ers. Doorlenen vanuit een detacheerder is niet toegestaan."
  }, defaults, now), true);
  assert.equal(isCandidate({ ...job, description: 'ZZP of payroll mogelijk.' }, defaults, now), true);
});

test('Freelancer.nl reads scoped microdata and excludes expired or undated assignments', async () => {
  const html = await readFile(new URL('./fixtures/freelancer-nl.html', import.meta.url), 'utf8');
  const url = 'https://freelancer.nl/opdrachten/utrecht/react-developer-12345678';
  const parse = (page: string) => freelancerNl.parse([{ url, html: page }]);
  const [listing] = parse(html);
  assert.equal(listing.publishedAt, '2026-12-10');
  assert.equal(listing.location, 'Utrecht');
  assert.equal(parse(html.replace('>Utrecht<', '>Remote<'))[0].location, 'Remote');
  assert.equal(listing.description, 'React & Node.js. Freelance opdracht.');
  assert.equal(isCandidate(listing, defaults, now), true);
  assert.deepEqual(parse(html.replace('2099-01-01', '2020-01-01')), []);
  assert.deepEqual(parse(html.replace('>Open<', '>Gesloten<')), []);
  const undated = parse(html.replace('datetime="2026-12-10 14:30:45"', ''));
  assert.equal(isCandidate(undated[0], defaults, now), false);
  assert.throws(() => parse('<h1>Sign in</h1>'), /recognizable/);
  assert.throws(() => freelancerNl.parse([{ url: 'https://example.com/opdrachten/job', html }]),
    /Unexpected job link/);
});

test('Hoofdkraan preserves original dates despite recent modifications and filters non-open jobs', async () => {
  const html = await readFile(new URL('./fixtures/hoofdkraan.html', import.meta.url), 'utf8');
  const url = 'https://www.hoofdkraan.nl/j/react-developer/12345';
  const parse = (page: string) => hoofdkraan.parse([{ url, html: page }]);
  const [listing] = parse(html);
  assert.equal(listing.publishedAt, '2026-12-10');
  assert.equal(listing.location, 'Utrecht');
  assert.match(listing.description ?? '', /React & Node.js/);
  assert.equal(isCandidate(listing, defaults, now), true);
  assert.equal(isCandidate(parse(html.replace('2026/12/10', '2020/01/01'))[0], defaults, now), false);
  assert.deepEqual(parse(html.replace('Status:</span> Open', 'Status:</span> Gepauzeerd')), []);
  assert.deepEqual(parse(html.replace('2099/01/01', '2020/01/01')), []);
  assert.throws(() => parse('<h1>Sign in</h1>'), /missing its status/);
});

test('Striive uses publishedDate, not updatedAt, and excludes permanent, closed and expired jobs', async () => {
  const payload = JSON.parse(await readFile(new URL('./fixtures/striive.json', import.meta.url), 'utf8'));
  const [listing] = striive.parse(payload);
  assert.equal(listing.publishedAt, '2026-12-10');
  assert.equal(listing.url, 'https://striive.com/nl/opdrachten?id=c10f128e-8cdf-47a8-bbdc-77a5465262e7');
  assert.equal(isCandidate(listing, defaults, now), true);
  for (const changes of [
    { permanentJob: true }, { status: 3 }, { jobStatus: 3 }, { closingDateClient: '2020-01-01' }
  ]) {
    assert.deepEqual(striive.parse({ ...payload, data: [{ ...payload.data[0], ...changes }] }), []);
  }
  const old = striive.parse({ ...payload, data: [{ ...payload.data[0], publishedDate: '2020-01-01' }] });
  assert.equal(isCandidate(old[0], defaults, now), false);
  const undated = striive.parse({ ...payload, data: [{ ...payload.data[0], publishedDate: null }] });
  assert.equal(isCandidate(undated[0], defaults, now), false);
  assert.throws(() => striive.parse({ data: [] }));
});

test('Planet Interim reads public structured descriptions and excludes detachment and expired jobs', async () => {
  const html = await readFile(new URL('./fixtures/planet-interim.html', import.meta.url), 'utf8');
  const url = 'https://planetinterim.nl/react-developer/12345/p13/default.html';
  const parse = (page: string) => planetInterim.parse([{ url, html: page }]);
  const [listing] = parse(html);
  assert.equal(listing.publishedAt, '2026-12-10');
  assert.equal(listing.location, 'Utrecht');
  assert.equal(listing.description, 'Node.js & React. ZZP toegestaan.');
  assert.equal(isCandidate(listing, defaults, now), true);
  assert.deepEqual(parse(html.replace('"title": "React developer"', '"title": "React developer (detach.)"')), []);
  assert.deepEqual(parse(html.replace('2099-01-01', '2020-01-01')), []);
  assert.equal(isCandidate(parse(html.replace('2026-12-10', '2020-01-01'))[0], defaults, now), false);
  assert.throws(() => parse('<h1>Sign in</h1>'), /recognizable/);
});

test('new adapters request public search pages, paginate supported sites and reject unexpected HTML', async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  try {
    const freelancerHtml = await readFile(new URL('./fixtures/freelancer-nl.html', import.meta.url), 'utf8');
    const hoofdkraanHtml = await readFile(new URL('./fixtures/hoofdkraan.html', import.meta.url), 'utf8');
    globalThis.fetch = async input => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      requests.push(url.href);
      if (url.pathname === '/opdrachten' && url.hostname === 'freelancer.nl') {
        return new Response('<div class="list-results"><a href="/opdrachten/utrecht/react-developer-12345678">Bekijk en Reageer</a></div>');
      }
      if (url.hostname === 'freelancer.nl') return new Response(freelancerHtml);
      if (url.pathname.startsWith('/opdrachten/')) {
        return new Response(`<div class="projectResult"><h2><a href="/j/react-developer/12345">React</a></h2>
          <div><span>Status:</span> Open</div></div>
          <div class="projectResult"><h2><a href="/j/paused/67890">React</a></h2>
          <div><span>Status:</span> Gepauzeerd</div></div>`);
      }
      if (url.hostname === 'www.hoofdkraan.nl') return new Response(hoofdkraanHtml);
      return Response.json({ total: 0, data: [] });
    };
    const freelancer = await scanSource({ type: 'freelancer-nl', pages: 2, query: 'react' });
    const hoofdkraanJobs = await scanSource({ type: 'hoofdkraan', pages: 2, query: 'react' });
    await scanSource({ type: 'striive', query: 'python' });
    assert.equal(freelancer.length, 2);
    assert.equal(hoofdkraanJobs.length, 2);
    assert.equal(new URL(requests[2]).searchParams.get('page'), '2');
    assert.equal(new URL(requests[4]).searchParams.get('q'), 'react');
    assert.equal(new URL(requests[6]).searchParams.get('offset'), '10');
    assert.equal(new URL(requests[8]).searchParams.get('query'), 'python');
    assert.equal(new URL(requests[8]).searchParams.get('open'), 'true');
    assert.ok(!requests.some(url => url.includes('/paused/')));
    globalThis.fetch = async () => new Response('<h1>Sign in</h1>');
    for (const type of ['freelancer-nl', 'hoofdkraan', 'planet-interim']) {
      await assert.rejects(scanSource({ type }), /recognizable/);
    }
    const dir = await mkdtemp(join(tmpdir(), 'gigs-pages-'));
    try {
      const path = join(dir, 'config.json');
      for (const type of ['striive', 'planet-interim']) {
        await writeFile(path, JSON.stringify({ sources: [{ type, pages: 2 }] }));
        await assert.rejects(loadConfig(path), /only one page/);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = original;
  }
});

test('public listing scanners send search filters and page offsets without authentication', async () => {
  const original = globalThis.fetch;
  const requests: { url: string; init?: RequestInit }[] = [];
  try {
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      requests.push({ url, init });
      return url.includes('linkedin.com')
        ? new Response('<!doctype html>')
        : Response.json({ data: { publicSearch: { results: [] } } });
    };
    await scanSource({ type: 'freelance-nl', pages: 2, query: 'react' });
    await scanSource({ type: 'linkedin', pages: 2, query: 'freelance react' });
    const first = JSON.parse(String(requests[0].init?.body));
    const second = JSON.parse(String(requests[1].init?.body));
    assert.deepEqual(first.variables.query.searchTags, ['react']);
    assert.equal(first.variables.sortMethod, 'newest');
    assert.equal(first.variables.offset, 0);
    assert.equal(second.variables.offset, 15);
    assert.equal(new URL(requests[2].url).searchParams.get('keywords'), 'freelance react');
    assert.equal(new URL(requests[3].url).searchParams.get('start'), '10');
    assert.ok(requests.every(request => !new Headers(request.init?.headers).has('Authorization')));
  } finally {
    globalThis.fetch = original;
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
    assert.equal(stored.sources[1].failed, true);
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
  const dutch = arbeitnowNl.parse(await readFixture('arbeitnow'));
  assert.equal(dutch[0].source, 'Arbeitnow.nl');
  assert.throws(() => arbeitnow.parse({ data: [{ title: 2 }] }));
  assert.throws(() => adzuna.parse({ results: 'invalid' }));
});

test('Dutch Arbeitnow scanner fetches the Netherlands API with pagination', async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  try {
    globalThis.fetch = mockFetch(async url => {
      requests.push(url.href);
      return { ok: true, json: async () => ({ data: [] }) };
    });
    assert.deepEqual(await scanSource({ type: 'arbeitnow-nl', pages: 2 }), []);
    assert.deepEqual(requests, [
      'https://www.arbeitnow.nl/api/job-board-api?page=1',
      'https://www.arbeitnow.nl/api/job-board-api?page=2'
    ]);
  } finally {
    globalThis.fetch = original;
  }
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
  const html = renderResults({
    scannedAt: 'now', failures: ['<bad>'], jobs: [ranked],
    candidates: [{ ...job, title: '<script>Candidate</script>', url: 'https://example.com/candidate' }]
  });
  assert.match(html, /Incomplete scan/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;bad&gt;/);
  assert.ok(html.indexOf('https://example.com/candidate') > html.indexOf('<h2 id="candidates">'));
  assert.ok(html.indexOf('<h2 id="candidates">') > html.indexOf('&lt;script&gt;freelance&lt;/script&gt;'));
  assert.match(html, /&lt;script&gt;Candidate&lt;\/script&gt;/);
  assert.match(renderResults({ scannedAt: 'now', failures: [], jobs: [], candidates: [] }), /No candidates found/);
});

test('HTML formats platform timestamps in Amsterdam time while preserving date-only precision', () => {
  const instant = '2026-12-11T13:30:45.000Z';
  const dates = [
    { source: 'Arbeitnow', publishedAt: Date.parse(instant) },
    { source: 'Adzuna', publishedAt: '2026-12-11T13:30:45Z' },
    { source: 'Freelance.nl', publishedAt: '2026-12-11T13:30:45.000Z' },
    { source: 'Freep', publishedAt: '2026-12-11T14:30:45.000000+01:00' }
  ];
  for (const date of dates) {
    const listing = { ...job, ...date };
    const ranked = rankJob(listing, defaults.origin, defaults);
    assert.ok(ranked);
    const html = renderResults({ scannedAt: instant, failures: [], jobs: [ranked],
      candidates: [{ ...listing, url: 'https://example.com/candidate-date' }] });
    const published = Array.from(html.matchAll(/Published: (<time.*?<\/time>)/g), match => match[1]);
    assert.equal(published.length, 2);
    for (const rendered of published) {
      assert.match(rendered, /datetime="2026-12-11T13:30:45.000Z"/);
      assert.match(rendered, />11 december 2026.*14:30.*CET<\/time>/);
    }
    assert.match(html, /Scanned <time datetime="2026-12-11T13:30:45.000Z">/);
  }
  const html = renderResults({
    scannedAt: instant, failures: [], jobs: [],
    candidates: [{ ...job, source: 'LinkedIn', publishedAt: '2026-12-11' }]
  });
  assert.match(html, /Published: <time datetime="2026-12-11">11 december 2026<\/time>/);
});

test('HTML date formatting handles daylight saving and explicitly labels invalid dates', () => {
  const html = renderResults({
    scannedAt: '2026-07-01T22:30:00Z', failures: [], jobs: [],
    candidates: [{ ...job, publishedAt: 'invalid' }]
  });
  assert.match(html, /Scanned <time.*?>2 juli 2026.*00:30.*CEST<\/time>/);
  assert.match(html, /Published: Unknown date/);
  assert.doesNotMatch(html, /Invalid Date/);
});
