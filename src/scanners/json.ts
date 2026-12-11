import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Scanner } from '../types.js';
import { jobSchema } from '../schemas.js';

export const jsonFile: Scanner = {
  paginated: false,

  validateSource(source) {
    if (typeof source.path !== 'string' || !source.path) {
      throw new Error('JSON sources require a path.');
    }
  },

  async fetch(source) {
    if (!source.path) throw new Error('JSON sources require a path.');
    return JSON.parse(await readFile(source.path, 'utf8'));
  },

  parse(payload) {
    return z.array(jobSchema).parse(payload);
  }
};
