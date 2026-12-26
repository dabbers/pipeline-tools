// Text processing tools
import crypto from 'crypto';
import { evaluate } from 'mathjs';

import { textTools as common } from '../../shared/text-tools.js';
export const textTools = {
  ...common,
  'calculate': async (input, params) => {
    try {
      let result = evaluate(input.data);
      if (params.precision !== undefined) {
        result = Number(result).toFixed(params.precision);
      }
      return { type: 'text', data: String(result) };
    } catch (e) {
      throw new Error(`Math evaluation error: ${e.message}`);
    }
  },

  'hash': async (input, params) => {
    const algorithm = params.algorithm || 'sha256';
    const hash = crypto.createHash(algorithm);
    hash.update(input.data);
    return { type: 'text', data: hash.digest('hex') };
  },

};
