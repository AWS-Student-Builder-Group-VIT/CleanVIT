import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { importRooms } from '../src/modules/admin/importService.js';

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
    console.error('Usage: tsx scripts/import-rooms.ts <path-to-rooms.csv>');
    process.exit(1);
  }

  const raw = readFileSync(resolve(process.cwd(), filePath), 'utf8');
  const lines = parseCsvLines(raw);
  const dataLines =
    lines[0] && lines[0][0]?.toLowerCase() === 'block' ? lines.slice(1) : lines;

  const rows = dataLines.map((cols) => ({
    block: cols[0] ?? '',
    number: cols[1] ?? '',
  }));

  const prisma = new PrismaClient();
  try {
    const result = await importRooms(prisma, rows, null);
    console.log('Rooms import result:', result);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Import rooms failed:', err);
  process.exit(1);
});
