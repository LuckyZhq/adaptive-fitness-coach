// Shared date + plan helpers for the fitness space.
// All dates are local calendar dates in YYYY-MM-DD form.
//
// Plan parameters are NOT hard-coded here: they come from the backend via
// getState's planParams (see server/src/actions.ts) and are passed in.

export function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function todayStr(): string {
  return toDateStr(new Date());
}

export function parseDateStr(s: string): Date {
  return new Date(`${s}T00:00:00`);
}

export function addDays(s: string, n: number): string {
  const d = parseDateStr(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

/** Whole days from a to b (b - a). */
export function diffDays(a: string, b: string): number {
  const ms = parseDateStr(b).getTime() - parseDateStr(a).getTime();
  return Math.round(ms / 86400000);
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function weekdayOf(s: string): string {
  return WEEKDAYS[parseDateStr(s).getDay()] ?? "";
}

/** "12月7日 周一" */
export function formatDateLabel(s: string): string {
  const d = parseDateStr(s);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${weekdayOf(s)}`;
}

/** Monday (YYYY-MM-DD) of the week containing s. */
export function mondayOfWeek(s: string): string {
  const dow = parseDateStr(s).getDay(); // 0 = Sunday
  const offset = dow === 0 ? -6 : 1 - dow;
  return addDays(s, offset);
}

/** The slice of planParams the date/goal helpers need. */
export interface PlanLike {
  planStart: string;
  stepGoals: { fromWeek: number; steps: number }[];
}

/** 1-based plan week for a date; null before the plan starts. */
export function planWeekOf(s: string, plan: PlanLike | null | undefined): number | null {
  if (!plan) return null;
  const diff = diffDays(plan.planStart, s);
  if (diff < 0) return null;
  return Math.floor(diff / 7) + 1;
}

/** Daily step goal in force on a date, from the plan's per-week rules.
    Dates before the plan start use the earliest rule. */
export function stepGoalOf(s: string, plan: PlanLike | null | undefined): number {
  const rules = plan?.stepGoals ?? [];
  if (rules.length === 0) return 8000;
  const week = planWeekOf(s, plan);
  let goal = rules[0]?.steps ?? 8000;
  for (const rule of rules) {
    if (week != null && week >= rule.fromWeek) goal = rule.steps;
  }
  return goal;
}

/** Round to 1 decimal, dropping a trailing .0 */
export function fmtNum(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}
