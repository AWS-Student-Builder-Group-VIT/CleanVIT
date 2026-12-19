import { describe, expect, it } from 'vitest';
import { getSlotOccurrences, parseVtopTimetable } from '../src/modules/timetable/vtopTimetable.js';

const markdown = [
  '| Sl.No | Course | Slot / Venue | Status & Ref. No. |',
  '| --- | --- | --- | --- |',
  '| 1 | BACSE201 - Models of Computation<br>( Theory Only ) | C2+TC2 - PRP333 | Registered and Approved |',
  '| 2 | BACSE204 - Software Engineering<br>( Embedded Lab ) | L7+L8 - PRP353 | Registered and Approved |',
  '| 3 | BAHUM103 - Ethics and Values<br>( Theory Only ) | F2 - PRP304 | Registered and Approved |',
].join('\n');

const suppliedStudentTable = [
  '| Sl.No | Course | Slot / Venue | Status & Ref. No. |',
  '| --- | --- | --- | --- |',
  '| 1 | BACSE201 - Models of Computation<br>( Theory Only ) | C2+TC2 - PRP333 | Registered and Approved |',
  '| 2 | BACSE204 - Software Engineering<br>( Embedded Theory ) | E2+TE2 - PRP333 | Registered and Approved |',
  '| 3 | BACSE204 - Software Engineering<br>( Embedded Lab ) | L7+L8 - PRP353 | Registered and Approved |',
  '| 4 | BACSE205 - Fundamentals of Artificial Intelligence and Machine Learning<br>( Embedded Theory ) | G2+TG2 - PRP306 | Registered and Approved |',
  '| 5 | BACSE205 - Fundamentals of Artificial Intelligence and Machine Learning<br>( Embedded Lab ) | L13+L14 - SJT517 | Registered and Approved |',
  '| 6 | BACSE301 - Exploratory Data Analysis<br>( Embedded Theory ) | B2+TB2 - PRP313 | Registered and Approved |',
  '| 7 | BACSE301 - Exploratory Data Analysis<br>( Embedded Lab ) | L9+L10 - PRP347 | Registered and Approved |',
  '| 8 | BACSE325 - Full Stack Development<br>( Embedded Theory ) | A2 - PRP309 | Registered and Approved |',
  '| 9 | BACSE325 - Full Stack Development<br>( Embedded Lab ) | L11+L12+L15+L16 - PRP137 | Registered and Approved |',
  '| 10 | BAHUM103 - Ethics and Values<br>( Theory Only ) | F2 - PRP304 | Registered and Approved |',
  '| 11 | BASTS102 - Qualitative and Quantitative Skills Practice II<br>( Soft Skill ) | D2+TD2 - PRP318 | Registered and Approved |',
].join('\n');

describe('VIT Vellore VTOP timetable parser', () => {
  it('parses copied Markdown course tables and separates course metadata', () => {
    const result = parseVtopTimetable(markdown);

    expect(result.courseCount).toBe(3);
    expect(result.classRowCount).toBe(3);
    expect(result.slotCodes).toEqual(['C2', 'F2', 'L7', 'L8', 'TC2']);
    expect(result.unknownSlotCodes).toEqual([]);
    expect(result.entries).toContainEqual(expect.objectContaining({
      courseCode: 'BACSE201',
      courseTitle: 'Models of Computation',
      classType: 'Theory Only',
      slotCode: 'C2',
      dayLabel: 'Wednesday',
      startMinute: 14 * 60,
      endMinute: 14 * 60 + 50,
    }));
  });

  it('parses the complete 11-row timetable supplied for implementation', () => {
    const result = parseVtopTimetable(suppliedStudentTable);

    expect(result.classRowCount).toBe(11);
    expect(result.courseCount).toBe(7);
    expect(result.unknownSlotCodes).toEqual([]);
    expect(result.entries).toContainEqual(expect.objectContaining({
      courseCode: 'BACSE325',
      slotCode: 'L15',
      dayLabel: 'Wednesday',
      startMinute: 9 * 60 + 51,
      endMinute: 10 * 60 + 40,
    }));
    expect(result.entries).toContainEqual(expect.objectContaining({
      courseCode: 'BASTS102',
      slotCode: 'TD2',
      dayLabel: 'Wednesday',
      startMinute: 17 * 60,
      endMinute: 17 * 60 + 50,
    }));
  });

  it('parses browser-copied VTOP TSV when line breaks split cells across physical lines', () => {
    const copiedFromBrowser = [
      'Sl.No\tClass Group\tCourse\tL T P J C\tCategory\tCourse Option\tClass Id\tSlot/ Venue\tFaculty Details\tRegistered / Updated Date & Time\tAttendance Date/ Type\tStatus & Ref. No.',
      '1\tGeneral (Semester)\tBACSE201 - Models of Computation',
      '( Theory Only )\t3 1 0 0 4.0\tProgramme Core Courses\tRegular\tVL2026270500985\tC2+TC2+TCC2 -',
      'PRP333\tISLABUDEEN M -',
      'SCOPE\t01-Nov-2026 14:05\t02-Nov-2026',
      '- Biometric\tRegistered and Approved',
    ].join('\n');

    const result = parseVtopTimetable(copiedFromBrowser);
    expect(result.courseCount).toBe(1);
    expect(result.slotCodes).toEqual(['C2', 'TC2', 'TCC2']);
    expect(result.entries).toContainEqual(expect.objectContaining({
      courseCode: 'BACSE201',
      classType: 'Theory Only',
      slotCode: 'C2',
    }));
  });

  it('accepts the en dash used in some VTOP exports', () => {
    const enDash = String.fromCharCode(0x2013)
    const source = markdown
      .replace('BACSE201 - Models', 'BACSE201 ' + enDash + ' Models')
      .replace('C2+TC2 - PRP333', 'C2+TC2 ' + enDash + ' PRP333')
    const result = parseVtopTimetable(source)
    expect(result.entries).toContainEqual(expect.objectContaining({
      courseCode: 'BACSE201',
      courseTitle: 'Models of Computation',
      slotCode: 'C2',
      dayLabel: 'Wednesday',
    }))
  });

  it('maps paired theory slots to all occurrences in the weekday chart', () => {
    const c2 = getSlotOccurrences('C2');
    expect(c2).toEqual([
      expect.objectContaining({ dayLabel: 'Wednesday', startMinute: 14 * 60, endMinute: 14 * 60 + 50 }),
      expect.objectContaining({ dayLabel: 'Friday', startMinute: 15 * 60, endMinute: 15 * 60 + 50 }),
    ]);

    const tc2 = getSlotOccurrences('TC2');
    expect(tc2).toEqual([
      expect.objectContaining({ dayLabel: 'Tuesday', startMinute: 17 * 60, endMinute: 17 * 60 + 50 }),
    ]);
  });

  it('keeps the distinct lab-hour timing, including its 1-minute and 10-minute gaps', () => {
    const result = parseVtopTimetable(markdown);
    const lab = result.entries.filter((entry) => entry.courseCode === 'BACSE204');

    expect(lab).toEqual(expect.arrayContaining([
      expect.objectContaining({ slotCode: 'L7', dayLabel: 'Tuesday', startMinute: 8 * 60, endMinute: 8 * 60 + 50 }),
      expect.objectContaining({ slotCode: 'L8', dayLabel: 'Tuesday', startMinute: 8 * 60 + 51, endMinute: 9 * 60 + 40 }),
    ]));
  });

  it('understands saved VTOP HTML tables and ignores unapproved/dropped rows', () => {
    const html = [
      '<table>',
      '<tr><th>Course</th><th>Slot / Venue</th><th>Status &amp; Ref. No.</th></tr>',
      '<tr><td>BACSE205 - Fundamentals of AI<br>(Embedded Theory)</td><td>G2+TG2 - PRP306</td><td>Registered and Approved</td></tr>',
      '<tr><td>BACSE999 - Dropped course</td><td>A1 - PRP001</td><td>Dropped</td></tr>',
      '</table>',
    ].join('');

    const result = parseVtopTimetable(html);
    expect(result.courseCount).toBe(1);
    expect(result.slotCodes).toEqual(['G2', 'TG2']);
  });

  it('reports unknown slot codes so they cannot be silently treated as free time', () => {
    const unsupported = markdown.replace('C2+TC2', 'ZZ9+TC2');
    const result = parseVtopTimetable(unsupported);
    expect(result.unknownSlotCodes).toContain('ZZ9');
    expect(result.warnings[0]).toMatch(/Unsupported VIT slot codes: ZZ9/);
  });

  it('rejects input that does not contain the VTOP course-table header', () => {
    expect(() => parseVtopTimetable('BACSE201 - Models of Computation')).toThrow(/Slot/);
  });
});
