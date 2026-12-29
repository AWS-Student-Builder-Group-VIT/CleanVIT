import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { blindIndex, decrypt, encrypt } from '../src/lib/crypto.js';
import { regNoInName } from '../src/lib/limits.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { setupTestEnv } from './helpers/testEnv.js';

const EMAIL = 'naman.jain2026b@vitstudent.ac.in';
const NAME = 'NAMAN JAIN 26BDS0003';

describe('Registration number from the Google name', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let roomId: string;
  let googleName = NAME;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, googleVerifier: async (idToken: string) => ({ email: idToken, name: googleName }) as never, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    googleName = NAME;
    roomId = (await createBlockAndRoom(prisma, 'MH A', '101')).room.id;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const signIn = (email = EMAIL) => app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: email, client: 'android' } });
  const saved = async (userId: string) => {
    const p = await prisma.studentProfile.findUnique({ where: { userId } });
    return p?.regNoEnc ? { regNo: decrypt(p.regNoEnc), searchable: p.regNoHash === blindIndex(decrypt(p.regNoEnc)) } : null;
  };

  it('reads the number only from the end of the name', () => {
    expect(regNoInName(NAME)).toBe('26BDS0003');
    expect(regNoInName('Priya Rao 25bce0457 ')).toBe('25BCE0457');
    for (const name of ['Naman Jain', '26BDS0003 Naman', 'Naman X26BDS0003', 'Naman 26BDS00031', '']) expect(regNoInName(name)).toBeNull();
  });

  it('saves it when a student with a room signs in, even if their name here has no number', async () => {
    const student = await createStudent(prisma, { email: EMAIL, name: 'Naman Jain', roomId });
    const res = await signIn();
    expect(res.statusCode).toBe(200);
    expect(await saved(student.id)).toEqual({ regNo: '26BDS0003', searchable: true });
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${res.json().token}` } });
    expect(me.json()).toMatchObject({ name: 'Naman Jain', profile: { regNo: '26BDS0003', status: 'VERIFIED' } });
  });

  it('saves it when a student who is already signed in opens the app', async () => {
    const student = await createStudent(prisma, { email: EMAIL, name: NAME, roomId });
    const { authorization } = await authHeadersForUser(prisma, student.id);
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization } });
    expect(me.json().profile.regNo).toBe('26BDS0003');
    expect(await saved(student.id)).toEqual({ regNo: '26BDS0003', searchable: true });
  });

  it('never replaces a number that is already saved', async () => {
    const student = await createStudent(prisma, { email: EMAIL, name: NAME, roomId });
    await prisma.studentProfile.update({ where: { userId: student.id }, data: { regNoEnc: encrypt('25BCE0001'), regNoHash: blindIndex('25BCE0001') } });
    await signIn();
    expect((await saved(student.id))?.regNo).toBe('25BCE0001');
  });

  it('still signs them in when they have no room, no number, or another student has it', async () => {
    expect((await signIn('new.student2026@vitstudent.ac.in')).json().profileStatus).toBe('NONE');
    expect((await signIn('new.student2026@vitstudent.ac.in')).statusCode).toBe(200);

    const owner = await createStudent(prisma, { email: 'owner2026@vitstudent.ac.in', roomId });
    await prisma.studentProfile.update({ where: { userId: owner.id }, data: { regNoEnc: encrypt('26BDS0003'), regNoHash: blindIndex('26BDS0003') } });
    const student = await createStudent(prisma, { email: EMAIL, name: NAME, roomId });
    const res = await signIn();
    expect(res.statusCode).toBe(200);
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${res.json().token}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json().profile.regNo).toBeNull();
    expect(await saved(student.id)).toBeNull();
    expect((await saved(owner.id))?.regNo).toBe('26BDS0003');

    googleName = 'Plain Name';
    const plain = await createStudent(prisma, { email: 'plain2026@vitstudent.ac.in', roomId });
    expect((await signIn('plain2026@vitstudent.ac.in')).statusCode).toBe(200);
    expect(await saved(plain.id)).toBeNull();
  });

  it('is found by search and shown in the Excel file before it is saved', async () => {
    await createStudent(prisma, { email: EMAIL, name: NAME });
    const admin = await createStaff(prisma, { role: 'SUPERADMIN', username: 'regadmin' });
    const { authorization } = await authHeadersForUser(prisma, admin.id);
    const get = async (url: string) => (await app.inject({ method: 'GET', url, headers: { authorization } })).json();
    expect((await get('/superadmin/students?q=26bds0003')).items.map((s: { name: string }) => s.name)).toEqual([NAME]);
    expect((await get('/superadmin/students/export')).items).toMatchObject([{ name: NAME, regNo: '26BDS0003', roomNumber: null }]);
  });
});
