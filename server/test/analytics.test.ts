import { describe, expect, it, vi } from 'vitest';
import { computeOperationsAnalytics, type AnalyticsRequestRow } from '../src/modules/supervisor/analytics.js';
import { buildApp } from '../src/app.js';
import { setupTestEnv } from './helpers/testEnv.js';

const baseTime = new Date('2026-12-18T05:00:00.000Z'); // 10:30 IST

function makeRow(overrides: Partial<AnalyticsRequestRow>): AnalyticsRequestRow {
  return {
    id: 'req-1',
    blockId: 'blk-a',
    blockName: 'A',
    roomId: 'room-101',
    roomNumber: '101',
    serviceType: 'ROOM_CLEANING',
    note: null,
    status: 'CLEANING_DONE',
    createdAt: baseTime,
    assignedAt: new Date(baseTime.getTime() + 15 * 60_000),
    closedAt: new Date(baseTime.getTime() + 60 * 60_000),
    workerName: null,
    workerEmpId: null,
    assignedCleanerId: null,
    assignedCleanerName: null,
    rating: null,
    ratingIssues: [],
    assignments: [],
    ...overrides,
  };
}

describe('Supervisor Operations Analytics — Core & Integrity', () => {
  it('computes room-wise, worker-wise, reassignment accounting, unassigned, and zero-activity entities', () => {
    const rows: AnalyticsRequestRow[] = [
      // Req 1: Room A-101, reassigned from Worker A to Worker B, then completed by B
      makeRow({
        id: 'r1',
        roomNumber: '101',
        status: 'CLEANING_DONE',
        note: 'Cleaning: Full room, Washroom',
        assignments: [
          {
            id: 'a1',
            requestId: 'r1',
            workerKey: 'EMP-1',
            workerName: 'Worker A',
            workerEmpId: 'EMP-1',
            assignedAt: new Date(baseTime.getTime() + 10 * 60_000),
            endedAt: new Date(baseTime.getTime() + 20 * 60_000),
            status: 'REASSIGNED',
          },
          {
            id: 'a2',
            requestId: 'r1',
            workerKey: 'EMP-2',
            workerName: 'Worker B',
            workerEmpId: 'EMP-2',
            assignedAt: new Date(baseTime.getTime() + 20 * 60_000),
            endedAt: new Date(baseTime.getTime() + 60 * 60_000),
            status: 'COMPLETED',
          },
        ],
      }),
      // Req 2: Room A-101 again (repeated), unassigned & pending
      makeRow({
        id: 'r2',
        roomNumber: '101',
        serviceType: 'DUSTBIN_CLEANING',
        status: 'PENDING',
        assignedAt: null,
        closedAt: null,
      }),
      // Req 3: Room A-102, cancelled
      makeRow({
        id: 'r3',
        roomNumber: '102',
        serviceType: 'CORRIDOR_CLEANING',
        status: 'CANCELLED',
        assignedAt: null,
        closedAt: new Date(baseTime.getTime() + 10 * 60_000),
      }),
    ];

    const res = computeOperationsAnalytics(
      rows,
      { from: new Date('2026-12-18T00:00:00.000Z'), to: new Date('2026-12-18T23:59:59.000Z') },
      {
        knownWorkers: [{ workerKey: 'EMP-3', workerName: 'Worker C (Idle)', workerEmpId: 'EMP-3' }],
        knownRooms: [{ blockName: 'A', roomNumber: '103' }],
      },
    );

    expect(res.overview.totalRequests).toBe(3);
    expect(res.overview.completed).toBe(1);
    expect(res.overview.pending).toBe(1);
    expect(res.overview.unassigned).toBe(1);
    expect(res.overview.cancelled).toBe(1);
    expect(res.overview.eligible).toBe(2);
    expect(res.overview.completionRate).toBe(50);
    expect(res.overview.reassignmentRate).toBe(100);

    // Check 1: Reassigned request does NOT inflate unique totalAssignments or Worker A's workloadPct
    expect(res.workersSummary.totalAssignments).toBe(1);

    const wA = res.byWorker.find((w) => w.workerKey === 'EMP-1')!;
    expect(wA.assigned).toBe(1);
    expect(wA.reassignedOut).toBe(1);
    expect(wA.completed).toBe(0);
    expect(wA.workloadPct).toBe(0);

    const wB = res.byWorker.find((w) => w.workerKey === 'EMP-2')!;
    expect(wB.assigned).toBe(1);
    expect(wB.reassignedIn).toBe(1);
    expect(wB.completed).toBe(1);
    expect(wB.completionRate).toBe(100);
    expect(wB.workloadPct).toBe(100);

    const wC = res.byWorker.find((w) => w.workerKey === 'EMP-3')!;
    expect(wC.assigned).toBe(0);

    // Room A-101 has 2 requests (1 repeated), A-103 has 0
    const r101 = res.byRoom.find((r) => r.roomNumber === '101')!;
    expect(r101.total).toBe(2);
    expect(r101.repeated).toBe(1);
    expect(r101.completed).toBe(1);
    expect(r101.pending).toBe(1);

    const r103 = res.byRoom.find((r) => r.roomNumber === '103')!;
    expect(r103.total).toBe(0);

    expect(res.assignmentHistory.length).toBe(2);
    expect(res.categories.find((c) => c.category === 'Washroom')?.count).toBe(1);
  });

  it('keeps workers with identical names separate by Employee ID', () => {
    const rows: AnalyticsRequestRow[] = [
      makeRow({
        id: 'r1',
        assignments: [
          {
            id: 'a1',
            requestId: 'r1',
            workerKey: 'EMP-101',
            workerName: 'Ramesh Kumar',
            workerEmpId: 'EMP-101',
            assignedAt: baseTime,
            endedAt: new Date(baseTime.getTime() + 30 * 60_000),
            status: 'COMPLETED',
          },
        ],
      }),
      makeRow({
        id: 'r2',
        assignments: [
          {
            id: 'a2',
            requestId: 'r2',
            workerKey: 'EMP-102',
            workerName: 'Ramesh Kumar',
            workerEmpId: 'EMP-102',
            assignedAt: baseTime,
            endedAt: null,
            status: 'ACTIVE',
          },
        ],
      }),
    ];

    const res = computeOperationsAnalytics(rows, {
      from: new Date('2026-12-18T00:00:00.000Z'),
      to: new Date('2026-12-18T23:59:59.000Z'),
    });

    expect(res.byWorker).toHaveLength(2);
    expect(res.byWorker.map((w) => w.workerEmpId).sort()).toEqual(['EMP-101', 'EMP-102']);
    expect(res.byWorker.every((w) => w.workloadPct === 50)).toBe(true);
  });

  it('does not fabricate reassignment history for legacy/backfilled rows', () => {
    const rows: AnalyticsRequestRow[] = [
      makeRow({
        id: 'legacy-1',
        workerName: 'Suresh',
        workerEmpId: 'EMP-9',
        assignments: [], // no AssignmentHistory rows
      }),
    ];

    const res = computeOperationsAnalytics(rows, {
      from: new Date('2026-12-18T00:00:00.000Z'),
      to: new Date('2026-12-18T23:59:59.000Z'),
    });

    expect(res.overview.reassignmentRate).toBe(0);
    expect(res.byWorker).toHaveLength(1);
    expect(res.byWorker[0]!.reassignedOut).toBe(0);
    expect(res.byWorker[0]!.reassignedIn).toBe(0);
    expect(res.assignmentHistory).toHaveLength(1);
    expect(res.assignmentHistory[0]!.id).toBe('legacy-legacy-1');
  });
});

describe('Supervisor Analytics API — Authorization & Date Filters', () => {
  it('scopes supervisor analytics to own block and enforces role guards', async () => {
    setupTestEnv();
    const blockA = '11111111-1111-4111-8111-111111111111';
    const blockB = '22222222-2222-4222-8222-222222222222';

    let currentRole: 'STUDENT' | 'SUPERVISOR' | 'SUPERADMIN' = 'SUPERVISOR';
    const findManyRequest = vi.fn().mockResolvedValue([]);

    const mockPrisma = {
      $queryRaw: vi.fn().mockResolvedValue([1]),
      session: {
        findUnique: vi.fn().mockImplementation(async () => ({
          id: 'sess-1',
          userId: 'user-1',
          expiresAt: new Date(Date.now() + 3600_000),
          revokedAt: null,
          user: {
            id: 'user-1',
            role: currentRole,
            name: 'Staff',
            blockId: currentRole === 'SUPERVISOR' ? blockA : null,
            block: currentRole === 'SUPERVISOR' ? { name: 'A' } : null,
            isActive: true,
            mustChangePassword: false,
            profile: null,
          },
        })),
      },
      request: { findMany: findManyRequest },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      room: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Parameters<typeof buildApp>[0]['prisma'];

    const app = await buildApp({ prisma: mockPrisma, logger: false });

    // Supervisor querying with blockId=blockB still gets scoped to blockA (their own block)
    const supRes = await app.inject({
      method: 'GET',
      url: `/supervisor/analytics?from=2026-12-01&to=2026-12-18&blockId=${blockB}`,
      headers: { authorization: 'Bearer test-token' },
    });
    expect(supRes.statusCode).toBe(200);
    expect(findManyRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ blockId: blockA }, { room: { blockId: blockA } }],
        }),
      }),
    );

    // Director can filter by blockB
    currentRole = 'SUPERADMIN';
    findManyRequest.mockClear();
    const dirRes = await app.inject({
      method: 'GET',
      url: `/supervisor/analytics?days=120&blockId=${blockB}`,
      headers: { authorization: 'Bearer test-token' },
    });
    expect(dirRes.statusCode).toBe(200);
    expect(findManyRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ blockId: blockB }, { room: { blockId: blockB } }],
        }),
      }),
    );

    // Student gets 404 (not leaked)
    currentRole = 'STUDENT';
    const stuRes = await app.inject({
      method: 'GET',
      url: '/supervisor/analytics?days=7',
      headers: { authorization: 'Bearer test-token' },
    });
    expect(stuRes.statusCode).toBe(404);

    await app.close();
  });
});
