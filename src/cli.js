import { loadConfig } from './config.js';
import { scanSource } from './scanners.js';
import { createGeocoder } from './geocode.js';
import { isCandidate, rankJob, validCoordinates } from './match.js';

async function main(args) {
  if (args.includes('--help')) {
    console.log('Usage: npm run scan -- [--config config.json]\nPrints matching freelance jobs as JSON.');
    return;
  }
  if (args.length && (args.length !== 2 || args[0] !== '--config')) {
    throw new Error('Usage: npm run scan -- [--config config.json]');
  }
  const config = await loadConfig(args[1]);
  const geocode = createGeocoder(config.geocoding);
  const results = [];
  const seen = new Set();
  let failed = false;
  for (const source of config.sources) {
    let jobs;
    try {
      jobs = await scanSource(source);
    } catch (error) {
      console.error(`${source.type}: ${error.message}`);
      failed = true;
      continue;
    }
    for (const job of jobs) {
      if (!isCandidate(job, config) || seen.has(job.url)) continue;
      let coordinates = job.coordinates;
      if (!validCoordinates(coordinates)) {
        try {
          coordinates = await geocode(job.location);
        } catch (error) {
          console.error(`${source.type}: ${error.message}`);
          failed = true;
          break;
        }
      }
      const result = rankJob(job, coordinates, config);
      if (result) {
        results.push(result);
        seen.add(job.url);
      }
    }
  }
  results.sort((a, b) => b.score - a.score || new Date(b.publishedAt) - new Date(a.publishedAt));
  console.log(JSON.stringify(results, null, 2));
  if (failed) process.exitCode = 1;
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
