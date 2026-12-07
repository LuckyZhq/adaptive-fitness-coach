// Drizzle schema for the fitness space.
//
// Tables keyed by calendar date (YYYY-MM-DD, Asia/Shanghai) unless noted:
//   checkins            — one row per day: workout kind, duration, steps, note.
//   measurements        — one row per day: morning weight and/or waist.
//   daily_health        — one row per day: Garmin daily wellness (sleep, heart
//                         rate, Body Battery, HRV, stress), imported from the
//                         user's Garmin Connect CN account. Sleep detail
//                         columns (sleep_start_iso / sleep_end_iso as
//                         Asia/Shanghai ISO strings derived from Garmin's
//                         GMT timestamps, awake_count, sleep_need_min,
//                         bb_charge_overnight) feed the deterministic sleep
//                         analysis in getState; all are nullable.
//   exercise_sets       — one row per set or per session-level record,
//                         keyed by unique record_id; set-level fields
//                         (set_index / reps / weight_kg) are nullable so a
//                         session-only record (type, muscle group,
//                         duration) can be stored with them null; a
//                         correction is a new row whose supersedes points
//                         at the record_id it replaces (old row is kept).
//   subjective_feedback — subjective state rows keyed by unique record_id;
//                         multiple rows per date are allowed.
//   advice_log          — one row per advice, keyed by unique advice_id;
//                         outcome (user_action / feedback) is filled in
//                         later via updateAdviceOutcome. Display-layer
//                         columns (advice_type / horizon / period_text /
//                         review_text) classify the advice for the user
//                         interface; internal_note holds agent execution
//                         instructions and audit notes and is never
//                         rendered in the normal UI.
//   app_meta            — tiny key/value store for artifact-level state
//                         (currently: the last successful Garmin sync
//                         trigger time, used for the 15-minute manual
//                         sync cooldown).

import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const checkins = sqliteTable("checkins", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  date: text("date").notNull().unique(),
  kind: text("kind", { enum: ["上肢", "下肢", "有氧", "休息"] }).notNull(),
  durationMin: integer("duration_min"),
  steps: integer("steps"),
  note: text("note"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const dailyHealth = sqliteTable("daily_health", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  date: text("date").notNull().unique(),
  // Daytime wellness (Garmin user summary for that calendar date).
  garminSteps: integer("garmin_steps"),
  distanceM: integer("distance_m"),
  totalKcal: real("total_kcal"),
  activeKcal: real("active_kcal"),
  restingHr: integer("resting_hr"),
  maxHr: integer("max_hr"),
  avgStress: integer("avg_stress"),
  bbHigh: integer("bb_high"),
  bbLow: integer("bb_low"),
  bbCharged: integer("bb_charged"),
  bbDrained: integer("bb_drained"),
  // Sleep of the night ending on this date, plus overnight HRV.
  sleepSec: integer("sleep_sec"),
  deepSec: integer("deep_sec"),
  lightSec: integer("light_sec"),
  remSec: integer("rem_sec"),
  awakeSec: integer("awake_sec"),
  sleepScore: integer("sleep_score"),
  hrvMs: integer("hrv_ms"),
  hrvWeeklyMs: integer("hrv_weekly_ms"),
  // Sleep detail (Sleep Dynamics phase 2): onset / wake instants as ISO
  // strings converted from Garmin's GMT epoch timestamps into
  // Asia/Shanghai (the *Local epoch fields double-count +8h and are never
  // used), the vendor awake count, the vendor sleep need in minutes, and
  // the overnight Body Battery change. All vendor-defined values.
  sleepStartIso: text("sleep_start_iso"),
  sleepEndIso: text("sleep_end_iso"),
  awakeCount: integer("awake_count"),
  sleepNeedMin: integer("sleep_need_min"),
  bbChargeOvernight: integer("bb_charge_overnight"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const exerciseSets = sqliteTable("exercise_sets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sessionId: text("session_id").notNull(),
  recordId: text("record_id").notNull().unique(),
  date: text("date").notNull(),
  source: text("source").notNull(),
  exercise: text("exercise").notNull(),
  setIndex: integer("set_index"),
  reps: integer("reps"),
  weightKg: real("weight_kg"),
  rir: real("rir"),
  isWarmup: integer("is_warmup", { mode: "boolean" }).notNull().default(false),
  isMaintenance: integer("is_maintenance", { mode: "boolean" })
    .notNull()
    .default(false),
  supersedes: text("supersedes"),
  durationMin: integer("duration_min"),
  muscleGroup: text("muscle_group"),
  garminActivityId: text("garmin_activity_id"),
  note: text("note"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const subjectiveFeedback = sqliteTable("subjective_feedback", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  recordId: text("record_id").notNull().unique(),
  date: text("date").notNull(),
  fatigue: real("fatigue"),
  soreness: real("soreness"),
  pain: real("pain"),
  painLocation: text("pain_location"),
  sorenessByArea: text("soreness_by_area"),
  redFlag: integer("red_flag", { mode: "boolean" }).notNull().default(false),
  note: text("note"),
  source: text("source").notNull(),
  supersedes: text("supersedes"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const adviceLog = sqliteTable("advice_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  adviceId: text("advice_id").notNull().unique(),
  loggedAt: integer("logged_at", { mode: "timestamp_ms" }).notNull(),
  skillVersion: text("skill_version").notNull(),
  planVersion: text("plan_version").notNull(),
  inputsSummary: text("inputs_summary").notNull(),
  flags: text("flags").notNull(),
  recommendation: text("recommendation").notNull(),
  adviceType: text("advice_type", {
    enum: ["training", "sleep", "recovery", "periodic"],
  }),
  horizon: text("horizon", { enum: ["once", "ongoing"] }),
  periodText: text("period_text"),
  reviewText: text("review_text"),
  internalNote: text("internal_note"),
  userAction: text("user_action"),
  feedback: text("feedback"),
});

export const appMeta = sqliteTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const measurements = sqliteTable("measurements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  date: text("date").notNull().unique(),
  weightKg: real("weight_kg"),
  waistCm: real("waist_cm"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
