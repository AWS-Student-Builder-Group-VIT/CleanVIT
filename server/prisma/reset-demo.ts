import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { getEnv } from '../src/config/env.js';
import { printDemoSummary, seedDemoData } from './demoData.js';

/** Shows host + database name only. The password is never printed. */
function describeTarget(databaseUrl: string): string {
  try {
    const url = new URL(databaseUrl);
    return `${url.hostname}${url.pathname}`;
  } catch {
    return '(could not read DATABASE_URL)';
  }
}

async function main(): Promise<void> {
  const env = getEnv();

  if (env.NODE_ENV === 'production') {
    console.error('Refusing to reset data: NODE_ENV is "production".');
    process.exit(1);
  }

  const prisma = new PrismaClient();

  try {
    console.log(`Resetting demo data on: ${describeTarget(env.DATABASE_URL)}`);

    // 1. Find every table in the "public" schema, except Prisma's own
    //    migration history. Reading them from the database means this keeps
    //    working when new tables are added later.
    const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename::text AS tablename
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
      ORDER BY tablename
    `;

    if (tables.length === 0) {
      throw new Error('No tables found. Run "pnpm db:deploy" first to create them.');
    }

    // 2. Empty them all in one statement. CASCADE handles foreign keys.
    //    The names come from the database catalog (not from user input).
    const tableList = tables.map((t) => `"${t.tablename.replace(/"/g, '""')}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE`);
    console.log(`  Emptied ${tables.length} tables.`);

    // 3. Put the sample data back.
    const emailDomain = env.ALLOWED_EMAIL_DOMAINS[0] ?? 'vitstudent.ac.in';
    const summary = await seedDemoData(prisma, { emailDomain });
    console.log('  Sample data inserted.');
    printDemoSummary(summary, emailDomain);

    console.log('');
    console.log('Reset complete.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Reset failed:', err);
  process.exit(1);
});