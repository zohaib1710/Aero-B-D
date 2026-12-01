import { createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { finished } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ZipArchive } from 'archiver';
await mkdir('artifacts', { recursive: true });
const output = createWriteStream('artifacts/aero-group-release.zip');
const archive = new ZipArchive({ zlib: { level: 9 } });
archive.on('error', (e) => {
  throw e;
});
archive.pipe(output);
archive.file('package.json', { name: 'package.json' });
archive.file('package-lock.json', { name: 'package-lock.json' });
for (const workspace of ['apps/api', 'apps/web', 'packages/contracts']) {
  archive.file(workspace + '/package.json', { name: workspace + '/package.json' });
  archive.directory(workspace + '/dist', workspace + '/dist');
}
archive.directory('apps/web/public/brand', 'apps/web/public/brand');
archive.directory('apps/web/public/fonts', 'apps/web/public/fonts');
archive.directory('certs', 'certs');
archive.file('.env.example', { name: '.env.example' });
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
let revision = 'uncommitted';
try {
  revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {}
archive.append(
  JSON.stringify(
    {
      app: 'Aero Group',
      version,
      revision,
      builtAt: new Date().toISOString(),
      requiredMigration: '202612010005_application_packets.sql',
    },
    null,
    2,
  ),
  { name: 'release.json' },
);
await archive.finalize();
await finished(output);
const checksum = createHash('sha256')
  .update(await readFile('artifacts/aero-group-release.zip'))
  .digest('hex');
await writeFile('artifacts/aero-group-release.sha256', `${checksum}  aero-group-release.zip\n`);
console.log('Created artifacts/aero-group-release.zip; secrets and node_modules excluded.');
