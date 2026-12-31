import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { defaults } from '../src/config.js';
import { assessJob, locationRejections } from '../src/match.js';
import { hoofdkraan } from '../src/scanners/hoofdkraan.js';
import { createRemotive } from '../src/scanners/remotive.js';
import { twine } from '../src/scanners/twine.js';

const config = {
  ...defaults,
  keywords: [{ terms: ['design'], weight: 1 }]
};
const now = Date.parse('2026-12-28T15:00:00Z');

test('Twine uses the original posting date, country requirements and job title', () => {
  const html = `<div itemscope itemtype="https://schema.org/JobPosting">
    <div itemprop="title" content="Freelance Graphic Designer"></div>
    <div itemprop="datePosted" content="2026-12-27T15:16:10+00:00"></div>
    <div itemprop="validThrough" content="2099-01-10T23:59:59+00:00"></div>
    <div itemprop="employmentType" content="CONTRACTOR"></div>
    <div itemprop="jobLocationType" content="TELECOMMUTE"></div>
    <div itemprop="applicantLocationRequirements"><span itemprop="name" content="Netherlands"></span></div>
    <h1 title="Logo design">Logo design<span>Urgent</span></h1>
    <div itemprop="description"><p>Design a logo.</p><p>Remote work.</p></div>
  </div>`;
  const url = 'https://www.twine.net/projects/example';
  const [job] = twine.parse([{ url, html }]);
  assert.equal(job.title, 'Logo design');
  assert.equal(job.publishedAt, '2026-12-27T15:16:10+00:00');
  assert.match(job.description ?? '', /logo\.\s+Remote/);
  assert.deepEqual(locationRejections(assessJob(job, config, now).job, null, config), []);
  const [other] = twine.parse([{ url, html: html.replace('Netherlands', 'United States') }]);
  assert.equal(assessJob(other, config, now).job.evidence?.remoteNetherlands, false);
  const [missing] = twine.parse([{ url, html: html.replace('2026-12-27T15:16:10+00:00', '') }]);
  assert.ok(assessJob(missing, config, now).reasons.includes('missing-date'));
  const [old] = twine.parse([{ url, html: html.replace('2026-12-27T15:16:10+00:00', '2020-01-01T00:00:00Z') }]);
  assert.ok(assessJob(old, config, now).reasons.includes('too-old'));
});

test('Twine fetches only first-party jobs, and Hoofdkraan searches configured categories', async () => {
  const requests: string[] = [];
  const mock = test.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url.href);
    if (url.hostname === 'www.twine.net') {
      return new Response('<section data-testid="jobs-day"><article><a href="/projects/one">One</a>' +
        '<a href="https://other.example/job">External</a></article></section>');
    }
    return new Response('<div class="projectResult"><a href="/j/one/1">One</a><div><span>Status:</span> Open</div></div>');
  });
  try {
    await twine.fetch({ type: 'twine', categories: ['graphic-designers'] }, 2, {});
    await hoofdkraan.fetch({ type: 'hoofdkraan', categories: ['websites-en-applicaties', 'design-en-multimedia'] }, 1, {});
    assert.ok(requests.some(url => url.includes('/jobs/graphic-designers?page=2')));
    assert.ok(requests.some(url => url.includes('/opdrachten/design-en-multimedia')));
    assert.ok(requests.some(url => url.includes('/opdrachten/websites-en-applicaties')));
    assert.ok(!requests.some(url => url.includes('other.example')));
    assert.equal(requests.filter(url => url.includes('/j/one/1')).length, 1);
  } finally {
    mock.mock.restore();
  }
});

test('default Hoofdkraan and Twine searches target profile categories', async () => {
  const requests: string[] = [];
  const mock = test.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url.pathname);
    return new Response(url.hostname === 'www.twine.net' ? 'No jobs here yet' : 'geen opdrachten gevonden');
  });
  try {
    const hoofdkraanSource = defaults.sources.find(source => source.type === 'hoofdkraan');
    const twineSource = defaults.sources.find(source => source.type === 'twine');
    assert.ok(hoofdkraanSource && twineSource);
    await hoofdkraan.fetch(hoofdkraanSource, 1, {});
    await twine.fetch(twineSource, 1, {});
    assert.deepEqual(requests, [
      '/opdrachten/design-en-multimedia',
      '/opdrachten/advies-en-consultancy',
      '/opdrachten/websites-en-applicaties',
      '/jobs/ui-ux-designers',
      '/jobs/graphic-designers',
      '/jobs/product-designers'
    ]);
  } finally {
    mock.mock.restore();
  }
});

test('Remotive caches its feed and retains country and freelance evidence without guessing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'remotive-test-'));
  const path = join(dir, 'cache.json');
  const payload = { jobs: [{
    title: 'Graphic design', url: 'https://remotive.com/remote-jobs/design/1',
    publication_date: '2026-12-27T10:00:00', candidate_required_location: 'Netherlands',
    description: '<p>Freelance design.</p>', job_type: 'contract'
  }] };
  const mock = test.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  try {
    const scanner = createRemotive(path);
    const first = await scanner.fetch({ type: 'remotive' }, 1, {});
    const second = await scanner.fetch({ type: 'remotive' }, 1, {});
    assert.equal(mock.mock.callCount(), 1);
    assert.deepEqual(first, second);
    const [job] = scanner.parse(first);
    assert.equal(job.publishedAt, '2026-12-27');
    assert.equal(assessJob(job, config, now).job.evidence?.remoteNetherlands, true);
    assert.ok(assessJob({ ...job, description: 'Design work' }, config, now).reasons.includes('not-freelance'));
    const cached = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...cached, fetchedAt: Date.now() - 6 * 60 * 60 * 1000 }));
    await scanner.fetch({ type: 'remotive' }, 1, {});
    assert.equal(mock.mock.callCount(), 2);
  } finally {
    mock.mock.restore();
    await rm(dir, { recursive: true, force: true });
  }
});
