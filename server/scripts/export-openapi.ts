import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildApp } from '../src/app.js';
import { disconnectPrisma } from '../src/lib/prisma.js';

async function main(): Promise<void> {
  const app = await buildApp({ logger: false });
  await app.ready();
  const spec = app.swagger();
  const outPath = resolve(process.cwd(), 'openapi.json');
  writeFileSync(outPath, JSON.stringify(spec, null, 2) + '\n', 'utf8');
  console.log(`Exported OpenAPI spec to ${outPath}`);
  await app.close();
  await disconnectPrisma();
}

main().catch((err) => {
  console.error('Failed to export OpenAPI spec:', err);
  process.exit(1);
});
