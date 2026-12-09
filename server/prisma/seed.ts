import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { getEnv } from '../src/config/env.js';
import { printDemoSummary, seedDemoData } from './demoData.js';

async function main(): Promise<void> {
  const env = getEnv();
  if (env.NODE_ENV === 'production') {
    console.error('Refusing to run seed script in production!');
    process.exit(1);
  }

  const prisma = new PrismaClient();

  try {
    console.log('Seeding CleanVIT database...');
    const emailDomain = env.ALLOWED_EMAIL_DOMAINS[0] ?? 'vitstudent.ac.in';
    const summary = await seedDemoData(prisma, { emailDomain });
    console.log('Seed completed successfully.');
    printDemoSummary(summary, emailDomain);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});