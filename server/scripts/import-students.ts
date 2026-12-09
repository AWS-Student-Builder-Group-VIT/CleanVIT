import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { importStudents } from '../src/modules/admin/importService.js';

function parseCsvLines(content: string): string[][] {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.split(',').map((cell) => cell.trim()));
}

async function main(): Promise<void> {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error('Usage: tsx scripts/import-students.ts <path-to-students.csv>');
    process.exit(1);
  }

  const raw = readFileSync(resolve(process.cwd(), filePath), 'utf8');
  const lines = parseCsvLines(raw);
  const dataLines =
    lines[0] && lines[0][0]?.toLowerCase() === 'regno' ? lines.slice(1) : lines;

  const rows = dataLines.map((cols) => ({
    regNo: cols[0] ?? '',
    email: cols[1] ?? '',
    name: cols[2] ?? '',
    block: cols[3] ?? '',
    room: cols[4] ?? '',
  }));

  const prisma = new PrismaClient();
  try {
    const result = await importStudents(prisma, rows, null);
    console.log('Students import result:', result);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Import students failed:', err);
  process.exit(1);
});
