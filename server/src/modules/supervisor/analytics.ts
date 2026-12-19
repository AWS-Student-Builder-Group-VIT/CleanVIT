import type { AssignmentStatus, RequestStatus, ServiceType } from '@prisma/client';

export interface AnalyticsAssignmentRow {
  id: string;
  requestId: string;
  workerKey: string;
  workerName: string;
  workerEmpId: string | null;
  assignedAt: Date;
  endedAt: Date | null;
  status: AssignmentStatus;
}

export interface AnalyticsRequestRow {
  id: string;
  blockId: string | null;
  blockName: string;
  roomId: string | null;
  roomNumber: string;
  serviceType: ServiceType;
  note: string | null;
  status: RequestStatus;
  createdAt: Date;
  assignedAt: Date | null;
  closedAt: Date | null;
  workerName: string | null;
  workerEmpId: string | null;
  assignedCleanerId: string | null;
  assignedCleanerName: string | null;
  rating: number | null;
  ratingIssues: string[];
  assignments: AnalyticsAssignmentRow[];
}

export interface RoomAnalyticsItem {
  roomKey: string;
  blockName: string;
  roomNumber: string;
  total: number;
  completed: number;
  pending: number;
  cancelled: number;
  failed: number;
  repeated: number;
  avgCompletionMinutes: number | null;
  completionRate: number | null;
}

export interface WorkerAnalyticsItem {
  workerKey: string;
  workerName: string;
  workerEmpId: string | null;
  assigned: number;
  completed: number;
  pending: number;
  cancelled: number;
  failed: number;
  reassignedOut: number;
  reassignedIn: number;
  avgCompletionMinutes: number | null;
  completionRate: number | null;
  workloadPct: number;
}

export interface CategoryAnalyticsItem {
  category: string;
  count: number;
  percentage: number;
}

export interface BottleneckAlert {
  kind:
    | 'HIGH_DEMAND_ROOM'
    | 'HIGH_PENDING_WORKER'
    | 'LONG_UNASSIGNED'
    | 'SLOW_COMPLETION'
    | 'REPEATED_CANCELLATION'
    | 'VOLUME_SPIKE';
  severity: 'info' | 'warning';
  title: string;
  detail: string;
}

export interface OperationsAnalyticsResult {
  range: { from: string; to: string; days: number };
  overview: {
    totalRequests: number;
    completed: number;
    pending: number;
    inProgress: number;
    unassigned: number;
    cancelled: number;
    failed: number;
    eligible: number;
    completionRate: number | null;
    assignmentRate: number | null;
    reassignmentRate: number | null;
    avgResponseMinutes: number | null;
    medianResponseMinutes: number | null;
    avgResolutionMinutes: number | null;
  };
  roomsSummary: {
    totalRoomsRequesting: number;
    avgRequestsPerRoom: number;
    topCategory: string | null;
    byBlock: { blockName: string; count: number; percentage: number }[];
    demandBuckets: { label: string; rooms: number }[];
  };
  workersSummary: {
    totalActiveWorkers: number;
    totalAssignments: number;
    unassignedCount: number;
    overallCompletionRate: number | null;
    avgWorkload: number;
    highestWorkloadWorker: { name: string; count: number; workloadPct: number } | null;
    workersWithPending: number;
  };
  categories: CategoryAnalyticsItem[];
  time: {
    perDay: { date: string; requests: number; completed: number }[];
    byHour: number[];
    byWeekday: { day: string; count: number }[];
    heatmap: number[][]; // 7 weekdays (0=Mon..6=Sun) x 24 hours
    peakHour: number | null;
    avgDailyRequests: number;
    avgDailyCompletions: number;
  };
  bottlenecks: BottleneckAlert[];
  byRoom: RoomAnalyticsItem[];
  byWorker: WorkerAnalyticsItem[];
  assignmentHistory: {
    id: string;
    requestId: string;
    roomLabel: string;
    workerName: string;
    workerEmpId: string | null;
    assignedAt: Date;
    endedAt: Date | null;
    status: string;
  }[];
}

const IST_MS = (5 * 60 + 30) * 60 * 1000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const istDate = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function classifyCategory(r: AnalyticsRequestRow): string {
  const note = (r.note ?? '').toLowerCase();
  if (note.includes('washroom') || note.includes('bathroom')) return 'Washroom';
  switch (r.serviceType) {
    case 'ROOM_CLEANING':
      return 'Room Cleaning';
    case 'DUSTBIN_CLEANING':
      return 'Dustbin Cleaning';
    case 'CORRIDOR_CLEANING':
      return 'Corridor Cleaning';
    default:
      return 'Other';
  }
}

export function computeOperationsAnalytics(
  rows: AnalyticsRequestRow[],
  range: { from: Date; to: Date },
  options: { knownWorkers?: { workerKey: string; workerName: string; workerEmpId: string | null }[]; knownRooms?: { blockName: string; roomNumber: string }[] } = {},
): OperationsAnalyticsResult {
  const fromStr = istDate(range.from);
  const toStr = istDate(range.to);
  const days = Math.max(1, Math.round((range.to.getTime() - range.from.getTime()) / 86_400_000) + 1);

  let completed = 0;
  let pending = 0;
  let inProgress = 0;
  let unassigned = 0;
  let cancelled = 0;
  let failed = 0;
  let assignedEligible = 0;
  let reassignedRequestCount = 0;

  const responseMins: number[] = [];
  const resolutionMins: number[] = [];

  const blockCounts = new Map<string, number>();
  const categoryCounts = new Map<string, number>();
  const roomMap = new Map<
    string,
    {
      blockName: string;
      roomNumber: string;
      total: number;
      completed: number;
      pending: number;
      cancelled: number;
      failed: number;
      completionMins: number[];
    }
  >();

  for (const kr of options.knownRooms ?? []) {
    const key = `${kr.blockName}-${kr.roomNumber}`;
    roomMap.set(key, {
      blockName: kr.blockName,
      roomNumber: kr.roomNumber,
      total: 0,
      completed: 0,
      pending: 0,
      cancelled: 0,
      failed: 0,
      completionMins: [],
    });
  }

  const workerMap = new Map<
    string,
    {
      workerKey: string;
      workerName: string;
      workerEmpId: string | null;
      assigned: number;
      completed: number;
      pending: number;
      cancelled: number;
      failed: number;
      reassignedOut: number;
      reassignedIn: number;
      completionMins: number[];
    }
  >();

  for (const kw of options.knownWorkers ?? []) {
    workerMap.set(kw.workerKey, {
      ...kw,
      assigned: 0,
      completed: 0,
      pending: 0,
      cancelled: 0,
      failed: 0,
      reassignedOut: 0,
      reassignedIn: 0,
      completionMins: [],
    });
  }

  const byHour = Array<number>(24).fill(0);
  const byWeekdayCounts = Array<number>(7).fill(0);
  const heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const perDay = new Map<string, { requests: number; completed: number }>();
  for (let i = 0; i < days; i++) {
    perDay.set(istDate(new Date(range.from.getTime() + i * 86_400_000)), {
      requests: 0,
      completed: 0,
    });
  }

  const assignmentHistoryOut: OperationsAnalyticsResult['assignmentHistory'] = [];
  const longUnassignedIds: string[] = [];
  const nowMs = Date.now();

  for (const r of rows) {
    const isDone = r.status === 'CLEANING_DONE' || r.status === 'UNCONFIRMED';
    const isCancelled = r.status === 'CANCELLED';
    const isFailed = r.status === 'COULD_NOT_COMPLETE' || r.status === 'REPORTED_UNCLEANED';
    const isPending = r.status === 'PENDING';
    const isInProgress = r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING';

    if (isDone) completed++;
    else if (isPending) pending++;
    else if (isInProgress) inProgress++;
    else if (isCancelled) cancelled++;
    else if (isFailed) failed++;

    // Someone is on it now: an active assignment, or (rows from before AssignmentHistory) the
    // request's own worker fields. Past assignments that ended don't count: a request moved
    // back to Pending (reopened, or moved to its backup slot) is unassigned again.
    const hasWorker = r.assignments.length > 0
      ? r.assignments.some((a) => a.status === 'ACTIVE') || Boolean(r.assignedAt)
      : Boolean(r.assignedAt || r.workerName || r.workerEmpId || r.assignedCleanerId);
    // For the assignment rate: was anyone ever sent to it.
    const everAssigned = hasWorker || r.assignments.length > 0;
    if (isPending && !hasWorker) {
      unassigned++;
      if (nowMs - r.createdAt.getTime() > 3 * 3_600_000) {
        longUnassignedIds.push(r.id);
      }
    }
    if (!isCancelled && everAssigned) assignedEligible++;

    if (r.assignedAt) {
      const mins = Math.max(0, (r.assignedAt.getTime() - r.createdAt.getTime()) / 60_000);
      responseMins.push(mins);
    }
    if (isDone && r.closedAt) {
      const resMins = Math.max(0, (r.closedAt.getTime() - r.createdAt.getTime()) / 60_000);
      resolutionMins.push(resMins);
    }

    const blk = r.blockName || 'Unknown';
    blockCounts.set(blk, (blockCounts.get(blk) ?? 0) + 1);

    const cat = classifyCategory(r);
    categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);

    const roomKey = `${blk}-${r.roomNumber}`;
    let rm = roomMap.get(roomKey);
    if (!rm) {
      rm = {
        blockName: blk,
        roomNumber: r.roomNumber,
        total: 0,
        completed: 0,
        pending: 0,
        cancelled: 0,
        failed: 0,
        completionMins: [],
      };
      roomMap.set(roomKey, rm);
    }
    rm.total++;
    if (isDone) {
      rm.completed++;
      if (r.closedAt) {
        const start = r.assignedAt ?? r.createdAt;
        rm.completionMins.push(Math.max(0, (r.closedAt.getTime() - start.getTime()) / 60_000));
      }
    } else if (isPending || isInProgress) {
      rm.pending++;
    } else if (isCancelled) {
      rm.cancelled++;
    } else if (isFailed) {
      rm.failed++;
    }

    // Time analytics (IST)
    const ist = new Date(r.createdAt.getTime() + IST_MS);
    const hour = ist.getUTCHours();
    const jsDay = ist.getUTCDay(); // 0=Sun..6=Sat
    const wd = jsDay === 0 ? 6 : jsDay - 1; // 0=Mon..6=Sun
    byHour[hour] = (byHour[hour] ?? 0) + 1;
    byWeekdayCounts[wd] = (byWeekdayCounts[wd] ?? 0) + 1;
    heatmap[wd]![hour] = (heatmap[wd]![hour] ?? 0) + 1;
    const dayBucket = perDay.get(istDate(r.createdAt));
    if (dayBucket) {
      dayBucket.requests++;
      if (isDone) dayBucket.completed++;
    }

    // Worker & Assignment History (never attribute unassigned requests to a worker)
    if (r.assignments.length > 0) {
      const sorted = [...r.assignments].sort(
        (a, b) => a.assignedAt.getTime() - b.assignedAt.getTime(),
      );
      if (sorted.some((a) => a.status === 'REASSIGNED')) reassignedRequestCount++;

      sorted.forEach((a, idx) => {
        assignmentHistoryOut.push({
          id: a.id,
          requestId: r.id,
          roomLabel: `${blk}-${r.roomNumber}`,
          workerName: a.workerName,
          workerEmpId: a.workerEmpId,
          assignedAt: a.assignedAt,
          endedAt: a.endedAt,
          status: a.status,
        });

        let w = workerMap.get(a.workerKey);
        if (!w) {
          w = {
            workerKey: a.workerKey,
            workerName: a.workerName,
            workerEmpId: a.workerEmpId,
            assigned: 0,
            completed: 0,
            pending: 0,
            cancelled: 0,
            failed: 0,
            reassignedOut: 0,
            reassignedIn: 0,
            completionMins: [],
          };
          workerMap.set(a.workerKey, w);
        }
        w.assigned++;
        // Only a real handover counts: the previous assignment ended as REASSIGNED.
        if (idx > 0 && sorted[idx - 1]?.status === 'REASSIGNED') w.reassignedIn++;
        if (a.status === 'REASSIGNED') {
          w.reassignedOut++;
        } else if (a.status === 'COMPLETED' || (a.status === 'ACTIVE' && isDone)) {
          w.completed++;
          const end = a.endedAt ?? r.closedAt;
          if (end) w.completionMins.push(Math.max(0, (end.getTime() - a.assignedAt.getTime()) / 60_000));
        } else if (a.status === 'CANCELLED' || (a.status === 'ACTIVE' && isCancelled)) {
          w.cancelled++;
        } else if (a.status === 'FAILED' || (a.status === 'ACTIVE' && isFailed)) {
          w.failed++;
        } else {
          w.pending++;
        }
      });
    } else if (hasWorker) {
      // Legacy fallback for requests created before AssignmentHistory table existed
      const wKey = r.workerEmpId || r.workerName || r.assignedCleanerId || 'unknown';
      const wName = r.workerName || r.assignedCleanerName || 'Assigned Housekeeper';
      let w = workerMap.get(wKey);
      if (!w) {
        w = {
          workerKey: wKey,
          workerName: wName,
          workerEmpId: r.workerEmpId,
          assigned: 0,
          completed: 0,
          pending: 0,
          cancelled: 0,
          failed: 0,
          reassignedOut: 0,
          reassignedIn: 0,
          completionMins: [],
        };
        workerMap.set(wKey, w);
      }
      w.assigned++;
      if (isDone) {
        w.completed++;
        if (r.assignedAt && r.closedAt) {
          w.completionMins.push(Math.max(0, (r.closedAt.getTime() - r.assignedAt.getTime()) / 60_000));
        }
      } else if (isCancelled) w.cancelled++;
      else if (isFailed) w.failed++;
      else w.pending++;

      if (r.assignedAt) {
        assignmentHistoryOut.push({
          id: `legacy-${r.id}`,
          requestId: r.id,
          roomLabel: `${blk}-${r.roomNumber}`,
          workerName: wName,
          workerEmpId: r.workerEmpId,
          assignedAt: r.assignedAt,
          endedAt: r.closedAt,
          status: isDone ? 'COMPLETED' : isCancelled ? 'CANCELLED' : isFailed ? 'FAILED' : 'ACTIVE',
        });
      }
    }
  }

  const totalRequests = rows.length;
  const eligible = totalRequests - cancelled;
  const avg = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  const med = median(responseMins);

  const byRoom: RoomAnalyticsItem[] = [...roomMap.entries()]
    .map(([roomKey, rm]) => ({
      roomKey,
      blockName: rm.blockName,
      roomNumber: rm.roomNumber,
      total: rm.total,
      completed: rm.completed,
      pending: rm.pending,
      cancelled: rm.cancelled,
      failed: rm.failed,
      repeated: Math.max(0, rm.total - 1),
      avgCompletionMinutes: avg(rm.completionMins),
      completionRate:
        rm.total - rm.cancelled > 0
          ? round2((rm.completed / (rm.total - rm.cancelled)) * 100)
          : null,
    }))
    .sort((a, b) => b.total - a.total || a.roomKey.localeCompare(b.roomKey));

  const totalEffectiveAssignments = [...workerMap.values()].reduce(
    (s, w) => s + Math.max(0, w.assigned - w.reassignedOut),
    0,
  );

  const byWorker: WorkerAnalyticsItem[] = [...workerMap.values()]
    .map((w) => {
      const effective = Math.max(0, w.assigned - w.reassignedOut);
      const denom = effective - w.cancelled;
      return {
        workerKey: w.workerKey,
        workerName: w.workerName,
        workerEmpId: w.workerEmpId,
        assigned: w.assigned,
        completed: w.completed,
        pending: w.pending,
        cancelled: w.cancelled,
        failed: w.failed,
        reassignedOut: w.reassignedOut,
        reassignedIn: w.reassignedIn,
        avgCompletionMinutes: avg(w.completionMins),
        completionRate: denom > 0 ? round2((w.completed / denom) * 100) : null,
        workloadPct:
          totalEffectiveAssignments > 0 ? round2((effective / totalEffectiveAssignments) * 100) : 0,
      };
    })
    .sort((a, b) => b.assigned - a.assigned || a.workerName.localeCompare(b.workerName));

  const requestingRooms = byRoom.filter((r) => r.total > 0);
  const categories: CategoryAnalyticsItem[] = [...categoryCounts.entries()]
    .map(([category, count]) => ({
      category,
      count,
      percentage: totalRequests > 0 ? round2((count / totalRequests) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const byBlock = [...blockCounts.entries()]
    .map(([blockName, count]) => ({
      blockName,
      count,
      percentage: totalRequests > 0 ? round2((count / totalRequests) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const demandBuckets = [
    { label: '1 request', rooms: requestingRooms.filter((r) => r.total === 1).length },
    { label: '2–3 requests', rooms: requestingRooms.filter((r) => r.total >= 2 && r.total <= 3).length },
    { label: '4+ requests', rooms: requestingRooms.filter((r) => r.total >= 4).length },
  ];

  const activeWorkers = byWorker.filter((w) => w.assigned > 0);
  const totalCompletedByWorkers = byWorker.reduce((s, w) => s + w.completed, 0);
  const workerEligibleTotal = byWorker.reduce(
    (s, w) => s + (w.assigned - w.cancelled - w.reassignedOut),
    0,
  );
  const highest = activeWorkers[0] ?? null;

  let peakHour: number | null = null;
  let peakHourVal = 0;
  byHour.forEach((v, h) => {
    if (v > peakHourVal) {
      peakHourVal = v;
      peakHour = h;
    }
  });

  // Operational bottlenecks (informational)
  const bottlenecks: BottleneckAlert[] = [];
  if (longUnassignedIds.length > 0) {
    bottlenecks.push({
      kind: 'LONG_UNASSIGNED',
      severity: 'warning',
      title: `${longUnassignedIds.length} request(s) waiting >3h without assignment`,
      detail: 'Unassigned requests are delaying response SLA.',
    });
  }
  const highDemandRooms = requestingRooms.filter((r) => r.total >= 4);
  if (highDemandRooms.length > 0) {
    bottlenecks.push({
      kind: 'HIGH_DEMAND_ROOM',
      severity: 'info',
      title: `${highDemandRooms.length} room(s) with 4+ requests`,
      detail: 'Repeated demand may indicate unresolved maintenance or missed areas.',
    });
  }
  const overloadedWorkers = byWorker.filter((w) => w.pending >= 4);
  if (overloadedWorkers.length > 0) {
    bottlenecks.push({
      kind: 'HIGH_PENDING_WORKER',
      severity: 'warning',
      title: `${overloadedWorkers.length} worker(s) with 4+ pending tasks`,
      detail: 'Consider rebalancing pending assignments across active staff.',
    });
  }
  const cancelledRooms = requestingRooms.filter((r) => r.cancelled >= 2);
  if (cancelledRooms.length > 0) {
    bottlenecks.push({
      kind: 'REPEATED_CANCELLATION',
      severity: 'info',
      title: `${cancelledRooms.length} room(s) with repeated cancellations`,
      detail: 'Check whether preferred time slots align with student availability.',
    });
  }

  return {
    range: { from: fromStr, to: toStr, days },
    overview: {
      totalRequests,
      completed,
      pending,
      inProgress,
      unassigned,
      cancelled,
      failed,
      eligible,
      completionRate: eligible > 0 ? round2((completed / eligible) * 100) : null,
      assignmentRate: eligible > 0 ? round2((assignedEligible / eligible) * 100) : null,
      reassignmentRate:
        assignedEligible > 0 ? round2((reassignedRequestCount / assignedEligible) * 100) : null,
      avgResponseMinutes: avg(responseMins),
      medianResponseMinutes: med === null ? null : round1(med),
      avgResolutionMinutes: avg(resolutionMins),
    },
    roomsSummary: {
      totalRoomsRequesting: requestingRooms.length,
      avgRequestsPerRoom:
        requestingRooms.length > 0 ? round2(totalRequests / requestingRooms.length) : 0,
      topCategory: categories[0]?.category ?? null,
      byBlock,
      demandBuckets,
    },
    workersSummary: {
      totalActiveWorkers: activeWorkers.length,
      totalAssignments: totalEffectiveAssignments,
      unassignedCount: unassigned,
      overallCompletionRate:
        workerEligibleTotal > 0 ? round2((totalCompletedByWorkers / workerEligibleTotal) * 100) : null,
      avgWorkload:
        activeWorkers.length > 0 ? round1(totalEffectiveAssignments / activeWorkers.length) : 0,
      highestWorkloadWorker: highest
        ? { name: highest.workerName, count: highest.assigned - highest.reassignedOut, workloadPct: highest.workloadPct }
        : null,
      workersWithPending: byWorker.filter((w) => w.pending > 0).length,
    },
    categories,
    time: {
      perDay: [...perDay].map(([date, v]) => ({ date, ...v })),
      byHour,
      byWeekday: WEEKDAYS.map((day, idx) => ({ day, count: byWeekdayCounts[idx] ?? 0 })),
      heatmap,
      peakHour,
      avgDailyRequests: round1(totalRequests / days),
      avgDailyCompletions: round1(completed / days),
    },
    bottlenecks,
    byRoom,
    byWorker,
    assignmentHistory: assignmentHistoryOut,
  };
}
