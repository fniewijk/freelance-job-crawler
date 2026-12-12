import test from 'node:test';
import assert from 'node:assert/strict';
import { renderResults } from '../src/results.js';
import type { RankedJob, ScanResults } from '../src/types.js';

const ranked: RankedJob = {
  source: 'Example board',
  title: 'Freelance TypeScript engineer',
  url: 'https://jobs.example.test/one',
  publishedAt: '2026-12-10T12:00:00Z',
  description: 'Build accessible offline reports.',
  location: 'Utrecht',
  score: 82,
  bin: 'high',
  distanceKm: null,
  remoteMatch: true,
  matchedKeywords: ['typescript'],
  evidence: {
    keywords: [{ keyword: 'typescript', field: 'title', text: 'TypeScript engineer' }],
    freelance: { field: 'title', text: 'Freelance' },
    workMode: 'remote',
    remoteNetherlands: true,
    ageDays: 2,
    location: {
      latitude: 52.09,
      longitude: 5.12,
      label: 'Utrecht',
      countryCode: 'NL',
      confidence: 'approximate'
    }
  },
  updatedAt: '2026-12-11',
  closingAt: '2026-12-20'
};

function render(overrides: Partial<ScanResults> = {}): string {
  return renderResults({
    scannedAt: '2026-12-12T00:00:00Z',
    failures: [],
    jobs: [ranked],
    ...overrides
  });
}

test('report renders escaped metadata, posting provenance and safe links', () => {
  const html = render({
    jobs: [{
      ...ranked,
      duplicateKind: 'likely',
      duplicateCount: 1,
      originals: [
        { url: 'https://jobs.example.test/one', source: 'Example board', title: 'First posting', publishedAt: ranked.publishedAt },
        { url: 'https://other.example.test/two', source: 'Other <board>', title: 'Second <posting>', publishedAt: '2026-12-09' },
        { url: 'javascript:alert(1)', source: 'Unsafe', title: 'Must not link', publishedAt: ranked.publishedAt }
      ],
      evidence: {
        ...ranked.evidence!,
        freelance: { field: 'description', text: '<freelance> evidence' }
      }
    }],
    sources: [{
      source: 'Example board',
      name: 'Board <name>',
      url: 'https://board.example.test',
      fetched: 8,
      candidates: 3,
      matched: 1,
      failed: false,
      duplicates: 2,
      queries: 4,
      rejectionCounts: { 'invalid-url': 1 },
      warnings: ['Warning <one>']
    }],
    settings: { origin: 'Utrecht', maxAgeDays: 14, maxDistanceKm: 20, includeRemoteNetherlands: true },
    warnings: ['Overall <warning>']
  });

  assert.match(html, /Likely duplicate group/);
  assert.match(html, /Original posting links \(3\)/);
  assert.match(html, /Second &lt;posting&gt;/);
  assert.match(html, /&lt;freelance&gt; evidence/);
  assert.match(html, /Updated:/);
  assert.match(html, /Closing date:/);
  assert.match(html, /Original publication age at scan: 2 days/);
  assert.match(html, /Resolved location:<\/strong> Utrecht, NL · confidence: approximate/);
  assert.match(html, /Remote match; distance is not applicable/);
  assert.doesNotMatch(html, /Approx\. 0\.0 km/);
  assert.match(html, /href="https:\/\/board\.example\.test\/"/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.match(html, /Warning &lt;one&gt;/);
  assert.match(html, /Overall &lt;warning&gt;/);
  assert.match(html, /Maximum distance<\/dt><dd>20 km/);
  assert.match(html, /Invalid posting URL: 1/);
});

test('report controls provide source, technology, work-mode filters and sorting without embedding data in script', () => {
  const html = render();
  assert.match(html, /id="search"/);
  assert.match(html, /id="source-filter"/);
  assert.match(html, /id="technology-filter"/);
  assert.match(html, /id="work-mode-filter"/);
  assert.match(html, /Score \(highest first\)/);
  assert.match(html, /Publication date \(newest first\)/);
  assert.match(html, /Distance \(nearest first\)/);
  assert.match(html, /<script defer>/);
  assert.match(html, /all listings remain available without JavaScript/);
  assert.match(html, /data-distance=""/);
  assert.match(html, /Remote match; distance is not applicable/);
});

test('rejected unsafe links are not clickable and candidates remain the final section', () => {
  const html = render({
    rejections: [{
      job: { ...ranked, title: '<invalid listing>', url: 'javascript:alert(1)' },
      reasons: ['invalid-url']
    }],
    candidates: [{ ...ranked, title: 'Candidate listing', url: 'https://jobs.example.test/candidate' }]
  });

  test('candidates exclude matches and their alternate posting links', () => {
    const html = render({
      jobs: [{
        ...ranked,
        originals: [{
          url: 'https://other.example.test/alternate', title: ranked.title, publishedAt: ranked.publishedAt
        }]
      }],
      candidates: [
        { ...ranked, title: 'Already matched' },
        { ...ranked, title: 'Matched tracking link', url: `${ranked.url}?utm_source=other` },
        { ...ranked, title: 'Matched alternate link', url: 'https://other.example.test/alternate' },
        { ...ranked, title: 'Remaining candidate', url: 'https://jobs.example.test/unmatched' }
      ]
    });
    const candidates = html.slice(html.indexOf('<section aria-labelledby="candidates">'));
    assert.match(candidates, /Candidates \(1\)/);
    assert.match(candidates, /<article class="candidate">/);
    assert.match(candidates, /Remaining candidate/);
    assert.doesNotMatch(candidates, /Already matched|Matched tracking link|Matched alternate link/);
  });

  assert.match(html, /Rejected listings \(1\)/);
  assert.match(html, /&lt;invalid listing&gt;/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.match(html, /Invalid posting URL/);
  const candidateSection = html.slice(html.indexOf('<section aria-labelledby="candidates">'));
  assert.match(candidateSection, /Candidates \(1\)/);
  assert.match(candidateSection, /Candidate listing/);
  assert.ok(html.indexOf('<section aria-labelledby="candidates">') > html.indexOf('Rejected listings'));
});
