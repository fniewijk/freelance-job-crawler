import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as flush } from 'node:timers/promises';
import { collectSource } from '../src/scanners/index.js';
import { linkedin } from '../src/scanners/linkedin.js';
import type { SourceProgress } from '../src/scanners/index.js';

const html = await readFile(new URL('./fixtures/linkedin.html', import.meta.url), 'utf8');

test('LinkedIn spaces query request starts at least five seconds apart', async context => {
  const start = Date.parse('2026-12-12T00:00:00Z');
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  const requests: number[] = [];
  context.mock.method(globalThis, 'fetch', async () => {
    requests.push(Date.now());
    return new Response(html);
  });
  const result = collectSource({ type: 'linkedin', queries: ['react', 'python', 'node'] });
  await flush();
  assert.deepEqual(requests, [start]);
  context.mock.timers.tick(4999);
  await flush();
  assert.equal(requests.length, 1);
  context.mock.timers.tick(1);
  await flush();
  assert.deepEqual(requests, [start, start + 5000]);
  context.mock.timers.tick(5000);
  assert.deepEqual((await result).errors, []);
  assert.deepEqual(requests, [start, start + 5000, start + 10000]);
});

test('LinkedIn backs off for 30 seconds and stops remaining queries after repeated 429s', async context => {
  const start = Date.parse('2026-12-12T01:00:00Z');
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  const requests: number[] = [];
  const progress: SourceProgress[] = [];
  context.mock.method(globalThis, 'fetch', async () => {
    requests.push(Date.now());
    return requests.length === 1 ? new Response(html) : new Response('', { status: 429 });
  });
  const pending = collectSource({ type: 'linkedin', queries: ['react', 'python', 'node'] },
    {}, event => progress.push(event));
  await flush();
  context.mock.timers.tick(5000);
  await flush();
  assert.equal(requests.length, 2);
  context.mock.timers.tick(29999);
  await flush();
  assert.equal(requests.length, 2);
  context.mock.timers.tick(1);
  const result = await pending;
  assert.deepEqual(requests, [start, start + 5000, start + 35000]);
  assert.deepEqual(result.jobs, linkedin.parse(html));
  assert.match(result.errors.join(' '), /429.*skipped 1/s);
  assert.deepEqual(progress.map(event => [event.query, !!event.skipped]),
    [['react', false], ['python', false], ['node', true]]);
});

test('LinkedIn honors Retry-After seconds/dates and backs off for invalid headers', async context => {
  for (const [index, seconds] of [10, 20, 30].entries()) {
    await context.test(String(seconds), async child => {
      const start = Date.parse('2026-12-12T02:00:00Z') + index * 3600000;
      child.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
      const requests: number[] = [];
      child.mock.method(globalThis, 'fetch', async () => {
        requests.push(Date.now());
        return requests.length === 1
          ? new Response('', { status: 429, headers: {
            'Retry-After': index === 0 ? String(seconds)
              : index === 1 ? new Date(start + seconds * 1000).toUTCString() : '-1'
          } })
          : new Response(html);
      });
      const pending = linkedin.fetch({ type: 'linkedin' }, 1, {});
      await flush();
      child.mock.timers.tick(seconds * 1000 - 1);
      await flush();
      assert.equal(requests.length, 1);
      child.mock.timers.tick(1);
      await pending;
      assert.deepEqual(requests, [start, start + seconds * 1000]);
    });
  }
});

test('LinkedIn stops instead of retrying early when Retry-After exceeds the wait budget', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-12T05:00:00Z') });
  const request = context.mock.method(globalThis, 'fetch', async () =>
    new Response('', { status: 429, headers: { 'Retry-After': '121' } }));
  const result = await collectSource({ type: 'linkedin', queries: ['react', 'python'] });
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(result.jobs, []);
  assert.match(result.errors.join(' '), /429.*skipped 1/s);
});
