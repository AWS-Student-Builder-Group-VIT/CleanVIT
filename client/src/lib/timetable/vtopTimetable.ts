/**
 * VIT Vellore FFCS/VTOP timetable parser.
 * Slot definitions mirror the VIT Vellore chart supplied for CleanVIT.
 * Unknown slot codes fail closed so they are never treated as free time.
 */
export const WEEKDAYS = [
  { dayOfWeek: 1, label: 'Monday' },
  { dayOfWeek: 2, label: 'Tuesday' },
  { dayOfWeek: 3, label: 'Wednesday' },
  { dayOfWeek: 4, label: 'Thursday' },
  { dayOfWeek: 5, label: 'Friday' },
] as const;

export interface VtopSlotOccurrence {
  slotCode: string;
  dayOfWeek: number;
  dayLabel: string;
  startMinute: number;
  endMinute: number;
}

export interface ParsedTimetableEntry extends VtopSlotOccurrence {
  courseCode: string;
  courseTitle: string;
  classType: string | null;
  venue: string | null;
}

export interface ParsedVtopTimetable {
  entries: ParsedTimetableEntry[];
  courseCount: number;
  classRowCount: number;
  slotCodes: string[];
  unknownSlotCodes: string[];
  warnings: string[];
}

type Interval = readonly [number, number];
const minute = (value: string) => {
  const [hour = 0, min = 0] = value.split(':').map(Number);
  return hour * 60 + min;
};

// Theory-hour columns from the supplied chart. Columns 6 and 12 are lab-only.
const theoryTimes: (Interval | null)[] = [
  [minute('08:00'), minute('08:50')],
  [minute('09:00'), minute('09:50')],
  [minute('10:00'), minute('10:50')],
  [minute('11:00'), minute('11:50')],
  [minute('12:00'), minute('12:50')],
  null,
  [minute('14:00'), minute('14:50')],
  [minute('15:00'), minute('15:50')],
  [minute('16:00'), minute('16:50')],
  [minute('17:00'), minute('17:50')],
  [minute('18:00'), minute('18:50')],
  null,
  [minute('19:01'), minute('19:50')],
];

// Lab-hour columns from the supplied chart, including the shorter inter-period gaps.
const labTimes: Interval[] = [
  [minute('08:00'), minute('08:50')],
  [minute('08:51'), minute('09:40')],
  [minute('09:51'), minute('10:40')],
  [minute('10:41'), minute('11:30')],
  [minute('11:40'), minute('12:30')],
  [minute('12:31'), minute('13:20')],
  [minute('14:00'), minute('14:50')],
  [minute('14:51'), minute('15:40')],
  [minute('15:51'), minute('16:40')],
  [minute('16:41'), minute('17:30')],
  [minute('17:40'), minute('18:30')],
  [minute('18:31'), minute('19:20')],
];

// Read each day row left-to-right from the provided VIT Vellore chart.
const theoryGrid: Record<number, (string | null)[]> = {
  1: ['A1', 'F1', 'D1', 'TB1', 'TG1', null, 'A2', 'F2', 'D2', 'TB2', 'TG2', null, 'V3'],
  2: ['B1', 'G1', 'E1', 'TC1', 'TAA1', null, 'B2', 'G2', 'E2', 'TC2', 'TAA2', null, 'V4'],
  3: ['C1', 'A1', 'F1', 'V1', 'V2', null, 'C2', 'A2', 'F2', 'TD2', 'TBB2', null, 'V5'],
  4: ['D1', 'B1', 'G1', 'TE1', 'TCC1', null, 'D2', 'B2', 'G2', 'TE2', 'TCC2', null, 'V6'],
  5: ['E1', 'C1', 'TA1', 'TF1', 'TD1', null, 'E2', 'C2', 'TA2', 'TF2', 'TDD2', null, 'V7'],
};

const slotMap = new Map<string, VtopSlotOccurrence[]>();

function addSlot(code: string, dayOfWeek: number, interval: Interval) {
  const day = WEEKDAYS[dayOfWeek - 1];
  if (!day) return;
  const key = code.toUpperCase();
  const occurrences = slotMap.get(key) ?? [];
  occurrences.push({
    slotCode: key,
    dayOfWeek,
    dayLabel: day.label,
    startMinute: interval[0],
    endMinute: interval[1],
  });
  slotMap.set(key, occurrences);
}

for (const [dayKey, theorySlots] of Object.entries(theoryGrid)) {
  const day = Number(dayKey);
  const labBase = (day - 1) * 6 + 1;
  const labCodes = [
    ...Array.from({ length: 6 }, (_, i) => 'L' + (labBase + i)),
    ...Array.from({ length: 6 }, (_, i) => 'L' + (labBase + 30 + i)),
  ];

  theorySlots.forEach((code, column) => {
    const interval = theoryTimes[column];
    if (code && interval) addSlot(code, day, interval);
  });
  labCodes.forEach((code, column) => addSlot(code, day, labTimes[column]!));
}

const slotTokenPattern = /\b(?:TAA|TBB|TCC|TDD|TA|TB|TC|TD|TE|TF|TG|[A-G])\s*[12]\b|\bV\s*[1-7]\b|\bL\s*(?:[1-9]|[1-5]\d|60)\b/gi;

function decodeHtml(value: string): string {
  return value
    .replace(/<br\s*\/?\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (char === '"' && quoted && line[i + 1] === '"') {
      current += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      cells.push(current.trim());
      current = '';
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

function parseHtmlRows(source: string): string[][] {
  const rows: string[][] = [];
  for (const rowMatch of source.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...rowMatch[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
      .map((cell) => decodeHtml(cell[1]!));
    if (cells.length) rows.push(cells);
  }
  return rows;
}

function parseDelimitedRows(source: string): string[][] {
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const markdown = lines.filter((line) => line.includes('|'));
  if (markdown.length) {
    return markdown
      .map((line) => line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(decodeHtml))
      .filter((cells) => !cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim())));
  }
  // Browser copies of VTOP tables are commonly TSV. Cells containing <br>
  // may become physical newlines, so join fragments until all header columns
  // have been recovered instead of treating each physical line as a new row.
  const physicalLines = source.split(/\r?\n/);
  const headerLineIndex = physicalLines.findIndex((line) =>
    line.includes('\t') &&
    /course/i.test(line) &&
    /slot\s*\/\s*venue/i.test(line),
  );
  if (headerLineIndex >= 0) {
    const expectedColumns = physicalLines[headerLineIndex]!.split('\t').length;
    const rows: string[][] = [];
    let pending = '';

    for (const physicalLine of physicalLines.slice(headerLineIndex)) {
      const fragment = physicalLine.trim();
      if (!fragment) continue;
      pending = pending ? pending + ' ' + fragment : fragment;
      if (pending.split('\t').length >= expectedColumns) {
        rows.push(pending.split('\t').map(decodeHtml));
        pending = '';
      }
    }
    if (pending && pending.split('\t').length >= expectedColumns) {
      rows.push(pending.split('\t').map(decodeHtml));
    }
    return rows;
  }

  const tabSeparated = lines.filter((line) => line.includes('\t'));
  if (tabSeparated.length) return tabSeparated.map((line) => line.split('\t').map(decodeHtml));
  const csv = lines.filter((line) => line.includes(','));
  if (csv.length) return csv.map((line) => parseCsvLine(line).map(decodeHtml));
  return [];
}

function findColumn(headers: string[], patterns: RegExp[]): number {
  return headers.findIndex((header) => patterns.some((pattern) => pattern.test(header.trim())));
}

function parseCourse(value: string): { courseCode: string; courseTitle: string; classType: string | null } {
  const course = decodeHtml(value);
  const match = /^([A-Z]{2,}[A-Z0-9]*\d{2,})\s*[-–]\s*(.+)$/i.exec(course);
  const rawTitle = match?.[2] ?? course;
  const typeMatch = /\(([^()]*)\)\s*$/.exec(rawTitle);
  return {
    courseCode: (match?.[1] ?? 'UNKNOWN').toUpperCase(),
    courseTitle: rawTitle.replace(/\s*\([^()]*\)\s*$/, '').trim(),
    classType: typeMatch?.[1]?.trim() || null,
  };
}

function parseSlotCell(value: string) {
  const decoded = decodeHtml(value);
  const slotSegment = decoded.split(/\s+[-–]\s+/)[0] ?? decoded;
  const codes = [...slotSegment.matchAll(slotTokenPattern)]
    .map((match) => match[0].replace(/\s+/g, '').toUpperCase());
  const uniqueCodes = [...new Set(codes)];
  const components = slotSegment.split(/[+/;,]/).map((part) => part.trim().toUpperCase()).filter(Boolean);
  const unknown = components.filter((part) => !slotMap.has(part) && /^[A-Z]{1,4}\d{1,2}$/.test(part));
  const venue = decoded.match(/\s+[-–]\s+(.+)$/)?.[1]?.trim() ?? null;
  return { codes: uniqueCodes, venue: venue || null, unknown: [...new Set(unknown)] };
}

/**
 * Accepts VTOP copied text (tab-separated), Markdown, CSV, or a saved VTOP HTML page.
 * VTOP passwords are neither requested nor stored.
 */
export function parseVtopTimetable(source: string): ParsedVtopTimetable {
  if (typeof source !== 'string' || source.trim().length < 20 || source.length > 80_000) {
    throw new Error('Paste or upload a VTOP registered-course table (maximum 80 KB).');
  }

  const rows = /<tr\b/i.test(source) ? parseHtmlRows(source) : parseDelimitedRows(source);
  const headerIndex = rows.findIndex((row) =>
    row.some((cell) => /slot\s*\/\s*venue|slot\s+venue/i.test(decodeHtml(cell))),
  );
  if (headerIndex < 0) {
    throw new Error('Could not find the VTOP "Slot / Venue" column. Copy the registered-course table including its header.');
  }

  const headers = rows[headerIndex]!.map(decodeHtml);
  const slotIndex = findColumn(headers, [/slot\s*\/\s*venue/i, /slot\s+venue/i]);
  const courseIndex = findColumn(headers, [/^course$/i]);
  const statusIndex = findColumn(headers, [/status\s*&\s*ref/i, /^status$/i]);
  if (slotIndex < 0 || courseIndex < 0) {
    throw new Error('The VTOP table must contain both Course and Slot / Venue columns.');
  }

  const entries: ParsedTimetableEntry[] = [];
  const unknownSlotCodes = new Set<string>();
  const warnings: string[] = [];
  const courses = new Set<string>();
  const slotCodes = new Set<string>();
  let classRowCount = 0;

  for (const row of rows.slice(headerIndex + 1)) {
    if (row.every((cell) => !cell.trim())) continue;
    const status = statusIndex >= 0 ? decodeHtml(row[statusIndex] ?? '') : '';
    if (status && /withdrawn|dropped|rejected|cancelled|not registered/i.test(status)) continue;
    if (status && !/registered|approved/i.test(status)) continue;

    const courseCell = decodeHtml(row[courseIndex] ?? '');
    const slotCell = decodeHtml(row[slotIndex] ?? '');
    if (!courseCell || !slotCell) continue;

    const course = parseCourse(courseCell);
    const parsedSlotCell = parseSlotCell(slotCell);
    parsedSlotCell.unknown.forEach((code) => unknownSlotCodes.add(code));
    if (!parsedSlotCell.codes.length) continue;

    classRowCount++;
    courses.add(course.courseCode + ':' + course.courseTitle);
    for (const code of parsedSlotCell.codes) {
      const occurrences = slotMap.get(code);
      if (!occurrences) {
        unknownSlotCodes.add(code);
        continue;
      }
      slotCodes.add(code);
      for (const occurrence of occurrences) {
        entries.push({ ...course, ...occurrence, venue: parsedSlotCell.venue });
      }
    }
  }

  if (unknownSlotCodes.size) {
    warnings.push('Unsupported VIT slot codes: ' + [...unknownSlotCodes].sort().join(', ') + '. No timetable was saved.');
  }
  if (!entries.length) {
    throw new Error(warnings[0] ?? 'No registered VIT theory or lab slots were found. Check that the table contains registered courses.');
  }

  entries.sort((a, b) =>
    a.dayOfWeek - b.dayOfWeek ||
    a.startMinute - b.startMinute ||
    a.courseCode.localeCompare(b.courseCode),
  );

  return {
    entries,
    courseCount: courses.size,
    classRowCount,
    slotCodes: [...slotCodes].sort(),
    unknownSlotCodes: [...unknownSlotCodes].sort(),
    warnings,
  };
}

export function getSlotOccurrences(slotCode: string): VtopSlotOccurrence[] {
  return slotMap.get(slotCode.trim().toUpperCase())?.map((item) => ({ ...item })) ?? [];
}
