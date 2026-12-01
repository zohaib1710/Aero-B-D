import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('loads the Urdu renderer without CommonJS require support for ES modules', async () => {
  // Local Node 24 can mask require(ESM) bugs that fail in the Vercel loader.
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      '--no-experimental-require-module',
      '--import',
      'tsx',
      '--input-type=module',
      '--eval',
      `const { urduLines, urduCondition } = await import('./apps/api/src/modules/documents/urdu.ts');
       if (!urduLines(urduCondition, 511).length) throw Error('Urdu shaping failed');
       console.log('ESM startup and Urdu shaping passed');`,
    ],
    { cwd: fileURLToPath(new URL('../', import.meta.url)), timeout: 30000 },
  );
  expect(stdout).toContain('ESM startup and Urdu shaping passed');
});
