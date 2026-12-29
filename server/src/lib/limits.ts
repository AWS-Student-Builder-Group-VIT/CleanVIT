import { Errors } from './errors.js';

/** What the typed-in details of people may look like. Each check says what is wrong, or null. */

export function nameProblem(name: string): string | null {
  if (name.length < 2 || name.length > 60) return 'Names are 2 to 60 letters long';
  if (/\d/.test(name)) return 'A name cannot have numbers in it';
  return null;
}

export const regNoProblem = (regNo: string): string | null =>
  /^\d{2}[A-Z]{3}\d{4}$/.test(regNo) ? null : 'Registration numbers look like 23BCE1001';

/** VIT's Google accounts carry the number after the name: "NAMAN JAIN 26BDS0003". */
export const regNoInName = (name: string): string | null => /\b\d{2}[A-Z]{3}\d{4}$/i.exec(name.trim())?.[0].toUpperCase() ?? null;

export const empIdProblem = (empId: string): string | null =>
  /^[A-Za-z0-9-]{3,15}$/.test(empId) ? null : 'Employee ID: 3 to 15 letters, numbers or dashes';

/**
 * Refuses a bad value. One that is already saved and isn't being changed is let through, so
 * older records can still be edited.
 */
export function check(problem: (v: string) => string | null, next: string | null | undefined, saved?: string | null): void {
  if (!next || next === saved) return;
  const reason = problem(next);
  if (reason) throw Errors.badRequest('INVALID_VALUE', reason);
}
