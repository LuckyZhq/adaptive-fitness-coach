// Actions for the fitness space: daily workout check-ins, weight / waist
// measurements (user-entered), Garmin daily wellness rows (sleep,
// heart rate, Body Battery, HRV, stress) imported from the user's own
// Garmin Connect CN account via the custom.garmin-cn connector, plus
// set-level exercise records, subjective feedback, and an advice log
// used by the adaptive fitness coach workflow. Manual Garmin syncs are
// rate-limited to one successful trigger per 15 minutes; the last
// trigger time is persisted in the app_meta table and shared with the
// daily scheduled sync (refreshGarminScheduled), which bypasses the
// cooldown but still records its trigger time.

import {
  defineAction,
  z,
  type ActionsModule,
  type Ctx,
} from "@hatch/space-sdk";
import { asc, eq } from "drizzle-orm";
import * as schema from "./schema";

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为 YYYY-MM-DD");

const checkinRow = z.object({
  id: z.number(),
  date: z.string(),
  kind: z.enum(["上肢", "下肢", "有氧", "休息"]),
  durationMin: z.number().nullable(),
  steps: z.number().nullable(),
  note: z.string().nullable(),
});

const measurementRow = z.object({
  id: z.number(),
  date: z.string(),
  weightKg: z.number().nullable(),
  waistCm: z.number().nullable(),
});

const healthRow = z.object({
  id: z.number(),
  date: z.string(),
  garminSteps: z.number().nullable(),
  distanceM: z.number().nullable(),
  totalKcal: z.number().nullable(),
  activeKcal: z.number().nullable(),
  restingHr: z.number().nullable(),
  maxHr: z.number().nullable(),
  avgStress: z.number().nullable(),
  bbHigh: z.number().nullable(),
  bbLow: z.number().nullable(),
  bbCharged: z.number().nullable(),
  bbDrained: z.number().nullable(),
  sleepSec: z.number().nullable(),
  deepSec: z.number().nullable(),
  lightSec: z.number().nullable(),
  remSec: z.number().nullable(),
  awakeSec: z.number().nullable(),
  sleepScore: z.number().nullable(),
  hrvMs: z.number().nullable(),
  hrvWeeklyMs: z.number().nullable(),
  sleepStartIso: z.string().nullable(),
  sleepEndIso: z.string().nullable(),
  awakeCount: z.number().nullable(),
  sleepNeedMin: z.number().nullable(),
  bbChargeOvernight: z.number().nullable(),
});

const healthInput = z.object({
  date: dateString,
  garminSteps: z.number().int().min(0).max(200000).nullable().optional(),
  distanceM: z.number().int().min(0).max(500000).nullable().optional(),
  totalKcal: z.number().min(0).max(20000).nullable().optional(),
  activeKcal: z.number().min(0).max(20000).nullable().optional(),
  restingHr: z.number().int().min(20).max(220).nullable().optional(),
  maxHr: z.number().int().min(20).max(240).nullable().optional(),
  // Garmin reports -2 as its "no data" sentinel for stress; accepted here
  // and normalized to null in the import handler.
  avgStress: z.number().int().min(-100).max(100).nullable().optional(),
  bbHigh: z.number().int().min(0).max(100).nullable().optional(),
  bbLow: z.number().int().min(0).max(100).nullable().optional(),
  bbCharged: z.number().int().min(0).max(100).nullable().optional(),
  bbDrained: z.number().int().min(0).max(100).nullable().optional(),
  sleepSec: z.number().int().min(0).max(86400).nullable().optional(),
  deepSec: z.number().int().min(0).max(86400).nullable().optional(),
  lightSec: z.number().int().min(0).max(86400).nullable().optional(),
  remSec: z.number().int().min(0).max(86400).nullable().optional(),
  awakeSec: z.number().int().min(0).max(86400).nullable().optional(),
  sleepScore: z.number().int().min(0).max(100).nullable().optional(),
  hrvMs: z.number().int().min(0).max(500).nullable().optional(),
  hrvWeeklyMs: z.number().int().min(0).max(500).nullable().optional(),
  // Sleep detail: ISO 8601 instants converted from Garmin's GMT epoch
  // timestamps into Asia/Shanghai (never the *Local epoch fields).
  sleepStartIso: z.string().trim().min(1).max(64).nullable().optional(),
  sleepEndIso: z.string().trim().min(1).max(64).nullable().optional(),
  awakeCount: z.number().int().min(0).max(500).nullable().optional(),
  sleepNeedMin: z.number().int().min(0).max(2000).nullable().optional(),
  bbChargeOvernight: z.number().int().min(-100).max(100).nullable().optional(),
});

const exerciseSetRow = z.object({
  id: z.number(),
  sessionId: z.string(),
  recordId: z.string(),
  date: z.string(),
  source: z.string(),
  exercise: z.string(),
  setIndex: z.number().nullable(),
  reps: z.number().nullable(),
  weightKg: z.number().nullable(),
  rir: z.number().nullable(),
  isWarmup: z.boolean(),
  isMaintenance: z.boolean(),
  supersedes: z.string().nullable(),
  durationMin: z.number().nullable(),
  muscleGroup: z.string().nullable(),
  garminActivityId: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.number(),
});

const exerciseSetInput = z.object({
  sessionId: z.string().trim().min(1).max(200),
  recordId: z.string().trim().min(1).max(200),
  date: dateString,
  source: z.string().trim().min(1).max(50),
  exercise: z.string().trim().min(1).max(100),
  setIndex: z.number().int().min(0).max(100).nullable().optional(),
  reps: z.number().int().min(0).max(1000).nullable().optional(),
  weightKg: z.number().min(0).max(1000).nullable().optional(),
  rir: z.number().min(0).max(10).nullable().optional(),
  isWarmup: z.boolean().optional(),
  isMaintenance: z.boolean().optional(),
  supersedes: z.string().trim().min(1).max(200).nullable().optional(),
  durationMin: z.number().int().min(0).max(1440).nullable().optional(),
  muscleGroup: z.string().trim().max(100).nullable().optional(),
  garminActivityId: z.string().trim().max(200).nullable().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
});

const feedbackRow = z.object({
  id: z.number(),
  recordId: z.string(),
  date: z.string(),
  fatigue: z.number().nullable(),
  soreness: z.number().nullable(),
  pain: z.number().nullable(),
  painLocation: z.string().nullable(),
  sorenessByArea: z.string().nullable(),
  redFlag: z.boolean(),
  note: z.string().nullable(),
  source: z.string(),
  supersedes: z.string().nullable(),
  createdAt: z.number(),
});

const score0to10 = z.number().min(0).max(10).nullable().optional();

// JSON payloads are accepted either as an already-encoded JSON string or
// as a plain object/array, and are always stored as JSON text.
const jsonPayload = z.union([
  z.string().max(20000),
  z.record(z.string(), z.unknown()),
  z.array(z.unknown()),
]);

function toJsonText(value: string | Record<string, unknown> | unknown[]): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "{}";
    try {
      JSON.parse(trimmed);
      return trimmed;
    } catch {
      return JSON.stringify({ text: value });
    }
  }
  return JSON.stringify(value);
}

const feedbackInput = z.object({
  recordId: z.string().trim().min(1).max(200),
  date: dateString,
  fatigue: score0to10,
  soreness: score0to10,
  pain: score0to10,
  painLocation: z.string().trim().max(200).nullable().optional(),
  sorenessByArea: z
    .union([z.string().max(5000), z.record(z.string(), z.unknown())])
    .nullable()
    .optional(),
  redFlag: z.boolean().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
  source: z.string().trim().min(1).max(50),
  supersedes: z.string().trim().min(1).max(200).nullable().optional(),
});

const adviceTypeEnum = z.enum(["training", "sleep", "recovery", "periodic"]);
const adviceHorizonEnum = z.enum(["once", "ongoing"]);

/* User-facing rendering of one advice row, derived server-side by
   buildAdviceDisplay. The client renders ONLY this object: raw
   inputs_summary keys, flag enums, version strings and the internal
   note never reach the normal interface. basis entries are whitelisted
   metrics with Chinese labels and formatted values; healthNotes are
   safety concerns surfaced separately from ordinary findings. */
const adviceDisplaySchema = z.object({
  title: z.string(),
  conclusion: z.string().nullable(),
  actions: z.array(z.string()),
  observe: z.array(z.string()),
  basis: z.array(z.object({ label: z.string(), value: z.string() })),
  findings: z.array(z.string()),
  healthNotes: z.array(z.string()),
  typeKey: adviceTypeEnum,
  typeLabel: z.string(),
  horizonLabel: z.string().nullable(),
  periodText: z.string().nullable(),
  reviewText: z.string().nullable(),
});

const adviceRow = z.object({
  id: z.number(),
  adviceId: z.string(),
  loggedAt: z.string(),
  skillVersion: z.string(),
  planVersion: z.string(),
  inputsSummary: z.string(),
  flags: z.string(),
  recommendation: z.string(),
  adviceType: adviceTypeEnum.nullable(),
  horizon: adviceHorizonEnum.nullable(),
  periodText: z.string().nullable(),
  reviewText: z.string().nullable(),
  internalNote: z.string().nullable(),
  userAction: z.string().nullable(),
  feedback: z.string().nullable(),
  display: adviceDisplaySchema,
});

const adviceInput = z.object({
  adviceId: z.string().trim().min(1).max(200),
  loggedAt: z
    .union([z.string().min(1).max(100), z.number().int().positive()])
    .optional(),
  skillVersion: z.string().trim().min(1).max(100),
  planVersion: z.string().trim().min(1).max(100),
  inputsSummary: jsonPayload,
  flags: jsonPayload,
  recommendation: z.string().trim().min(1).max(5000),
  adviceType: adviceTypeEnum.nullable().optional(),
  horizon: adviceHorizonEnum.nullable().optional(),
  periodText: z.string().trim().max(500).nullable().optional(),
  reviewText: z.string().trim().max(1000).nullable().optional(),
  internalNote: z.string().trim().max(5000).nullable().optional(),
  userAction: z.string().trim().max(2000).nullable().optional(),
  feedback: z.string().trim().max(2000).nullable().optional(),
});

/* ---------------- advice display derivation ----------------
   The single place where raw advice data becomes user-facing copy.
   - recommendation is written in a labelled-section protocol:
       标题：… / 结论：… / 行动：… / 观察目标：…
     (行动 items separated by ；). Sections are parsed out here; a
     recommendation that carries internal markers (function names,
     snake_case field names, agent instructions) yields no user copy
     beyond a generic title, so legacy rows degrade safely.
   - inputs_summary metrics pass through a strict whitelist with
     Chinese labels, units and precision; unknown keys never render.
   - flags pass through a whitelist; the SpO2 disposition (whether it
     arrives as a flag or as inputs_summary.spo2_disposition) becomes a
     standalone health note, never a basis row or an enum dump.
   - skillVersion / planVersion / adviceId / internalNote are internal
     and are never copied into the display object. */

const ADVICE_TYPE_LABELS: Record<z.infer<typeof adviceTypeEnum>, string> = {
  training: "当日训练建议",
  sleep: "睡眠改善建议",
  recovery: "恢复与健康关注",
  periodic: "周期性调整建议",
};

const ADVICE_HORIZON_LABELS: Record<z.infer<typeof adviceHorizonEnum>, string> = {
  once: "一次性建议",
  ongoing: "持续执行",
};

const SPO2_HEALTH_NOTE =
  "血氧读数反复异常：先核实佩戴情况，并考虑专业评估";

const ADVICE_FLAG_LABELS: Record<string, string> = {
  sleep_sufficiency_below_reference: "睡眠时长低于健康参考目标",
  late_onset_fixed_wake: "入睡较晚，醒来时间相对固定",
  verify_wear_and_consider_evaluation: SPO2_HEALTH_NOTE,
};

const HEALTH_FLAG_KEYS = new Set(["verify_wear_and_consider_evaluation"]);

function formatAdviceBasisValue(key: string, value: unknown): string | null {
  const num = typeof value === "number" ? value : null;
  const str = typeof value === "string" ? value : null;
  switch (key) {
    case "mean_tst_h":
      return num != null ? `${roundTo(num, 1).toFixed(1)} 小时` : null;
    case "cumulative_shortfall_h":
      return num != null ? `${roundTo(num, 2).toFixed(2)} 小时` : null;
    case "onset_mean":
    case "wake_mean":
      return str;
    case "onset_sd_min":
      return num != null ? `${Math.round(num)} 分钟` : null;
    case "valid_nights":
    case "nights_below_7h":
      return num != null ? `${num} 晚` : null;
    case "baseline_window": {
      if (str == null) return null;
      const parts = str.split("..");
      return parts.length === 2 ? `${parts[0]} 至 ${parts[1]}` : str;
    }
    default:
      return null;
  }
}

const ADVICE_BASIS_LABELS: Record<string, string> = {
  mean_tst_h: "平均睡眠时长",
  onset_mean: "平均入睡时间",
  onset_sd_min: "入睡时间波动",
  wake_mean: "平均醒来时间",
  valid_nights: "有效睡眠记录",
  nights_below_7h: "低于 7 小时夜数",
  cumulative_shortfall_h: "累计低于参考目标的时长",
  baseline_window: "统计窗口",
};

const ADVICE_BASIS_ORDER = [
  "mean_tst_h",
  "valid_nights",
  "nights_below_7h",
  "cumulative_shortfall_h",
  "onset_mean",
  "onset_sd_min",
  "wake_mean",
  "baseline_window",
];

function parseJsonLoose(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Internal markers that must never reach user copy: action / function
    names and snake_case field or rule identifiers. */
function containsInternalMarkers(text: string): boolean {
  return (
    /(updateAdviceOutcome|saveAdvice|updateAdviceContent|importDailyHealth|refreshGarmin)/.test(
      text,
    ) || /[a-z][a-z0-9]*(?:_[a-z0-9]+)+/.test(text)
  );
}

interface AdviceSections {
  title: string | null;
  conclusion: string | null;
  actions: string[];
  observe: string[];
}

const ADVICE_SECTION_LABELS: [keyof AdviceSections, string[]][] = [
  ["title", ["标题"]],
  ["conclusion", ["结论"]],
  ["actions", ["行动建议", "行动"]],
  ["observe", ["观察目标", "观察"]],
];

function splitAdviceItems(text: string): string[] {
  return text
    .split(/[；;\n]/)
    .map((s) => s.trim().replace(/。$/, ""))
    .filter(Boolean);
}

function parseAdviceSections(recommendation: string): AdviceSections {
  const sections: AdviceSections = {
    title: null,
    conclusion: null,
    actions: [],
    observe: [],
  };
  if (containsInternalMarkers(recommendation)) return sections;
  const labelOf = (line: string) => {
    for (const [field, labels] of ADVICE_SECTION_LABELS) {
      for (const label of labels) {
        if (line.startsWith(`${label}：`) || line.startsWith(`${label}:`)) {
          return { field, rest: line.slice(label.length + 1).trim() };
        }
      }
    }
    return null;
  };
  let current: keyof AdviceSections | null = null;
  const buffers: Record<string, string[]> = {
    title: [],
    conclusion: [],
    actions: [],
    observe: [],
  };
  for (const rawLine of recommendation.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const hit = labelOf(line);
    if (hit) {
      current = hit.field;
      if (hit.rest) buffers[hit.field]?.push(hit.rest);
    } else if (current) {
      buffers[current]?.push(line);
    }
  }
  const joined = (field: string) => (buffers[field] ?? []).join("\n").trim();
  const title = joined("title");
  const conclusion = joined("conclusion");
  const actions = joined("actions");
  const observe = joined("observe");
  if (title) sections.title = title;
  if (conclusion) sections.conclusion = conclusion;
  if (actions) sections.actions = splitAdviceItems(actions);
  if (observe) sections.observe = splitAdviceItems(observe);
  // Unlabelled but clean copy: first line is the title, the remainder
  // (if any) reads as the conclusion.
  if (!sections.title && !sections.conclusion) {
    const lines = recommendation
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const first = lines[0];
    if (first) {
      sections.title =
        first.length > 80 ? `${first.slice(0, 80)}…` : first;
      const rest = lines.slice(1).join("\n").trim();
      if (rest) sections.conclusion = rest;
    }
  }
  return sections;
}

type AdviceRowForDisplay = {
  inputsSummary: string;
  flags: string;
  recommendation: string;
  adviceType: z.infer<typeof adviceTypeEnum> | null;
  horizon: z.infer<typeof adviceHorizonEnum> | null;
  periodText: string | null;
  reviewText: string | null;
};

function buildAdviceDisplay(
  row: AdviceRowForDisplay,
): z.infer<typeof adviceDisplaySchema> {
  const inputsParsed = parseJsonLoose(row.inputsSummary);
  const inputs: Record<string, unknown> =
    inputsParsed != null &&
    typeof inputsParsed === "object" &&
    !Array.isArray(inputsParsed)
      ? (inputsParsed as Record<string, unknown>)
      : {};
  const flagsParsed = parseJsonLoose(row.flags);
  const flagList: string[] = Array.isArray(flagsParsed)
    ? flagsParsed.filter((f): f is string => typeof f === "string")
    : flagsParsed != null && typeof flagsParsed === "object"
      ? Object.keys(flagsParsed as Record<string, unknown>)
      : [];

  const basis: { label: string; value: string }[] = [];
  for (const key of ADVICE_BASIS_ORDER) {
    if (!(key in inputs)) continue;
    const label = ADVICE_BASIS_LABELS[key];
    const value = formatAdviceBasisValue(key, inputs[key]);
    if (label && value != null) basis.push({ label, value });
  }

  const findings: string[] = [];
  const healthNotes: string[] = [];
  const pushUnique = (list: string[], v: string) => {
    if (!list.includes(v)) list.push(v);
  };
  for (const flag of flagList) {
    const label = ADVICE_FLAG_LABELS[flag];
    if (!label) continue;
    if (HEALTH_FLAG_KEYS.has(flag)) pushUnique(healthNotes, label);
    else pushUnique(findings, label);
  }
  if (inputs["spo2_disposition"] === "verify_wear_and_consider_evaluation") {
    pushUnique(healthNotes, SPO2_HEALTH_NOTE);
  }

  const type: z.infer<typeof adviceTypeEnum> =
    row.adviceType ??
    (basis.length > 0 || flagList.some((f) => f in ADVICE_FLAG_LABELS)
      ? "sleep"
      : "training");
  const typeLabel = ADVICE_TYPE_LABELS[type];

  const sections = parseAdviceSections(row.recommendation);
  return {
    title: sections.title ?? typeLabel,
    conclusion: sections.conclusion,
    actions: sections.actions,
    observe: sections.observe,
    basis,
    findings,
    healthNotes,
    typeKey: type,
    typeLabel,
    horizonLabel: row.horizon ? ADVICE_HORIZON_LABELS[row.horizon] : null,
    periodText: row.periodText,
    reviewText: row.reviewText,
  };
}

// Plan parameters are the backend's single source of truth for the fat-loss
// plan; the client reads them from getState instead of hard-coding them.
// Example plan parameters — replace every value with your own plan.
const planParamsSchema = z.object({
  planStart: z.string(),
  totalWeeks: z.number(),
  targetWeightKg: z.number(),
  baselineWeightKg: z.number(),
  baselineWaistCm: z.number(),
  weeklyTrainingDays: z.number(),
  deloadWeek: z.number(),
  stepGoals: z.array(
    z.object({ fromWeek: z.number(), steps: z.number() }),
  ),
});

const PLAN_PARAMS: z.infer<typeof planParamsSchema> = {
  planStart: "2026-01-05",
  totalWeeks: 8,
  targetWeightKg: 75,
  baselineWeightKg: 80,
  baselineWaistCm: 90,
  weeklyTrainingDays: 5,
  deloadWeek: 6,
  stepGoals: [
    { fromWeek: 1, steps: 8000 },
    { fromWeek: 3, steps: 9000 },
  ],
};

// Garmin manual-sync cooldown: the「同步佳明」button may successfully
// trigger a sync at most once every 15 minutes, so repeated taps cannot
// hammer the Garmin connector. The last successful trigger time (manual
// or scheduled) is persisted in app_meta, so the limit survives page
// reloads and device changes. The daily scheduled sync bypasses the
// check but still records its trigger time, restarting the cooldown.
const GARMIN_COOLDOWN_MS = 15 * 60 * 1000;
const GARMIN_LAST_SYNC_KEY = "last_garmin_sync_at";

async function getLastGarminSyncAt(ctx: Ctx): Promise<Date | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, GARMIN_LAST_SYNC_KEY));
  const raw = rows[0]?.value;
  if (!raw) return null;
  const ms = Number(raw);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms);
}

async function setLastGarminSyncAt(ctx: Ctx, at: Date): Promise<void> {
  const db = ctx.db<typeof schema>();
  const value = String(at.getTime());
  const existing = await db
    .select({ key: schema.appMeta.key })
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, GARMIN_LAST_SYNC_KEY));
  if (existing[0]) {
    await db
      .update(schema.appMeta)
      .set({ value, updatedAt: at })
      .where(eq(schema.appMeta.key, GARMIN_LAST_SYNC_KEY));
  } else {
    await db
      .insert(schema.appMeta)
      .values({ key: GARMIN_LAST_SYNC_KEY, value, updatedAt: at });
  }
}

function garminCooldownInfo(lastSyncAt: Date | null, now: Date) {
  if (!lastSyncAt) {
    return {
      lastSyncAt: null,
      cooldownRemainingSec: 0,
      cooldownRemainingMin: 0,
    };
  }
  const remainingMs = Math.max(
    0,
    GARMIN_COOLDOWN_MS - (now.getTime() - lastSyncAt.getTime()),
  );
  return {
    lastSyncAt: lastSyncAt.toISOString(),
    cooldownRemainingSec: Math.ceil(remainingMs / 1000),
    cooldownRemainingMin: Math.ceil(remainingMs / 60000),
  };
}

/* ---------------- deterministic sleep analysis ----------------
   Server-side port of the coach skill's sleep_analyze.py (v0.3.0,
   SKILL_VERSION "0.3.0-sleep1"), same definitions and windows:
   - Descriptive only: duration, sufficiency, regularity, structure.
     Never emits a readiness level, never votes in the recovery
     assessment, and never invents a composite score. The Garmin vendor
     score and vendor sleep need pass through labelled as vendor values.
   - The onset-to-wake timestamp span is the sleep INTERVAL, not
     standard time in bed; TST / interval is the「睡眠区间内睡眠占比」
     and is never graded against sleep-efficiency thresholds.
   - Sleep midpoint = midpoint of the onset and wake timestamps.
   - Cumulative shortfall = sum over valid nights of max(0, 7h - TST);
     long nights never offset short ones and missing nights are never
     zero-filled. Sufficiency uses 7d / 28d windows ending at the latest
     valid night; regularity uses a 28d window and needs >= 10 timed
     nights before it summarizes anything.
   - Clock statistics use an 18:00 anchor (minutes since 18:00, modulo
     24h), valid for a main sleep episode starting in the evening or
     early morning; daytime main-sleep records are excluded from
     regularity stats. All clock readings are Asia/Shanghai. */

const SLEEP_ANALYSIS_VERSION = "0.3.0-sleep1";
const SLEEP_TARGET_H = 7;
const SLEEP_ANCHOR_MIN = 18 * 60;
const SLEEP_DAY_MIN = 24 * 60;
const REGULARITY_WINDOW_DAYS = 28;
const REGULARITY_MIN_NIGHTS = 10;
const MIDPOINT_DIFF_MIN_WEEKDAY = 5;
const MIDPOINT_DIFF_MIN_WEEKEND = 2;

function roundTo(x: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

function meanOf(vals: number[]): number {
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

/** Population standard deviation (matches Python statistics.pstdev). */
function pstdevOf(vals: number[]): number {
  if (vals.length === 0) return 0;
  const m = meanOf(vals);
  return Math.sqrt(meanOf(vals.map((v) => (v - m) ** 2)));
}

function dayMsOf(dateStr: string): number {
  const [y = 1970, m = 1, d = 1] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function dateStrFromMs(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const da = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

function addDaysToStr(dateStr: string, n: number): string {
  return dateStrFromMs(dayMsOf(dateStr) + n * 86400000);
}

/** 0 = Sunday … 6 = Saturday, for the calendar date itself. */
function weekdayOfDateStr(dateStr: string): number {
  return new Date(dayMsOf(dateStr)).getUTCDay();
}

const shanghaiClockFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Shanghai",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Minutes since Shanghai midnight (fractional, seconds included). */
function shanghaiClockMinutes(dt: Date): number {
  let h = 0;
  let m = 0;
  let s = 0;
  for (const part of shanghaiClockFormat.formatToParts(dt)) {
    if (part.type === "hour") h = Number(part.value) % 24;
    else if (part.type === "minute") m = Number(part.value);
    else if (part.type === "second") s = Number(part.value);
  }
  return h * 60 + m + s / 60;
}

function clockLabel(clockMin: number): string {
  const total = Math.floor(((clockMin % SLEEP_DAY_MIN) + SLEEP_DAY_MIN) % SLEEP_DAY_MIN);
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function anchoredMinutes(clockMin: number): number {
  return (
    (((clockMin - SLEEP_ANCHOR_MIN) % SLEEP_DAY_MIN) + SLEEP_DAY_MIN) %
    SLEEP_DAY_MIN
  );
}

function unanchorClockLabel(anchored: number): string {
  return clockLabel(anchored + SLEEP_ANCHOR_MIN);
}

/** Parse an ISO instant; a timezone designator is required, mirroring
    the Python analyzer's aware-datetime requirement. */
function parseIsoInstant(value: string | null): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/(z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) return null;
  const dt = new Date(trimmed);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

interface SleepNightInput {
  date: string;
  sleepSec: number | null;
  deepSec: number | null;
  lightSec: number | null;
  remSec: number | null;
  sleepStartIso: string | null;
  sleepEndIso: string | null;
}

interface DerivedNight {
  date: string;
  tstH: number;
  onsetClock: string | null;
  wakeClock: string | null;
  midpointClock: string | null;
  intervalRatioPct: number | null;
  onsetAnchoredMin: number | null;
  wakeAnchoredMin: number | null;
  midpointAnchoredMin: number | null;
  deepPct: number | null;
  lightPct: number | null;
  remPct: number | null;
}

function deriveSleepNight(row: SleepNightInput): DerivedNight | null {
  if (row.sleepSec == null || row.sleepSec <= 0) return null;
  const tstSec = row.sleepSec;
  const derived: DerivedNight = {
    date: row.date,
    tstH: roundTo(tstSec / 3600, 3),
    onsetClock: null,
    wakeClock: null,
    midpointClock: null,
    intervalRatioPct: null,
    onsetAnchoredMin: null,
    wakeAnchoredMin: null,
    midpointAnchoredMin: null,
    deepPct: null,
    lightPct: null,
    remPct: null,
  };
  if (row.deepSec != null && row.lightSec != null && row.remSec != null) {
    derived.deepPct = roundTo((row.deepSec / tstSec) * 100, 1);
    derived.lightPct = roundTo((row.lightSec / tstSec) * 100, 1);
    derived.remPct = roundTo((row.remSec / tstSec) * 100, 1);
  }
  const start = parseIsoInstant(row.sleepStartIso);
  const end = parseIsoInstant(row.sleepEndIso);
  if (!start || !end || end.getTime() <= start.getTime()) return derived;
  const intervalSec = (end.getTime() - start.getTime()) / 1000;
  if (tstSec <= intervalSec + 300) {
    derived.intervalRatioPct = roundTo((tstSec / intervalSec) * 100, 1);
  }
  const startClock = shanghaiClockMinutes(start);
  const endClock = shanghaiClockMinutes(end);
  const startWhole = Math.floor(startClock);
  // Daytime main sleep (onset 06:00–18:00) is outside the anchor's
  // applicable range and stays out of the regularity statistics.
  if (startWhole >= 6 * 60 && startWhole < 18 * 60) return derived;
  const aStart = anchoredMinutes(startClock);
  let aEnd = anchoredMinutes(endClock);
  if (aEnd <= aStart) aEnd += SLEEP_DAY_MIN;
  const mid = (aStart + aEnd) / 2;
  derived.onsetAnchoredMin = roundTo(aStart, 1);
  derived.wakeAnchoredMin = roundTo(aEnd, 1);
  derived.midpointAnchoredMin = roundTo(mid, 1);
  derived.onsetClock = clockLabel(startClock);
  derived.wakeClock = clockLabel(endClock);
  derived.midpointClock = unanchorClockLabel(mid);
  return derived;
}

const sufficiencySchema = z.object({
  windowDays: z.number(),
  windowStart: z.string().nullable(),
  windowEnd: z.string().nullable(),
  validNights: z.number(),
  meanTstH: z.number().nullable(),
  nightsBelowTarget: z.number(),
  pctNightsBelowTarget: z.number().nullable(),
  cumulativeShortfallH: z.number(),
  targetH: z.number(),
});

function sleepSufficiency(
  nights: DerivedNight[],
  endDate: string | null,
  days: number,
): z.infer<typeof sufficiencySchema> {
  if (!endDate) {
    return {
      windowDays: days,
      windowStart: null,
      windowEnd: null,
      validNights: 0,
      meanTstH: null,
      nightsBelowTarget: 0,
      pctNightsBelowTarget: null,
      cumulativeShortfallH: 0,
      targetH: SLEEP_TARGET_H,
    };
  }
  const startDate = addDaysToStr(endDate, -(days - 1));
  const inWindow = nights.filter(
    (n) => n.date >= startDate && n.date <= endDate,
  );
  const shortfalls = inWindow.map((n) => Math.max(0, SLEEP_TARGET_H - n.tstH));
  const below = shortfalls.filter((s) => s > 0).length;
  return {
    windowDays: days,
    windowStart: startDate,
    windowEnd: endDate,
    validNights: inWindow.length,
    meanTstH:
      inWindow.length > 0
        ? roundTo(meanOf(inWindow.map((n) => n.tstH)), 2)
        : null,
    nightsBelowTarget: below,
    pctNightsBelowTarget:
      inWindow.length > 0 ? roundTo((below / inWindow.length) * 100, 1) : null,
    cumulativeShortfallH: roundTo(
      shortfalls.reduce((a, b) => a + b, 0),
      2,
    ),
    targetH: SLEEP_TARGET_H,
  };
}

const regularitySchema = z.object({
  windowDays: z.number(),
  windowStart: z.string().nullable(),
  windowEnd: z.string().nullable(),
  timedNights: z.number(),
  minNightsRequired: z.number(),
  sufficient: z.boolean(),
  onsetMeanClock: z.string().nullable(),
  onsetSdMin: z.number().nullable(),
  wakeMeanClock: z.string().nullable(),
  wakeSdMin: z.number().nullable(),
  midpointMeanClock: z.string().nullable(),
  midpointSdMin: z.number().nullable(),
  weekdayNights: z.number(),
  weekendNights: z.number(),
  weekendMinusWeekdayMidpointMin: z.number().nullable(),
});

function sleepRegularity(
  nights: DerivedNight[],
  endDate: string | null,
  windowDays: number = REGULARITY_WINDOW_DAYS,
): z.infer<typeof regularitySchema> {
  const base: z.infer<typeof regularitySchema> = {
    windowDays,
    windowStart: endDate ? addDaysToStr(endDate, -(windowDays - 1)) : null,
    windowEnd: endDate,
    timedNights: 0,
    minNightsRequired: REGULARITY_MIN_NIGHTS,
    sufficient: false,
    onsetMeanClock: null,
    onsetSdMin: null,
    wakeMeanClock: null,
    wakeSdMin: null,
    midpointMeanClock: null,
    midpointSdMin: null,
    weekdayNights: 0,
    weekendNights: 0,
    weekendMinusWeekdayMidpointMin: null,
  };
  if (!endDate) return base;
  const timed = nights.filter(
    (n) =>
      n.date >= (base.windowStart ?? "") &&
      n.date <= endDate &&
      n.midpointAnchoredMin != null,
  );
  base.timedNights = timed.length;
  const weekdayMids: number[] = [];
  const weekendMids: number[] = [];
  for (const n of timed) {
    if (n.midpointAnchoredMin == null) continue;
    const dow = weekdayOfDateStr(n.date);
    if (dow === 0 || dow === 6) weekendMids.push(n.midpointAnchoredMin);
    else weekdayMids.push(n.midpointAnchoredMin);
  }
  base.weekdayNights = weekdayMids.length;
  base.weekendNights = weekendMids.length;
  if (
    weekdayMids.length >= MIDPOINT_DIFF_MIN_WEEKDAY &&
    weekendMids.length >= MIDPOINT_DIFF_MIN_WEEKEND
  ) {
    base.weekendMinusWeekdayMidpointMin = roundTo(
      meanOf(weekendMids) - meanOf(weekdayMids),
      1,
    );
  }
  if (timed.length < REGULARITY_MIN_NIGHTS) return base;
  base.sufficient = true;
  const statsFor = (
    pick: (n: DerivedNight) => number | null,
  ): { meanClock: string; sdMin: number | null } | null => {
    const vals = timed
      .map(pick)
      .filter((v): v is number => v != null);
    if (vals.length === 0) return null;
    return {
      meanClock: unanchorClockLabel(meanOf(vals) % SLEEP_DAY_MIN),
      sdMin: vals.length > 1 ? roundTo(pstdevOf(vals), 1) : null,
    };
  };
  const onset = statsFor((n) => n.onsetAnchoredMin);
  const wake = statsFor((n) => n.wakeAnchoredMin);
  const midpoint = statsFor((n) => n.midpointAnchoredMin);
  base.onsetMeanClock = onset?.meanClock ?? null;
  base.onsetSdMin = onset?.sdMin ?? null;
  base.wakeMeanClock = wake?.meanClock ?? null;
  base.wakeSdMin = wake?.sdMin ?? null;
  base.midpointMeanClock = midpoint?.meanClock ?? null;
  base.midpointSdMin = midpoint?.sdMin ?? null;
  return base;
}

const stageAvgSchema = z.object({
  nights: z.number(),
  deepPct: z.number().nullable(),
  lightPct: z.number().nullable(),
  remPct: z.number().nullable(),
});

function sleepStageAvg(
  nights: DerivedNight[],
  endDate: string | null,
  days: number,
): z.infer<typeof stageAvgSchema> {
  if (!endDate) return { nights: 0, deepPct: null, lightPct: null, remPct: null };
  const startDate = addDaysToStr(endDate, -(days - 1));
  const staged = nights.filter(
    (n) =>
      n.date >= startDate &&
      n.date <= endDate &&
      n.deepPct != null &&
      n.lightPct != null &&
      n.remPct != null,
  );
  if (staged.length === 0) {
    return { nights: 0, deepPct: null, lightPct: null, remPct: null };
  }
  return {
    nights: staged.length,
    deepPct: roundTo(meanOf(staged.map((n) => n.deepPct ?? 0)), 1),
    lightPct: roundTo(meanOf(staged.map((n) => n.lightPct ?? 0)), 1),
    remPct: roundTo(meanOf(staged.map((n) => n.remPct ?? 0)), 1),
  };
}

/* One calendar day inside a history window. A day with no valid night
   keeps every sleep field null — missing nights are explicit, never
   zero-filled. HRV / resting HR come from the day's health row when one
   exists, independent of whether the night itself was valid. */
const historyDaySchema = z.object({
  date: z.string(),
  tstH: z.number().nullable(),
  onsetAnchoredMin: z.number().nullable(),
  wakeAnchoredMin: z.number().nullable(),
  hrvMs: z.number().nullable(),
  restingHr: z.number().nullable(),
});

/* A precomputed history window (7 / 28 / 60 days, all ending at the
   latest valid night, same definitions as the top-level fields). */
const historyWindowSchema = z.object({
  windowDays: z.number(),
  windowStart: z.string().nullable(),
  windowEnd: z.string().nullable(),
  validNights: z.number(),
  sufficiency: sufficiencySchema,
  regularity: regularitySchema,
  stageAvg: stageAvgSchema,
  series: z.array(historyDaySchema),
});

const sleepHistorySchema = z.object({
  w7: historyWindowSchema,
  w28: historyWindowSchema,
  w60: historyWindowSchema,
});

/* Deterministic per-night summary (50–100 chars): only that night —
   duration vs the 7h reference, the single most notable point, and one
   tonight note taken from the established improvement measures. The
   safety note is separate and only appears under the < 5h rule. */
const dailySummarySchema = z.object({
  date: z.string(),
  summary: z.string(),
  safetyNote: z.string().nullable(),
});

const latestNightSchema = z.object({
  date: z.string(),
  tstSec: z.number(),
  onsetClock: z.string().nullable(),
  wakeClock: z.string().nullable(),
  intervalRatioPct: z.number().nullable(),
  deepSec: z.number().nullable(),
  lightSec: z.number().nullable(),
  remSec: z.number().nullable(),
  awakeSec: z.number().nullable(),
  deepPct: z.number().nullable(),
  lightPct: z.number().nullable(),
  remPct: z.number().nullable(),
  awakeCount: z.number().nullable(),
  sleepScore: z.number().nullable(),
  sleepNeedMin: z.number().nullable(),
  bbChargeOvernight: z.number().nullable(),
});

const sleepAnalysisSchema = z.object({
  version: z.string(),
  generatedAt: z.string(),
  latestDate: z.string().nullable(),
  validNights: z.number(),
  sufficiency7d: sufficiencySchema,
  sufficiency28d: sufficiencySchema,
  regularity28d: regularitySchema,
  stageAvg28d: stageAvgSchema,
  latestNight: latestNightSchema.nullable(),
  history: sleepHistorySchema,
  dailySummaries: z.array(dailySummarySchema),
  conclusions: z.array(z.string()),
  validityNotes: z.array(z.string()),
});

type HealthRowForSleep = SleepNightInput & {
  awakeSec: number | null;
  sleepScore: number | null;
  sleepNeedMin: number | null;
  awakeCount: number | null;
  bbChargeOvernight: number | null;
  hrvMs: number | null;
  restingHr: number | null;
};

function fmtHours(h: number): string {
  return String(roundTo(h, 2));
}

/** "6 小时 12 分" style duration from total minutes. */
function fmtDurMin(totalMin: number): string {
  const m = Math.round(totalMin);
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h <= 0) return `${rest} 分钟`;
  return rest > 0 ? `${h} 小时 ${rest} 分` : `${h} 小时`;
}

function buildHistoryWindow(
  derived: DerivedNight[],
  rawByDate: Map<string, HealthRowForSleep>,
  latestDate: string | null,
  days: number,
): z.infer<typeof historyWindowSchema> {
  const sufficiency = sleepSufficiency(derived, latestDate, days);
  const regularity = sleepRegularity(derived, latestDate, days);
  const stageAvg = sleepStageAvg(derived, latestDate, days);
  const series: z.infer<typeof historyDaySchema>[] = [];
  if (latestDate && sufficiency.windowStart) {
    const nightByDate = new Map(derived.map((n) => [n.date, n]));
    for (let i = 0; i < days; i += 1) {
      const date = addDaysToStr(sufficiency.windowStart, i);
      const night = nightByDate.get(date) ?? null;
      const raw = rawByDate.get(date) ?? null;
      series.push({
        date,
        tstH: night?.tstH ?? null,
        onsetAnchoredMin: night?.onsetAnchoredMin ?? null,
        wakeAnchoredMin: night?.wakeAnchoredMin ?? null,
        hrvMs: raw?.hrvMs ?? null,
        restingHr: raw?.restingHr ?? null,
      });
    }
  }
  return {
    windowDays: days,
    windowStart: sufficiency.windowStart,
    windowEnd: sufficiency.windowEnd,
    validNights: sufficiency.validNights,
    sufficiency,
    regularity,
    stageAvg,
    series,
  };
}

/* Per-night deterministic summary. Priority for the single "most
   notable" point: very short night (also raises the safety note) →
   long in-interval awake time → many vendor awake counts → late onset
   (device estimate, past the current 00:30 lights-out-stage target
   window) → in-interval awake share. The tonight note comes from the
   established improvement measures (lights-out time moving earlier in
   stages; phone off the bed after 23:30) and is appended only for the
   latest night; historical nights stay purely descriptive. */
function buildDailySummary(
  night: DerivedNight,
  raw: HealthRowForSleep,
  isLatest: boolean,
): z.infer<typeof dailySummarySchema> {
  const tstMin = night.tstH * 60;
  const gapMin = Math.round((SLEEP_TARGET_H - night.tstH) * 60);
  const parts: string[] = [];
  if (gapMin > 0) {
    parts.push(
      `昨夜睡眠 ${fmtDurMin(tstMin)}，比 7 小时参考目标少 ${fmtDurMin(gapMin)}`,
    );
  } else if (gapMin < 0) {
    parts.push(
      `昨夜睡眠 ${fmtDurMin(tstMin)}，比 7 小时参考目标多 ${fmtDurMin(-gapMin)}`,
    );
  } else {
    parts.push(`昨夜睡眠 ${fmtDurMin(tstMin)}，正好达到 7 小时参考目标`);
  }
  const awakeMin = raw.awakeSec != null ? raw.awakeSec / 60 : null;
  let focus: string | null = null;
  if (night.tstH < 5) {
    focus = "整夜时长明显不足";
  } else if (awakeMin != null && awakeMin >= 30) {
    focus = `区间内清醒约 ${fmtDurMin(awakeMin)}，偏长`;
  } else if (raw.awakeCount != null && raw.awakeCount >= 5) {
    focus = `清醒次数 ${raw.awakeCount} 次（厂商口径），偏多`;
  } else if (
    night.onsetAnchoredMin != null &&
    night.onsetAnchoredMin >= 7.5 * 60
  ) {
    focus = `设备估计入睡 ${night.onsetClock ?? ""}，入睡偏晚`;
  } else if (night.intervalRatioPct != null && night.intervalRatioPct < 95) {
    focus = `睡眠区间内睡眠占比 ${night.intervalRatioPct}%，区间内清醒比例偏高`;
  }
  if (focus) parts.push(`最值得关注的是${focus}`);
  if (isLatest) {
    parts.push("今晚按既定安排推进：入睡时间继续提前，23:30 后手机不带上床");
  }
  const safetyNote =
    night.tstH < 5
      ? "整夜睡眠不足 5 小时，明显不足。今天请留意日间精神状态，困倦明显时避免驾驶与高风险操作，重要事务尽量安排在状态较好的时段。"
      : null;
  return { date: night.date, summary: `${parts.join("。")}。`, safetyNote };
}

function computeSleepAnalysis(
  rows: HealthRowForSleep[],
): z.infer<typeof sleepAnalysisSchema> {
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const derived: DerivedNight[] = [];
  const rawByDate = new Map<string, HealthRowForSleep>();
  for (const date of [...byDate.keys()].sort()) {
    const row = byDate.get(date);
    if (!row) continue;
    const night = deriveSleepNight(row);
    if (night) {
      derived.push(night);
      rawByDate.set(date, row);
    }
  }
  const latest = derived[derived.length - 1] ?? null;
  const latestDate = latest?.date ?? null;

  const sufficiency7d = sleepSufficiency(derived, latestDate, 7);
  const sufficiency28d = sleepSufficiency(derived, latestDate, 28);
  const regularity28d = sleepRegularity(derived, latestDate);

  const stageAvg28d = sleepStageAvg(derived, latestDate, REGULARITY_WINDOW_DAYS);

  let latestNight: z.infer<typeof latestNightSchema> | null = null;
  if (latest) {
    const raw = rawByDate.get(latest.date);
    latestNight = {
      date: latest.date,
      tstSec: raw?.sleepSec ?? 0,
      onsetClock: latest.onsetClock,
      wakeClock: latest.wakeClock,
      intervalRatioPct: latest.intervalRatioPct,
      deepSec: raw?.deepSec ?? null,
      lightSec: raw?.lightSec ?? null,
      remSec: raw?.remSec ?? null,
      awakeSec: raw?.awakeSec ?? null,
      deepPct: latest.deepPct,
      lightPct: latest.lightPct,
      remPct: latest.remPct,
      awakeCount: raw?.awakeCount ?? null,
      sleepScore: raw?.sleepScore ?? null,
      sleepNeedMin: raw?.sleepNeedMin ?? null,
      bbChargeOvernight: raw?.bbChargeOvernight ?? null,
    };
  }

  const conclusions: string[] = [];
  if (derived.length === 0) {
    conclusions.push("暂无有效睡眠记录，无法给出分析。");
  } else {
    if (sufficiency28d.meanTstH != null && sufficiency28d.pctNightsBelowTarget != null) {
      conclusions.push(
        `近 28 天共 ${sufficiency28d.validNights} 个有效夜，平均睡眠 ${fmtHours(sufficiency28d.meanTstH)} 小时，其中 ${sufficiency28d.nightsBelowTarget} 晚（${sufficiency28d.pctNightsBelowTarget}%）低于 7 小时参考目标，累计不足 ${fmtHours(sufficiency28d.cumulativeShortfallH)} 小时。`,
      );
    }
    if (sufficiency7d.validNights > 0 && sufficiency7d.validNights < 5) {
      conclusions.push(
        `近 7 天只有 ${sufficiency7d.validNights} 个有效夜，样本偏少，7 日数字仅作参考，不据此断言睡眠变好或变差。`,
      );
    } else if (sufficiency7d.meanTstH != null) {
      conclusions.push(
        `近 7 天平均睡眠 ${fmtHours(sufficiency7d.meanTstH)} 小时（${sufficiency7d.validNights} 个有效夜）。`,
      );
    }
    if (regularity28d.sufficient) {
      conclusions.push(
        `近 28 晚设备估计的入睡时间平均 ${regularity28d.onsetMeanClock ?? "—"}（标准差约 ${regularity28d.onsetSdMin ?? "—"} 分钟），醒来时间平均 ${regularity28d.wakeMeanClock ?? "—"}（标准差约 ${regularity28d.wakeSdMin ?? "—"} 分钟）。入睡时间为设备估计的实际入睡时刻，不等同于上床时间或关灯时间。`,
      );
    } else if (latestDate) {
      conclusions.push(
        `近 28 天带完整入睡与醒来时间戳的有效夜为 ${regularity28d.timedNights} 晚，未达到 ${REGULARITY_MIN_NIGHTS} 晚的规律性总结下限，暂不总结作息规律。`,
      );
    }
    if (regularity28d.weekendMinusWeekdayMidpointMin != null) {
      const diff = regularity28d.weekendMinusWeekdayMidpointMin;
      conclusions.push(
        `周末睡眠中点比工作日${diff >= 0 ? "晚" : "早"} ${Math.abs(diff)} 分钟（工作日 ${regularity28d.weekdayNights} 晚、周末 ${regularity28d.weekendNights} 晚），仅为描述性差异，不作因果解释。`,
      );
    }
    if (latestNight?.intervalRatioPct != null) {
      conclusions.push(
        `最近一夜睡眠区间内睡眠占比 ${latestNight.intervalRatioPct}%，即 Garmin 在入睡至醒来区间内识别到的清醒比例为 ${roundTo(100 - latestNight.intervalRatioPct, 1)}%。该占比不能证明睡眠不碎片化，也不能据此评价睡眠质量。`,
      );
    }
  }

  const dailySummaries: z.infer<typeof dailySummarySchema>[] = [];
  for (const night of derived) {
    const raw = rawByDate.get(night.date);
    if (raw) dailySummaries.push(buildDailySummary(night, raw, night.date === latestDate));
  }

  return {
    version: SLEEP_ANALYSIS_VERSION,
    generatedAt: new Date().toISOString(),
    latestDate,
    validNights: derived.length,
    sufficiency7d,
    sufficiency28d,
    regularity28d,
    stageAvg28d,
    latestNight,
    history: {
      w7: buildHistoryWindow(derived, byDate, latestDate, 7),
      w28: buildHistoryWindow(derived, byDate, latestDate, 28),
      w60: buildHistoryWindow(derived, byDate, latestDate, 60),
    },
    dailySummaries,
    conclusions,
    validityNotes: [
      "入睡与醒来时刻为 Garmin 设备估计；入睡时间不等于上床时间或关灯时间，也不反映主观睡眠感受。",
      "睡眠分期、清醒次数与睡眠评分为 Garmin 厂商口径的设备估计，不是医学测量。",
      "充足性按 7 小时健康参考目标统计；Garmin 厂商睡眠需求单独展示，两种口径不混用。",
      "累计不足量为逐夜低于 7 小时的差值之和，长睡不能抵消既往不足，也不能按 1 比 1 补回。",
      "本分析只描述睡眠，不输出训练恢复或就绪结论。",
    ],
  };
}

const garminSyncStateSchema = z.object({
  lastSyncAt: z.string().nullable(),
  cooldownRemainingSec: z.number(),
  cooldownRemainingMin: z.number(),
});

const refreshGarminResponse = z.object({
  ok: z.literal(true),
  started: z.boolean(),
  cooldown: z.boolean(),
  waitMin: z.number(),
});

const savedResponse = z.object({ ok: z.literal(true), id: z.number() });
const removedResponse = z.object({ ok: z.literal(true) });
const dedupSavedResponse = z.object({
  ok: z.literal(true),
  id: z.number(),
  skipped: z.boolean(),
});
const batchSavedResponse = z.object({
  ok: z.literal(true),
  saved: z.number(),
  skipped: z.number(),
  ids: z.array(z.number()),
});

/**
 * Shared Garmin sync implementation for refreshGarmin (manual button,
 * cooldown-enforced) and refreshGarminScheduled (daily cron, bypasses
 * the cooldown). Both record the trigger time on a successful start, so
 * the manual cooldown always counts from the most recent actual sync.
 */
async function runGarminSync(
  ctx: Ctx,
  opts: { bypassCooldown: boolean },
): Promise<z.infer<typeof refreshGarminResponse>> {
  const now = new Date();
  if (!opts.bypassCooldown) {
    const last = await getLastGarminSyncAt(ctx);
    const info = garminCooldownInfo(last, now);
    if (info.cooldownRemainingSec > 0) {
      // Cooldown active: refuse without spawning the sync task, so the
      // Garmin connector is never called.
      return {
        ok: true,
        started: false,
        cooldown: true,
        waitMin: info.cooldownRemainingMin,
      };
    }
  }
  const result = await ctx.agent.spawnTask(
    [
      "Task: sync the user's Garmin Connect CN daily wellness data for the last 7 days (today and the 6 days before it, Asia/Shanghai) into the 健身 (jian-shen) space.",
      "",
      "How to read (read-only; never call write methods):",
      "- Helper: connectors/garmin-cn/.venv/bin/python connectors/garmin-cn/bin/garmin_cn.py (adjust the path to where you placed the garmin-cn connector)",
      "- `summary --date YYYY-MM-DD` returns JSON with user_summary: totalSteps, totalDistanceMeters, totalKilocalories, activeKilocalories, restingHeartRate, maxHeartRate, averageStressLevel, bodyBatteryHighestValue, bodyBatteryLowestValue, bodyBatteryChargedValue, bodyBatteryDrainedValue.",
      "- `sleep --date YYYY-MM-DD` returns JSON with sleep.dailySleepDTO (sleepTimeSeconds, deepSleepSeconds, lightSleepSeconds, remSleepSeconds, awakeSleepSeconds, sleepScores.overall.value, sleepStartTimestampGMT, sleepEndTimestampGMT, awakeCount, sleepNeed, bodyBatteryChange) and hrv.hrvSummary (lastNightAvg, weeklyAvg). Sleep for date D is the night ending on D.",
      "- Each call may take 5-20 seconds and prints retry noise on stderr; parse stdout JSON only. If a call errors (e.g. token expired), stop and report the error instead of guessing values.",
      "",
      "Then call the jian-shen space action importDailyHealth once with all rows: map user_summary fields to garminSteps/distanceM/totalKcal/activeKcal/restingHr/maxHr/avgStress/bbHigh/bbLow/bbCharged/bbDrained for that date, and sleep fields to sleepSec/deepSec/lightSec/remSec/awakeSec/sleepScore/hrvMs/hrvWeeklyMs for the wake date. Sleep detail mapping for the same wake date: sleepStartIso/sleepEndIso are the sleepStartTimestampGMT/sleepEndTimestampGMT epoch-millisecond values converted to Asia/Shanghai and formatted as ISO 8601 with the +08:00 offset (e.g. 2026-01-05T01:23:00+08:00); NEVER use sleepStartTimestampLocal/sleepEndTimestampLocal — those epoch fields double-count +8 hours and produce wrong clock times. awakeCount maps from dailySleepDTO.awakeCount, sleepNeedMin from dailySleepDTO.sleepNeed.actual (minutes), bbChargeOvernight from the sleep payload's bodyBatteryChange field (a sibling of dailySleepDTO in the sleep response). Omit (leave null) any field the API did not return; never invent a number.",
    ].join("\n"),
  );
  if (result.ok) {
    await setLastGarminSyncAt(ctx, now);
    ctx.invalidateQueries();
  }
  return { ok: true, started: result.ok, cooldown: false, waitMin: 0 };
}

export const Actions = {
  getState: defineAction({
    description:
      "Returns all workout check-ins, all weight/waist measurements, all Garmin daily health rows, all exercise sets, all subjective feedback, all advice log rows (oldest first; raw fields kept for audit, plus a server-derived display object per row — whitelisted Chinese-labelled metrics, parsed user copy sections, type/horizon labels — which is the only part the client renders), the plan parameters (plan start, target/baseline weight, per-week step goals, deload week), the Garmin sync state (last successful sync trigger time and the remaining manual-sync cooldown), and a deterministic sleep analysis (same definitions as sleep_analyze.py v0.3.0: 7d/28d sufficiency against a 7h reference, 28d regularity from onset/wake timestamps, latest night detail, plus precomputed 7/28/60-day history windows with per-day series and deterministic per-night short summaries; descriptive only, no readiness output) for the fitness dashboard.",
    request: z.object({}),
    response: z.object({
      checkins: z.array(checkinRow),
      measurements: z.array(measurementRow),
      health: z.array(healthRow),
      exerciseSets: z.array(exerciseSetRow),
      feedback: z.array(feedbackRow),
      adviceLog: z.array(adviceRow),
      planParams: planParamsSchema,
      garminSync: garminSyncStateSchema,
      sleepAnalysis: sleepAnalysisSchema,
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const checkinRows = await db
        .select()
        .from(schema.checkins)
        .orderBy(asc(schema.checkins.date));
      const measurementRows = await db
        .select()
        .from(schema.measurements)
        .orderBy(asc(schema.measurements.date));
      const healthRows = await db
        .select()
        .from(schema.dailyHealth)
        .orderBy(asc(schema.dailyHealth.date));
      const exerciseSetRows = await db
        .select()
        .from(schema.exerciseSets)
        .orderBy(asc(schema.exerciseSets.date), asc(schema.exerciseSets.id));
      const feedbackRows = await db
        .select()
        .from(schema.subjectiveFeedback)
        .orderBy(
          asc(schema.subjectiveFeedback.date),
          asc(schema.subjectiveFeedback.id),
        );
      const adviceRows = await db
        .select()
        .from(schema.adviceLog)
        .orderBy(asc(schema.adviceLog.loggedAt), asc(schema.adviceLog.id));
      const lastGarminSyncAt = await getLastGarminSyncAt(ctx);
      return {
        checkins: checkinRows.map((row) => ({
          id: row.id,
          date: row.date,
          kind: row.kind,
          durationMin: row.durationMin,
          steps: row.steps,
          note: row.note,
        })),
        measurements: measurementRows.map((row) => ({
          id: row.id,
          date: row.date,
          weightKg: row.weightKg,
          waistCm: row.waistCm,
        })),
        health: healthRows.map((row) => ({
          id: row.id,
          date: row.date,
          garminSteps: row.garminSteps,
          distanceM: row.distanceM,
          totalKcal: row.totalKcal,
          activeKcal: row.activeKcal,
          restingHr: row.restingHr,
          maxHr: row.maxHr,
          avgStress: row.avgStress,
          bbHigh: row.bbHigh,
          bbLow: row.bbLow,
          bbCharged: row.bbCharged,
          bbDrained: row.bbDrained,
          sleepSec: row.sleepSec,
          deepSec: row.deepSec,
          lightSec: row.lightSec,
          remSec: row.remSec,
          awakeSec: row.awakeSec,
          sleepScore: row.sleepScore,
          hrvMs: row.hrvMs,
          hrvWeeklyMs: row.hrvWeeklyMs,
          sleepStartIso: row.sleepStartIso,
          sleepEndIso: row.sleepEndIso,
          awakeCount: row.awakeCount,
          sleepNeedMin: row.sleepNeedMin,
          bbChargeOvernight: row.bbChargeOvernight,
        })),
        exerciseSets: exerciseSetRows.map((row) => ({
          id: row.id,
          sessionId: row.sessionId,
          recordId: row.recordId,
          date: row.date,
          source: row.source,
          exercise: row.exercise,
          setIndex: row.setIndex,
          reps: row.reps,
          weightKg: row.weightKg,
          rir: row.rir,
          isWarmup: row.isWarmup,
          isMaintenance: row.isMaintenance,
          supersedes: row.supersedes,
          durationMin: row.durationMin,
          muscleGroup: row.muscleGroup,
          garminActivityId: row.garminActivityId,
          note: row.note,
          createdAt: row.createdAt.getTime(),
        })),
        feedback: feedbackRows.map((row) => ({
          id: row.id,
          recordId: row.recordId,
          date: row.date,
          fatigue: row.fatigue,
          soreness: row.soreness,
          pain: row.pain,
          painLocation: row.painLocation,
          sorenessByArea: row.sorenessByArea,
          redFlag: row.redFlag,
          note: row.note,
          source: row.source,
          supersedes: row.supersedes,
          createdAt: row.createdAt.getTime(),
        })),
        adviceLog: adviceRows.map((row) => ({
          id: row.id,
          adviceId: row.adviceId,
          loggedAt: row.loggedAt.toISOString(),
          skillVersion: row.skillVersion,
          planVersion: row.planVersion,
          inputsSummary: row.inputsSummary,
          flags: row.flags,
          recommendation: row.recommendation,
          adviceType: row.adviceType,
          horizon: row.horizon,
          periodText: row.periodText,
          reviewText: row.reviewText,
          internalNote: row.internalNote,
          userAction: row.userAction,
          feedback: row.feedback,
          display: buildAdviceDisplay(row),
        })),
        planParams: PLAN_PARAMS,
        garminSync: garminCooldownInfo(lastGarminSyncAt, new Date()),
        sleepAnalysis: computeSleepAnalysis(healthRows),
      };
    },
  }),

  importDailyHealth: defineAction({
    description:
      "Upserts Garmin daily health rows (sleep, heart rate, Body Battery, HRV, stress) by date. Fields left null on re-import keep their stored values. Sleep detail fields (sleepStartIso / sleepEndIso as Asia/Shanghai ISO instants converted from Garmin's GMT timestamps, awakeCount, sleepNeedMin, bbChargeOvernight) follow the same keep-on-null rule. Used by the Garmin refresh task and for the initial import.",
    request: z.object({ rows: z.array(healthInput).min(1).max(60) }),
    response: z.object({ ok: z.literal(true), saved: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; saved: number }> {
      const db = ctx.db<typeof schema>();
      let saved = 0;
      for (const raw of args.rows) {
        const row = {
          ...raw,
          avgStress:
            raw.avgStress != null && raw.avgStress > 0 ? raw.avgStress : null,
        };
        const existing = await db
          .select()
          .from(schema.dailyHealth)
          .where(eq(schema.dailyHealth.date, row.date));
        const found = existing[0];
        if (found) {
          await db
            .update(schema.dailyHealth)
            .set({
              garminSteps: row.garminSteps ?? found.garminSteps,
              distanceM: row.distanceM ?? found.distanceM,
              totalKcal: row.totalKcal ?? found.totalKcal,
              activeKcal: row.activeKcal ?? found.activeKcal,
              restingHr: row.restingHr ?? found.restingHr,
              maxHr: row.maxHr ?? found.maxHr,
              avgStress: row.avgStress ?? found.avgStress,
              bbHigh: row.bbHigh ?? found.bbHigh,
              bbLow: row.bbLow ?? found.bbLow,
              bbCharged: row.bbCharged ?? found.bbCharged,
              bbDrained: row.bbDrained ?? found.bbDrained,
              sleepSec: row.sleepSec ?? found.sleepSec,
              deepSec: row.deepSec ?? found.deepSec,
              lightSec: row.lightSec ?? found.lightSec,
              remSec: row.remSec ?? found.remSec,
              awakeSec: row.awakeSec ?? found.awakeSec,
              sleepScore: row.sleepScore ?? found.sleepScore,
              hrvMs: row.hrvMs ?? found.hrvMs,
              hrvWeeklyMs: row.hrvWeeklyMs ?? found.hrvWeeklyMs,
              sleepStartIso: row.sleepStartIso ?? found.sleepStartIso,
              sleepEndIso: row.sleepEndIso ?? found.sleepEndIso,
              awakeCount: row.awakeCount ?? found.awakeCount,
              sleepNeedMin: row.sleepNeedMin ?? found.sleepNeedMin,
              bbChargeOvernight:
                row.bbChargeOvernight ?? found.bbChargeOvernight,
            })
            .where(eq(schema.dailyHealth.id, found.id));
        } else {
          await db.insert(schema.dailyHealth).values({
            date: row.date,
            garminSteps: row.garminSteps ?? null,
            distanceM: row.distanceM ?? null,
            totalKcal: row.totalKcal ?? null,
            activeKcal: row.activeKcal ?? null,
            restingHr: row.restingHr ?? null,
            maxHr: row.maxHr ?? null,
            avgStress: row.avgStress ?? null,
            bbHigh: row.bbHigh ?? null,
            bbLow: row.bbLow ?? null,
            bbCharged: row.bbCharged ?? null,
            bbDrained: row.bbDrained ?? null,
            sleepSec: row.sleepSec ?? null,
            deepSec: row.deepSec ?? null,
            lightSec: row.lightSec ?? null,
            remSec: row.remSec ?? null,
            awakeSec: row.awakeSec ?? null,
            sleepScore: row.sleepScore ?? null,
            hrvMs: row.hrvMs ?? null,
            hrvWeeklyMs: row.hrvWeeklyMs ?? null,
            sleepStartIso: row.sleepStartIso ?? null,
            sleepEndIso: row.sleepEndIso ?? null,
            awakeCount: row.awakeCount ?? null,
            sleepNeedMin: row.sleepNeedMin ?? null,
            bbChargeOvernight: row.bbChargeOvernight ?? null,
          });
        }
        saved += 1;
      }
      ctx.invalidateQueries();
      return { ok: true, saved };
    },
  }),

  refreshGarmin: defineAction({
    description:
      "Manual Garmin sync for the「同步佳明」button: starts a background task that re-reads the last 7 days from the user's Garmin Connect CN account (via the custom.garmin-cn connector helper) and saves them through importDailyHealth. Rate-limited to one successful trigger every 15 minutes (persisted server-side, shared with the scheduled sync): inside the cooldown it returns cooldown=true with waitMin and does not call Garmin at all. This action always runs the cooldown check; the scheduled sync uses the separate refreshGarminScheduled action.",
    request: z.object({}),
    response: refreshGarminResponse,
    async handler(ctx): Promise<z.infer<typeof refreshGarminResponse>> {
      return await runGarminSync(ctx, { bypassCooldown: false });
    },
  }),

  refreshGarminScheduled: defineAction({
    description:
      "Scheduled Garmin sync used by the daily 07:42 artifact schedule: same last-7-days re-read and importDailyHealth save as refreshGarmin, but never blocked by the 15-minute manual-sync cooldown. A successful start still records the sync time, so the manual button's cooldown counts from this sync.",
    request: z.object({}),
    response: refreshGarminResponse,
    async handler(ctx): Promise<z.infer<typeof refreshGarminResponse>> {
      return await runGarminSync(ctx, { bypassCooldown: true });
    },
  }),

  saveCheckin: defineAction({
    description:
      "Creates or replaces the workout check-in for one date: kind （上肢/下肢/有氧/休息）, optional duration minutes and note (selected activities). Steps are no longer entered here — they sync automatically from Garmin — and a stored steps value is preserved when the field is omitted.",
    request: z.object({
      date: dateString,
      kind: z.enum(["上肢", "下肢", "有氧", "休息"]),
      durationMin: z.number().int().min(0).max(1440).nullable().optional(),
      steps: z.number().int().min(0).max(200000).nullable().optional(),
      note: z.string().trim().max(200).nullable().optional(),
    }),
    response: savedResponse,
    async handler(ctx, args): Promise<z.infer<typeof savedResponse>> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.checkins)
        .where(eq(schema.checkins.date, args.date));
      const found = existing[0];
      const values = {
        date: args.date,
        kind: args.kind,
        durationMin: args.durationMin ?? null,
        steps: args.steps ?? found?.steps ?? null,
        note: args.note ? args.note : null,
      };
      let id: number;
      if (found) {
        await db
          .update(schema.checkins)
          .set(values)
          .where(eq(schema.checkins.id, found.id));
        id = found.id;
      } else {
        const inserted = await db
          .insert(schema.checkins)
          .values(values)
          .returning({ id: schema.checkins.id });
        const row = inserted[0];
        if (!row) throw new Error("saveCheckin: insert returned no rows");
        id = row.id;
      }
      ctx.invalidateQueries();
      return { ok: true, id };
    },
  }),

  deleteCheckin: defineAction({
    description: "Deletes one workout check-in by id.",
    request: z.object({ id: z.number().int().positive() }),
    response: removedResponse,
    async handler(ctx, args): Promise<z.infer<typeof removedResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.checkins)
        .where(eq(schema.checkins.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveMeasurement: defineAction({
    description:
      "Creates or replaces the weight/waist measurement for one date; at least one of weightKg or waistCm is required.",
    request: z.object({
      date: dateString,
      weightKg: z.number().min(20).max(400).nullable().optional(),
      waistCm: z.number().min(30).max(300).nullable().optional(),
    }),
    response: savedResponse,
    async handler(ctx, args): Promise<z.infer<typeof savedResponse>> {
      if (args.weightKg == null && args.waistCm == null) {
        throw new Error("体重和腰围至少填一项");
      }
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.measurements)
        .where(eq(schema.measurements.date, args.date));
      const found = existing[0];
      let id: number;
      if (found) {
        // Merge: a field left empty on re-save keeps its stored value.
        await db
          .update(schema.measurements)
          .set({
            weightKg: args.weightKg ?? found.weightKg,
            waistCm: args.waistCm ?? found.waistCm,
          })
          .where(eq(schema.measurements.id, found.id));
        id = found.id;
      } else {
        const inserted = await db
          .insert(schema.measurements)
          .values({
            date: args.date,
            weightKg: args.weightKg ?? null,
            waistCm: args.waistCm ?? null,
          })
          .returning({ id: schema.measurements.id });
        const row = inserted[0];
        if (!row) throw new Error("saveMeasurement: insert returned no rows");
        id = row.id;
      }
      ctx.invalidateQueries();
      return { ok: true, id };
    },
  }),

  deleteMeasurement: defineAction({
    description: "Deletes one weight/waist measurement by id.",
    request: z.object({ id: z.number().int().positive() }),
    response: removedResponse,
    async handler(ctx, args): Promise<z.infer<typeof removedResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.measurements)
        .where(eq(schema.measurements.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveExerciseSets: defineAction({
    description:
      "Batch-inserts exercise records (up to 100 per call), deduplicated by recordId: rows whose recordId already exists are skipped and counted. Set-level fields (setIndex / reps / weightKg) may be null for a session-level record that only carries the training type, muscle group and duration; optional durationMin, muscleGroup, garminActivityId and note are stored as given. A correction is a new row whose supersedes points at the replaced recordId; the old row is kept so the correction chain stays queryable.",
    request: z.object({
      rows: z.array(exerciseSetInput).min(1).max(100),
    }),
    response: batchSavedResponse,
    async handler(ctx, args): Promise<z.infer<typeof batchSavedResponse>> {
      const db = ctx.db<typeof schema>();
      let saved = 0;
      let skipped = 0;
      const ids: number[] = [];
      const seenInBatch = new Set<string>();
      for (const row of args.rows) {
        if (seenInBatch.has(row.recordId)) {
          skipped += 1;
          continue;
        }
        seenInBatch.add(row.recordId);
        const existing = await db
          .select({ id: schema.exerciseSets.id })
          .from(schema.exerciseSets)
          .where(eq(schema.exerciseSets.recordId, row.recordId));
        if (existing[0]) {
          skipped += 1;
          continue;
        }
        const inserted = await db
          .insert(schema.exerciseSets)
          .values({
            sessionId: row.sessionId,
            recordId: row.recordId,
            date: row.date,
            source: row.source,
            exercise: row.exercise,
            setIndex: row.setIndex ?? null,
            reps: row.reps ?? null,
            weightKg: row.weightKg ?? null,
            rir: row.rir ?? null,
            isWarmup: row.isWarmup ?? false,
            isMaintenance: row.isMaintenance ?? false,
            supersedes: row.supersedes ?? null,
            durationMin: row.durationMin ?? null,
            muscleGroup: row.muscleGroup ? row.muscleGroup : null,
            garminActivityId: row.garminActivityId
              ? row.garminActivityId
              : null,
            note: row.note ? row.note : null,
          })
          .returning({ id: schema.exerciseSets.id });
        const insertedRow = inserted[0];
        if (!insertedRow) throw new Error("saveExerciseSets: insert returned no rows");
        ids.push(insertedRow.id);
        saved += 1;
      }
      ctx.invalidateQueries();
      return { ok: true, saved, skipped, ids };
    },
  }),

  saveFeedback: defineAction({
    description:
      "Inserts one subjective feedback row (fatigue / soreness / pain on a 0-10 scale, pain location, per-area soreness as JSON text, red flag, note), deduplicated by recordId. A correction is a new row whose supersedes points at the replaced recordId; multiple rows per date are allowed.",
    request: feedbackInput,
    response: dedupSavedResponse,
    async handler(ctx, args): Promise<z.infer<typeof dedupSavedResponse>> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ id: schema.subjectiveFeedback.id })
        .from(schema.subjectiveFeedback)
        .where(eq(schema.subjectiveFeedback.recordId, args.recordId));
      const found = existing[0];
      if (found) return { ok: true, id: found.id, skipped: true };
      const sorenessByArea =
        args.sorenessByArea == null
          ? null
          : typeof args.sorenessByArea === "string"
            ? toJsonText(args.sorenessByArea)
            : JSON.stringify(args.sorenessByArea);
      const inserted = await db
        .insert(schema.subjectiveFeedback)
        .values({
          recordId: args.recordId,
          date: args.date,
          fatigue: args.fatigue ?? null,
          soreness: args.soreness ?? null,
          pain: args.pain ?? null,
          painLocation: args.painLocation ? args.painLocation : null,
          sorenessByArea,
          redFlag: args.redFlag ?? false,
          note: args.note ? args.note : null,
          source: args.source,
          supersedes: args.supersedes ?? null,
        })
        .returning({ id: schema.subjectiveFeedback.id });
      const row = inserted[0];
      if (!row) throw new Error("saveFeedback: insert returned no rows");
      ctx.invalidateQueries();
      return { ok: true, id: row.id, skipped: false };
    },
  }),

  saveAdvice: defineAction({
    description:
      "Inserts one advice log row (skill / plan version, inputs summary and flags as JSON text, recommendation), deduplicated by adviceId. The recommendation is user-facing copy written in the labelled-section protocol (标题：/ 结论：/ 行动：/ 观察目标：, action items separated by ；) and must never contain agent instructions, function names or raw field names; agent-side execution notes go in internalNote, which is stored for audit and never rendered. Optional display fields: adviceType (training / sleep / recovery / periodic), horizon (once / ongoing), periodText (execution period wording) and reviewText (review target wording). The outcome is filled in later through updateAdviceOutcome.",
    request: adviceInput,
    response: dedupSavedResponse,
    async handler(ctx, args): Promise<z.infer<typeof dedupSavedResponse>> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ id: schema.adviceLog.id })
        .from(schema.adviceLog)
        .where(eq(schema.adviceLog.adviceId, args.adviceId));
      const found = existing[0];
      if (found) return { ok: true, id: found.id, skipped: true };
      let loggedAt: Date;
      if (args.loggedAt == null) {
        loggedAt = new Date();
      } else if (typeof args.loggedAt === "number") {
        loggedAt = new Date(args.loggedAt);
      } else {
        const parsed = new Date(args.loggedAt);
        loggedAt = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
      }
      const inserted = await db
        .insert(schema.adviceLog)
        .values({
          adviceId: args.adviceId,
          loggedAt,
          skillVersion: args.skillVersion,
          planVersion: args.planVersion,
          inputsSummary: toJsonText(args.inputsSummary),
          flags: toJsonText(args.flags),
          recommendation: args.recommendation,
          adviceType: args.adviceType ?? null,
          horizon: args.horizon ?? null,
          periodText: args.periodText ? args.periodText : null,
          reviewText: args.reviewText ? args.reviewText : null,
          internalNote: args.internalNote ? args.internalNote : null,
          userAction: args.userAction ? args.userAction : null,
          feedback: args.feedback ? args.feedback : null,
        })
        .returning({ id: schema.adviceLog.id });
      const row = inserted[0];
      if (!row) throw new Error("saveAdvice: insert returned no rows");
      ctx.invalidateQueries();
      return { ok: true, id: row.id, skipped: false };
    },
  }),

  updateAdviceOutcome: defineAction({
    description:
      "Fills in the outcome of an existing advice log row by adviceId: userAction and feedback. Fields left out keep their stored values.",
    request: z.object({
      adviceId: z.string().trim().min(1).max(200),
      userAction: z.string().trim().max(2000).nullable().optional(),
      feedback: z.string().trim().max(2000).nullable().optional(),
    }),
    response: savedResponse,
    async handler(ctx, args): Promise<z.infer<typeof savedResponse>> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.adviceLog)
        .where(eq(schema.adviceLog.adviceId, args.adviceId));
      const found = existing[0];
      if (!found) throw new Error("未找到对应的建议记录");
      await db
        .update(schema.adviceLog)
        .set({
          userAction:
            args.userAction === undefined
              ? found.userAction
              : args.userAction
                ? args.userAction
                : null,
          feedback:
            args.feedback === undefined
              ? found.feedback
              : args.feedback
                ? args.feedback
                : null,
        })
        .where(eq(schema.adviceLog.id, found.id));
      ctx.invalidateQueries();
      return { ok: true, id: found.id };
    },
  }),

  updateAdviceContent: defineAction({
    description:
      "Revises the user-facing content and display classification of an existing advice log row by adviceId: recommendation (labelled-section user copy), adviceType, horizon, periodText, reviewText and internalNote (agent instructions / audit notes, never rendered). Fields left out keep their stored values. Used to migrate legacy rows whose recommendation mixed internal instructions into user copy, moving those instructions into internalNote.",
    request: z.object({
      adviceId: z.string().trim().min(1).max(200),
      recommendation: z.string().trim().min(1).max(5000).optional(),
      adviceType: adviceTypeEnum.nullable().optional(),
      horizon: adviceHorizonEnum.nullable().optional(),
      periodText: z.string().trim().max(500).nullable().optional(),
      reviewText: z.string().trim().max(1000).nullable().optional(),
      internalNote: z.string().trim().max(5000).nullable().optional(),
    }),
    response: savedResponse,
    async handler(ctx, args): Promise<z.infer<typeof savedResponse>> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.adviceLog)
        .where(eq(schema.adviceLog.adviceId, args.adviceId));
      const found = existing[0];
      if (!found) throw new Error("未找到对应的建议记录");
      await db
        .update(schema.adviceLog)
        .set({
          recommendation: args.recommendation ?? found.recommendation,
          adviceType:
            args.adviceType === undefined ? found.adviceType : args.adviceType,
          horizon: args.horizon === undefined ? found.horizon : args.horizon,
          periodText:
            args.periodText === undefined
              ? found.periodText
              : args.periodText
                ? args.periodText
                : null,
          reviewText:
            args.reviewText === undefined
              ? found.reviewText
              : args.reviewText
                ? args.reviewText
                : null,
          internalNote:
            args.internalNote === undefined
              ? found.internalNote
              : args.internalNote
                ? args.internalNote
                : null,
        })
        .where(eq(schema.adviceLog.id, found.id));
      ctx.invalidateQueries();
      return { ok: true, id: found.id };
    },
  }),
} satisfies ActionsModule;
