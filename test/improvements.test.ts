import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../src/config.js';
import { assessJob, isCandidate, locationRejections, rankJob } from '../src/match.js';
import { canonicalUrl, deduplicateJobs } from '../src/deduplicate.js';
import { collectSource, scanners, sourceQueries } from '../src/scanners/index.js';
import { sourceHealthWarnings } from '../src/health.js';
import { ProgressBar } from '../src/progress.js';
import { crawl } from '../src/crawl.js';
import { jsonFile } from '../src/scanners/json.js';
import type { Job, SourceSummary } from '../src/types.js';

const now = Date.parse('2026-12-11T12:00:00Z');
const job: Job = {
  title: 'Senior React developer', company: 'Example', location: 'Utrecht',
  url: 'https://example.com/jobs/123', source: 'Example', sourceKey: 'example',
  publishedAt: '2026-12-10', description: 'Freelance Node.js project.'
};

test('assessments retain rejection reasons and actual matching evidence', () => {
  const assessment = assessJob(job, defaults, now);
  assert.deepEqual(assessment.reasons, []);
  assert.equal(assessment.job.evidence?.workMode, 'unknown');
  assert.equal(assessment.job.evidence?.ageDays, 1);
  assert.ok(assessment.job.evidence?.keywords.some(match =>
    match.keyword === 'reactjs' && match.field === 'title' && match.text.includes('React')));
  assert.match(assessment.job.evidence?.freelance?.text ?? '', /Freelance/);
  const rejected = assessJob({
    ...job, title: 'Installer', description: 'Geen zzp.', publishedAt: ''
  }, defaults, now);
  assert.deepEqual(rejected.reasons, ['missing-date', 'no-keywords', 'no-zzp']);
  assert.ok(assessJob({ ...job, closingAt: '2020-01-01' }, defaults, now).reasons.includes('closed'));
  assert.ok(assessJob({ ...job, closingAt: 0 }, defaults, now).reasons.includes('closed'));
  assert.ok(assessJob({ ...job, closingAt: '2026-12-11' }, defaults,
    Date.parse('2026-12-11T23:30:00Z')).reasons.includes('closed'));
  assert.deepEqual(assessJob({ ...job, publishedAt: '2026-12-12' }, defaults,
    Date.parse('2026-12-11T23:30:00Z')).reasons, []);
});

test('title matches outrank incidental description matches', () => {
  const titleMatch = rankJob(job, defaults.origin, defaults);
  const descriptionMatch = rankJob({
    ...job, title: 'Senior developer', description: 'Freelance React and Node.js project.'
  }, defaults.origin, defaults);
  assert.ok(titleMatch && descriptionMatch);
  assert.ok(titleMatch.score > descriptionMatch.score);
});

test('only explicitly Netherlands-eligible fully remote jobs bypass distance', () => {
  const remote = {
    ...job, location: 'Remote, Netherlands', description: 'Fully remote freelance React project.'
  };
  const assessed = assessJob(remote, defaults, now).job;
  assert.equal(assessed.evidence?.remoteNetherlands, true);
  assert.equal(isCandidate(assessed, defaults, now), true);
  assert.deepEqual(locationRejections(assessed, null, defaults), []);
  const ranked = rankJob(assessed, null, defaults);
  assert.ok(ranked);
  assert.equal(ranked.distanceKm, null);
  assert.equal(ranked.remoteMatch, true);
  assert.equal(rankJob(assessed, null, { ...defaults, includeRemoteNetherlands: false }), null);
  for (const changes of [
    { location: 'Remote, United States' },
    { location: 'Hybrid, Netherlands' },
    { workMode: 'remote' as const, description: 'Freelance React project. Hybrid: two days onsite.' },
    { workMode: 'remote' as const, description: 'Freelance React project. Remote work is not possible.' },
    { workMode: 'remote' as const, description: 'Freelance React project. No remote work allowed.' },
    { workMode: 'remote' as const, description: 'Freelance React project. Two days per week in the office.' },
    { remoteCountries: ['NL'], description: 'Freelance React project. Netherlands applicants are excluded.' },
    { location: 'Remote', description: 'Freelance React project for a company in the Netherlands.' },
    { location: 'Netherlands', description: 'Freelance React project. Remote work is not possible.' }
  ]) {
    assert.equal(assessJob({ ...remote, ...changes }, defaults, now).job.evidence?.remoteNetherlands, false);
  }
  assert.deepEqual(locationRejections(job, {
    ...defaults.origin, confidence: 'region-only', countryCode: 'nl'
  }, defaults), ['region-only']);
});

test('deduplication groups tracking links and similar titles within and across platforms', () => {
  assert.equal(canonicalUrl('https://example.com/jobs/123/?utm_source=test#apply'),
    'https://example.com/jobs/123');
  assert.notEqual(canonicalUrl('https://example.com/jobs?id=1'), canonicalUrl('https://example.com/jobs?id=2'));
  const groups = deduplicateJobs([
    job,
    { ...job, url: `${job.url}?utm_source=test` },
    { ...job, source: 'Other', sourceKey: 'other', title: 'Freelance senior React engineer (m/w/d)',
      url: 'https://other.example/assignment/456' },
    { ...job, title: 'Senior React developer (interim)', url: 'https://example.com/jobs/interim' },
    { ...job, title: 'Junior React developer', url: 'https://example.com/jobs/junior' },
    { ...job, company: undefined, url: 'https://example.com/jobs/unknown1' },
    { ...job, company: undefined, url: 'https://example.com/jobs/unknown2' }
  ]);
  assert.equal(groups.length, 4);
  assert.equal(groups[0].originals?.length, 4);
  assert.equal(groups[0].duplicateCount, 3);
  assert.equal(groups[0].duplicateKind, 'likely');
  assert.equal(deduplicateJobs(groups).length, groups.length);
});

test('JSON imports validate provenance and evidence before grouping or rendering', () => {
  const grouped = deduplicateJobs([assessJob(job, defaults, now).job]);
  assert.deepEqual(jsonFile.parse(grouped), grouped);
  const imported = deduplicateJobs([{
    ...job, url: 'https://example.com/new-posting', originals: grouped[0].originals
  }]);
  assert.ok(imported[0].originals?.some(link => link.url === 'https://example.com/new-posting'));
  assert.throws(() => jsonFile.parse([{ ...job, originals: [null] }]), /originals/);
  assert.throws(() => jsonFile.parse([{ ...job, evidence: { keywords: 'react' } }]), /evidence/);
});

test('query expansion preserves successes when another search fails', async () => {
  assert.deepEqual(sourceQueries({ type: 'test', queries: ['React', 'react', 'Python'] }), ['React', 'Python']);
  const original = scanners.json;
  const progress: string[] = [];
  try {
    scanners.json = {
      paginated: true,
      fetch: async source => {
        if (source.query === 'broken') throw new Error('Public API unavailable');
        return [job];
      },
      parse: payload => {
        assert.ok(Array.isArray(payload));
        return payload;
      }
    };
    const result = await collectSource({
      type: 'json', queries: ['react', 'broken', 'node']
    }, {}, event => progress.push(event.query ?? ''));
    assert.equal(result.jobs.length, 2);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /broken.*Public API unavailable/);
    assert.deepEqual(progress, ['react', 'broken', 'node']);
  } finally {
    scanners.json = original;
  }
});

test('source health warns about sudden emptiness and missing dates without claiming failure', () => {
  const summary: SourceSummary = {
    source: 'example', fetched: 0, candidates: 0, matched: 0, failed: false, querySignature: 'same'
  };
  assert.match(sourceHealthWarnings(summary, [], { ...summary, fetched: 10 }).join(' '), /zero|0/i);
  assert.deepEqual(sourceHealthWarnings(summary, [], { ...summary, fetched: 10, querySignature: 'changed' }), []);
  assert.match(sourceHealthWarnings({ ...summary, fetched: 5 },
    [...Array.from({ length: 4 }, () => job), { ...job, publishedAt: '' }]).join(' '), /date/i);
  assert.deepEqual(sourceHealthWarnings({ ...summary, fetched: 6 },
    [...Array.from({ length: 5 }, () => job), { ...job, publishedAt: '' }]), []);
});

test('non-interactive progress is readable and contains no terminal control codes', () => {
  let output = '';
  const progress = new ProgressBar({ write: text => { output += text; }, isTTY: false });
  progress.update('Fetching', 1, 3);
  progress.update('Fetching', 3, 3);
  progress.finish('Complete');
  assert.match(output, /1\/3/);
  assert.match(output, /3\/3/);
  assert.match(output, /Complete/);
  assert.doesNotMatch(output, /\x1b|\r/);
  let terminal = '';
  const bar = new ProgressBar({ write: text => { terminal += text; }, isTTY: true });
  bar.update('Fetching', 1, 2);
  bar.log('Source warning');
  bar.finish('Complete');
  assert.match(terminal, /\[##########----------\] 1\/2 Fetching/);
  assert.ok(terminal.endsWith('Complete\n'));
});

test('crawl groups source copies, includes eligible remote work and continues after lookup/search failures', async () => {
  const first = scanners['test-first'];
  const second = scanners['test-second'];
  const local = { ...job, coordinates: defaults.origin };
  const remote = {
    ...job, title: 'Freelance Python engineer', company: 'Remote company',
    location: 'Remote, Netherlands', description: 'Fully remote Python project.',
    url: 'https://remote.example/jobs/789',
    originals: [{
      source: 'Archived board', sourceKey: 'archived',
      title: 'Freelance Python engineer', publishedAt: job.publishedAt,
      url: 'https://remote.example/jobs/789'
    }]
  };
  const errors: string[] = [];
  const lookups: unknown[] = [];
  try {
    scanners['test-first'] = {
      paginated: true,
      fetch: async source => {
        if (source.query === 'broken') throw new Error('Search temporarily unavailable');
        return [
          local, { ...local, url: `${local.url}?utm_source=query` },
          { ...job, location: 'Unresolvable', url: 'https://example.com/lookup-error' },
          { ...job, location: 'Unresolvable', url: 'https://example.com/lookup-error-2' },
          remote,
          { ...local, location: 'Bern', url: 'https://example.com/far',
            coordinates: { latitude: 46.948, longitude: 7.4474 } }
        ];
      },
      parse: payload => {
        assert.ok(Array.isArray(payload));
        return payload;
      }
    };
    scanners['test-second'] = {
      paginated: false,
      fetch: async () => [{ ...local, title: 'Senior React engineer', url: 'https://other.example/job/1' }],
      parse: payload => {
        assert.ok(Array.isArray(payload));
        return payload;
      }
    };
    const report = await crawl({ ...defaults, sources: [
      { type: 'test-first', queries: ['react', 'broken'] }, { type: 'test-second' }
    ] }, {
      now, resolveLocation: async location => {
        lookups.push(location);
        throw new Error('Location service temporarily unavailable');
      }, onError: message => errors.push(message)
    });
    assert.deepEqual(report.failures, ['test-first']);
    assert.equal(report.jobs.length, 2);
    assert.deepEqual(report.candidates?.map(candidate => candidate.url),
      ['https://example.com/lookup-error', 'https://example.com/far']);
    const localGroup = report.jobs.find(listing => listing.url === local.url);
    assert.equal(localGroup?.originals?.length, 3);
    assert.equal(localGroup?.duplicateKind, 'likely');
    assert.equal(report.jobs.find(listing => listing.url === remote.url)?.remoteMatch, true);
    assert.deepEqual(lookups, ['Unresolvable']);
    assert.ok(report.rejections?.some(item => item.reasons.includes('geocoding-error')));
    assert.ok(report.rejections?.some(item => item.reasons.includes('outside-radius')));
    assert.equal(errors.length, 2);
    assert.equal(report.sources?.[0].warnings?.length, 2);
    assert.equal(report.sources?.[0].matched, 2);
    assert.equal(report.sources?.[1].matched, 1);
  } finally {
    if (first) scanners['test-first'] = first;
    else delete scanners['test-first'];
    if (second) scanners['test-second'] = second;
    else delete scanners['test-second'];
  }
});
