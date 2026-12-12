import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { loadConfig } from './config.js';
import { crawl } from './crawl.js';
import { saveResults } from './results.js';
import { ProgressBar } from './progress.js';
import type { ScanResults } from './types.js';

const previousSchema = z.object({
  sources: z.array(z.object({
    source: z.string(), fetched: z.number(), candidates: z.number(), matched: z.number(),
    failed: z.boolean(), querySignature: z.string().optional()
  })).optional()
});

async function previousSources(): Promise<Pick<ScanResults, 'sources'> | undefined> {
  try {
    return previousSchema.parse(JSON.parse(await readFile('data/results.json', 'utf8')));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw new Error('Could not read the previous scan for source-health comparison.', { cause: error });
  }
}

async function main(args: string[]): Promise<void> {
  if (args.includes('--help')) {
    console.log('Usage: npm run scan -- [--config config.json]\nPrints matching freelance jobs as JSON. Progress and diagnostics go to stderr.');
    return;
  }
  if (args.length && (args.length !== 2 || args[0] !== '--config')) {
    throw new Error('Usage: npm run scan -- [--config config.json]');
  }
  const config = await loadConfig(args[1]);
  const previous = await previousSources();
  const progress = new ProgressBar();
  let report: ScanResults;
  try {
    report = await crawl(config, {
      previous,
      onProgress: (label, completed, total) => progress.update(label, completed, total),
      onError: message => progress.log(message)
    });
    progress.update('Saving JSON and HTML', 0, 1);
    await saveResults(report);
  } catch (error) {
    progress.finish('Crawler failed before completing the report.');
    throw error;
  }
  progress.finish(`Scan ${report.failures.length ? 'incomplete' : 'complete'}: ${report.jobs.length} unique matches.`);
  for (const source of report.sources ?? []) {
    console.error(`${source.source}: ${source.fetched} fetched, ${source.candidates} candidates, ${source.matched} saved groups, ${source.duplicates ?? 0} duplicates${source.failed ? ' (failed / incomplete)' : ''}`);
    for (const warning of source.warnings ?? []) console.error(`${source.source}: WARNING: ${warning}`);
  }
  console.error('Reports saved to data/results.json and data/results.html');
  console.log(JSON.stringify(report.jobs, null, 2));
  if (report.failures.length) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
