import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
CartesianGrid,
Line,
LineChart,
ReferenceLine,
ResponsiveContainer,
Tooltip,
XAxis,
YAxis,
} from "recharts";
import { Check, Trash2 } from "lucide-react";
import { api, type ApiResponse } from "./api";
import type { Actions } from "../../server/src/actions";
import {
addDays,
diffDays,
fmtNum,
formatDateLabel,
mondayOfWeek,
planWeekOf,
stepGoalOf,
toDateStr,
todayStr,
weekdayOf,
} from "./lib";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type PlanParams = State["planParams"];
type Checkin = State["checkins"][number];
type Measurement = State["measurements"][number];
type Health = State["health"][number];
type ExerciseSet = State["exerciseSets"][number];
type FeedbackRow = State["feedback"][number];
type AdviceRow = State["adviceLog"][number];
type TrainKind = "上肢" | "下肢" | "有氧";

const TRAIN_KINDS: TrainKind[] = ["上肢", "下肢", "有氧"];
const KIND_LABEL: Record<string, string> = {
  上肢: "上肢",
  下肢: "下肢",
  有氧: "有氧 · 活动度",
  休息: "休息",
};

/* Tappable activity presets for the check-in note: pick what was done
   instead of typing. The selection is stored in the existing note field,
   joined with "、", plus an optional free-text extra. */
const KIND_ACTIVITIES: Record<TrainKind, string[]> = {
  上肢: ["卧推", "坐姿划船", "高位下拉", "肩推", "引体向上", "二头弯举", "三头下压"],
  下肢: ["深蹲", "硬拉", "腿举", "臀桥", "提踵", "箭步蹲"],
  有氧: ["坡度走", "跑步", "椭圆机", "动感单车", "游泳", "晚间散步"],
};
const COMMON_ACTIVITIES = ["死虫式", "鸟狗式", "平板支撑", "拉伸放松", "泡沫轴"];
const ALL_ACTIVITIES = [
  ...KIND_ACTIVITIES.上肢,
  ...KIND_ACTIVITIES.下肢,
  ...KIND_ACTIVITIES.有氧,
  ...COMMON_ACTIVITIES,
];

/** Splits a stored note back into preset activities + leftover free text,
    so older free-typed notes still open sensibly in the chip picker. */
function parseNote(note: string | null): { selected: string[]; extra: string } {
  if (!note) return { selected: [], extra: "" };
  const selected: string[] = [];
  const rest: string[] = [];
  for (const token of note.split(/[、,，·]/).map((t) => t.trim()).filter(Boolean)) {
    if (ALL_ACTIVITIES.includes(token)) {
      if (!selected.includes(token)) selected.push(token);
    } else {
      rest.push(token);
    }
  }
  return { selected, extra: rest.join("、") };
}

function composeNote(selected: string[], extra: string): string | null {
  const parts = [...selected, extra.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join("、") : null;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : "保存失败，再试一次";
}

/* ---------------- unified day model ----------------
   One source of truth for "what happened on a date":
   - A training day is a date with at least one exercise_sets session
     (distinct session_id) OR a check-in marked as training — the union,
     counted once per date. Session counts only ever count session_ids.
   - A rest day is a check-in marked 休息 with no session that date.
   - Anything else is unrecorded.
   - Steps always prefer the Garmin daily count; a steps value stored on
     an older check-in is only a fallback. Today's steps are partial
     (still accumulating) and never enter complete-day averages or
     goal-hit statistics. */

type DayStatus = "training" | "rest" | "unrecorded";

interface DayIndex {
  checkinByDate: Map<string, Checkin>;
  healthByDate: Map<string, Health>;
  sessionsByDate: Map<string, Set<string>>;
  stepsOfDate: (d: string) => number | null;
  statusOf: (d: string) => DayStatus;
  sessionCountOf: (d: string) => number;
}

function buildDayIndex(state: State): DayIndex {
  const checkinByDate = new Map(state.checkins.map((c) => [c.date, c]));
  const healthByDate = new Map(state.health.map((h) => [h.date, h]));
  const sessionsByDate = new Map<string, Set<string>>();
  for (const s of state.exerciseSets) {
    const set = sessionsByDate.get(s.date) ?? new Set<string>();
    set.add(s.sessionId);
    sessionsByDate.set(s.date, set);
  }
  const stepsOfDate = (d: string): number | null =>
    healthByDate.get(d)?.garminSteps ?? checkinByDate.get(d)?.steps ?? null;
  const statusOf = (d: string): DayStatus => {
    const hasSession = (sessionsByDate.get(d)?.size ?? 0) > 0;
    const checkin = checkinByDate.get(d);
    if (hasSession || (checkin != null && checkin.kind !== "休息")) {
      return "training";
    }
    if (checkin != null && checkin.kind === "休息") return "rest";
    return "unrecorded";
  };
  return {
    checkinByDate,
    healthByDate,
    sessionsByDate,
    stepsOfDate,
    statusOf,
    sessionCountOf: (d) => sessionsByDate.get(d)?.size ?? 0,
  };
}

/** Average steps over complete days only: today is excluded because its
    count is still accumulating. Returns null when no complete day in the
    window has a step count. */
function completeDayAvgSteps(
  idx: DayIndex,
  endDate: string,
  days: number,
): number | null {
  const today = todayStr();
  const values: number[] = [];
  for (let i = 0; i < days; i += 1) {
    const d = addDays(endDate, -i);
    if (d >= today) continue;
    const s = idx.stepsOfDate(d);
    if (s != null) values.push(s);
  }
  if (values.length === 0) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

/* ---------------- derived stats ---------------- */

function useStats(state: State | undefined) {
  return useMemo(() => {
    const today = todayStr();
    const plan: PlanParams | null = state?.planParams ?? null;
    const measurements = state?.measurements ?? [];
    const dayIndex = state ? buildDayIndex(state) : null;
    const weights = measurements.filter((m) => m.weightKg != null);
    const waists = measurements.filter((m) => m.waistCm != null);
    const latestWeight = weights[weights.length - 1] ?? null;
    const latestWaist = waists[waists.length - 1] ?? null;
    const firstWaist = waists[0] ?? null;

    const recentWeights = weights.filter(
      (m) => diffDays(m.date, today) >= 0 && diffDays(m.date, today) <= 6,
    );
    const avg7 =
      recentWeights.length > 0
        ? recentWeights.reduce((s, m) => s + (m.weightKg ?? 0), 0) /
          recentWeights.length
        : null;

    const monday = mondayOfWeek(today);
    const weekDates = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    const weekTrainDays = dayIndex
      ? weekDates.filter((d) => dayIndex.statusOf(d) === "training").length
      : 0;
    const weekSessions = dayIndex
      ? weekDates.reduce((s, d) => s + dayIndex.sessionCountOf(d), 0)
      : 0;
    // Step goal hits count complete days only (today is still partial).
    const weekStepGoalDays = dayIndex
      ? weekDates.filter((d) => {
          if (d >= today) return false;
          const s = dayIndex.stepsOfDate(d);
          return s != null && s >= stepGoalOf(d, plan);
        }).length
      : 0;

    return {
      today,
      plan,
      dayIndex,
      weights,
      waists,
      latestWeight,
      latestWaist,
      firstWaist,
      avg7,
      monday,
      weekDates,
      weekTrainDays,
      weekSessions,
      weekStepGoalDays,
    };
  }, [state]);
}

type Stats = ReturnType<typeof useStats>;

/* ---------------- check-in form ----------------
   The check-in is a day-level status record （练了/休息 + note). It never
   creates a second training fact: actual sessions and sets live in
   exercise_sets, and day statistics merge the two by date. */

function CheckinForm({
  date,
  existing,
}: {
  date: string;
  existing: Checkin | null;
}) {
  const queryClient = useQueryClient();
  const [trained, setTrained] = useState(existing ? existing.kind !== "休息" : true);
  const [kind, setKind] = useState<TrainKind>(
    existing && existing.kind !== "休息" ? (existing.kind as TrainKind) : "上肢",
  );
  const [duration, setDuration] = useState(
    existing?.durationMin != null ? String(existing.durationMin) : "",
  );
  const [activities, setActivities] = useState<string[]>(
    () => parseNote(existing?.note ?? null).selected,
  );
  const [extra, setExtra] = useState(
    () => parseNote(existing?.note ?? null).extra,
  );
  const [error, setError] = useState<string | null>(null);
  const [savedTick, setSavedTick] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["fitness"] });

  const save = useMutation({
    mutationFn: async () =>
      await api.saveCheckin({
        date,
        kind: trained ? kind : "休息",
        durationMin: trained && duration.trim() ? Number(duration) : null,
        note: trained ? composeNote(activities, extra) : null,
      }),
    onSuccess: () => {
      setError(null);
      setSavedTick(true);
      invalidate();
    },
    onError: (e) => setError(errText(e)),
  });

  const remove = useMutation({
    mutationFn: async () => await api.deleteCheckin({ id: existing?.id ?? 0 }),
    onSuccess: invalidate,
    onError: (e) => setError(errText(e)),
  });

  const submit = () => {
    if (
      duration.trim() &&
      (!Number.isFinite(Number(duration)) || Number(duration) < 0)
    ) {
      setError("时长填一个不小于 0 的整数（分钟）");
      return;
    }
    setSavedTick(false);
    save.mutate();
  };

  const toggleActivity = (a: string) =>
    setActivities((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
    );

  const chip = (a: string) => {
    const on = activities.includes(a);
    return (
      <button
        key={a}
        type="button"
        aria-pressed={on}
        onClick={() => toggleActivity(a)}
        className={`flex h-9 items-center gap-1 rounded-full border px-3 text-sm font-medium ${
          on
            ? "border-[var(--accent)] bg-[var(--accent)] text-white"
            : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--dim)]"
        }`}
      >
        {on && <Check size={13} />}
        {a}
      </button>
    );
  };

  return (
    <div>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="今天练没练">
        <button
          type="button"
          aria-pressed={trained}
          onClick={() => setTrained(true)}
          className={`h-12 rounded-[var(--radius)] border text-base font-bold ${
            trained
              ? "border-[var(--accent)] bg-[var(--accent)] text-white"
              : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--dim)]"
          }`}
        >
          练了
        </button>
        <button
          type="button"
          aria-pressed={!trained}
          onClick={() => setTrained(false)}
          className={`h-12 rounded-[var(--radius)] border text-base font-bold ${
            !trained
              ? "border-[var(--text)] bg-[var(--text)] text-[var(--bg)]"
              : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--dim)]"
          }`}
        >
          休息
        </button>
      </div>

      {trained && (
        <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="训练类型">
          {TRAIN_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={`h-11 rounded-[var(--radius)] border text-sm font-semibold ${
                kind === k
                  ? "border-[var(--accent)] text-[var(--accent)]"
                  : "border-[var(--border)] text-[var(--dim)]"
              } bg-[var(--surface-2)]`}
            >
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}

      {trained && (
        <label className="mt-3 block">
          <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
            时长（分钟）
          </span>
          <input
            {...FIELDS.saveCheckin.durationMin}
            type="number"
            inputMode="numeric"
            aria-label="训练时长（分钟）"
            placeholder="—"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            className="num h-11 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base text-[var(--text)]"
          />
        </label>
      )}

      {trained && (
        <div className="mt-3">
          <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
            今天练了什么（点选，可多选）
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="训练动作">
            {KIND_ACTIVITIES[kind].map(chip)}
          </div>
          <span className="mb-1.5 mt-3 block text-xs font-medium text-[var(--dim)]">
            核心 · 活动度
          </span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="核心与活动度">
            {COMMON_ACTIVITIES.map(chip)}
          </div>
          <label className="mt-3 block">
            <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
              其他补充（可不填）
            </span>
            <input
              {...FIELDS.saveCheckin.note}
              type="text"
              aria-label="其他补充"
              placeholder="如：深蹲 60kg"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              className="h-11 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base text-[var(--text)]"
            />
          </label>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--accent)]">
          {error}
        </p>
      )}

      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={save.isPending}
          className="h-12 flex-1 rounded-[var(--radius)] bg-[var(--accent)] text-base font-bold text-white disabled:opacity-50"
        >
          {save.isPending ? "保存中…" : existing ? "更新打卡" : "保存打卡"}
        </button>
        {savedTick && !save.isPending && (
          <span className="flex items-center gap-1 text-sm font-medium text-[var(--teal)]">
            <Check size={16} /> 已保存
          </span>
        )}
        {existing && (
          <button
            type="button"
            aria-label={confirmDelete ? "确认删除这条打卡" : "删除这条打卡"}
            onClick={() => {
              if (confirmDelete) remove.mutate();
              else setConfirmDelete(true);
            }}
            className={`flex h-12 items-center gap-1 rounded-[var(--radius)] border px-3 text-sm ${
              confirmDelete
                ? "border-[var(--accent)] text-[var(--accent)]"
                : "border-[var(--border)] text-[var(--dim)]"
            }`}
          >
            <Trash2 size={16} />
            {confirmDelete ? "确认删除" : ""}
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------------- measurement form ---------------- */

function MeasureForm({
  date,
  existing,
}: {
  date: string;
  existing: Measurement | null;
}) {
  const queryClient = useQueryClient();
  const [weight, setWeight] = useState(
    existing?.weightKg != null ? String(existing.weightKg) : "",
  );
  const [waist, setWaist] = useState(
    existing?.waistCm != null ? String(existing.waistCm) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [savedTick, setSavedTick] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["fitness"] });

  const save = useMutation({
    mutationFn: async () =>
      await api.saveMeasurement({
        date,
        weightKg: weight.trim() ? Number(weight) : null,
        waistCm: waist.trim() ? Number(waist) : null,
      }),
    onSuccess: () => {
      setError(null);
      setSavedTick(true);
      invalidate();
    },
    onError: (e) => setError(errText(e)),
  });

  const remove = useMutation({
    mutationFn: async () =>
      await api.deleteMeasurement({ id: existing?.id ?? 0 }),
    onSuccess: invalidate,
    onError: (e) => setError(errText(e)),
  });

  const submit = () => {
    if (!weight.trim() && !waist.trim()) {
      setError("体重和腰围至少填一项");
      return;
    }
    const w = Number(weight);
    if (weight.trim() && (!Number.isFinite(w) || w < 20 || w > 400)) {
      setError("体重应在 20–400 kg 之间");
      return;
    }
    const c = Number(waist);
    if (waist.trim() && (!Number.isFinite(c) || c < 30 || c > 300)) {
      setError("腰围应在 30–300 cm 之间");
      return;
    }
    setSavedTick(false);
    save.mutate();
  };

  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
            体重（kg）
          </span>
          <input
            {...FIELDS.saveMeasurement.weightKg}
            type="number"
            inputMode="decimal"
            step="0.05"
            aria-label="体重（千克）"
            placeholder="—"
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
            className="num h-11 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base text-[var(--text)]"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
            腰围（cm，周一测）
          </span>
          <input
            {...FIELDS.saveMeasurement.waistCm}
            type="number"
            inputMode="decimal"
            step="0.5"
            aria-label="腰围（厘米）"
            placeholder="—"
            value={waist}
            onChange={(e) => setWaist(e.target.value)}
            className="num h-11 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base text-[var(--text)]"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--accent)]">
          {error}
        </p>
      )}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={save.isPending}
          className="h-12 flex-1 rounded-[var(--radius)] border border-[var(--text)] text-base font-bold text-[var(--text)] disabled:opacity-50"
        >
          {save.isPending ? "保存中…" : existing ? "更新记录" : "保存记录"}
        </button>
        {savedTick && !save.isPending && (
          <span className="flex items-center gap-1 text-sm font-medium text-[var(--teal)]">
            <Check size={16} /> 已保存
          </span>
        )}
        {existing && (
          <button
            type="button"
            aria-label={confirmDelete ? "确认删除这条测量" : "删除这条测量"}
            onClick={() => {
              if (confirmDelete) remove.mutate();
              else setConfirmDelete(true);
            }}
            className={`flex h-12 items-center gap-1 rounded-[var(--radius)] border px-3 text-sm ${
              confirmDelete
                ? "border-[var(--accent)] text-[var(--accent)]"
                : "border-[var(--border)] text-[var(--dim)]"
            }`}
          >
            <Trash2 size={16} />
            {confirmDelete ? "确认删除" : ""}
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------------- subjective feedback quick form ---------------- */

function FeedbackForm({ date }: { date: string }) {
  const queryClient = useQueryClient();
  const [fatigue, setFatigue] = useState("");
  const [soreness, setSoreness] = useState("");
  const [pain, setPain] = useState("");
  const [painLocation, setPainLocation] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [savedTick, setSavedTick] = useState(false);

  const save = useMutation({
    mutationFn: async () =>
      await api.saveFeedback({
        recordId: `page-${date}-${Date.now()}`,
        date,
        fatigue: fatigue.trim() ? Number(fatigue) : null,
        soreness: soreness.trim() ? Number(soreness) : null,
        pain: pain.trim() ? Number(pain) : null,
        painLocation: painLocation.trim() ? painLocation.trim() : null,
        note: note.trim() ? note.trim() : null,
        source: "page",
      }),
    onSuccess: () => {
      setError(null);
      setSavedTick(true);
      setFatigue("");
      setSoreness("");
      setPain("");
      setPainLocation("");
      setNote("");
      queryClient.invalidateQueries({ queryKey: ["fitness"] });
    },
    onError: (e) => setError(errText(e)),
  });

  const submit = () => {
    const fields: [string, string][] = [
      [fatigue, "疲劳"],
      [soreness, "酸痛"],
      [pain, "疼痛"],
    ];
    for (const [v, label] of fields) {
      if (v.trim() && (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 10)) {
        setError(`${label}填 0–10 之间的数`);
        return;
      }
    }
    if (!fatigue.trim() && !soreness.trim() && !pain.trim() && !note.trim()) {
      setError("疲劳、酸痛、疼痛至少填一项，或写一句备注");
      return;
    }
    setSavedTick(false);
    save.mutate();
  };

  const scoreInput = (
    label: string,
    value: string,
    set: (v: string) => void,
    fieldProps: Record<string, unknown>,
  ) => (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
        {label}（0–10）
      </span>
      <input
        {...fieldProps}
        type="number"
        inputMode="decimal"
        min={0}
        max={10}
        step="0.5"
        aria-label={`${label}评分（0到10）`}
        placeholder="—"
        value={value}
        onChange={(e) => set(e.target.value)}
        className="num h-11 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base text-[var(--text)]"
      />
    </label>
  );

  return (
    <div>
      <div className="grid grid-cols-3 gap-2">
        {scoreInput("疲劳", fatigue, setFatigue, FIELDS.saveFeedback.fatigue)}
        {scoreInput("酸痛", soreness, setSoreness, FIELDS.saveFeedback.soreness)}
        {scoreInput("疼痛", pain, setPain, FIELDS.saveFeedback.pain)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
            疼痛部位（可不填）
          </span>
          <input
            {...FIELDS.saveFeedback.painLocation}
            type="text"
            aria-label="疼痛部位"
            placeholder="如：左膝"
            value={painLocation}
            onChange={(e) => setPainLocation(e.target.value)}
            className="h-11 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base text-[var(--text)]"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
            备注（可不填）
          </span>
          <input
            {...FIELDS.saveFeedback.note}
            type="text"
            aria-label="反馈备注"
            placeholder="如：昨晚没睡好"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="h-11 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-3 text-base text-[var(--text)]"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--accent)]">
          {error}
        </p>
      )}
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={save.isPending}
          className="h-12 flex-1 rounded-[var(--radius)] border border-[var(--text)] text-base font-bold text-[var(--text)] disabled:opacity-50"
        >
          {save.isPending ? "保存中…" : "保存反馈"}
        </button>
        {savedTick && !save.isPending && (
          <span className="flex items-center gap-1 text-sm font-medium text-[var(--teal)]">
            <Check size={16} /> 已保存
          </span>
        )}
      </div>
    </div>
  );
}

/* ---------------- date stepper ---------------- */

function DateStepper({
  date,
  onChange,
  label,
}: {
  date: string;
  onChange: (d: string) => void;
  label: string;
}) {
  const today = todayStr();
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        aria-label={`${label}前一天`}
        onClick={() => onChange(addDays(date, -1))}
        className="h-9 w-9 rounded-[var(--radius)] border border-[var(--border)] text-[var(--dim)]"
      >
        ‹
      </button>
      <input
        type="date"
        aria-label={label}
        value={date}
        max={today}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value);
        }}
        className="num h-9 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 text-sm text-[var(--text)]"
      />
      <button
        type="button"
        aria-label={`${label}后一天`}
        disabled={date >= today}
        onClick={() => onChange(addDays(date, 1))}
        className="h-9 w-9 rounded-[var(--radius)] border border-[var(--border)] text-[var(--dim)] disabled:opacity-30"
      >
        ›
      </button>
      {date !== today && (
        <button
          type="button"
          onClick={() => onChange(today)}
          className="h-9 rounded-[var(--radius)] border border-[var(--border)] px-3 text-sm text-[var(--dim)]"
        >
          今天
        </button>
      )}
    </div>
  );
}

/* ---------------- charts ---------------- */

const tooltipStyle = {
  backgroundColor: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  color: "var(--text)",
  fontSize: 12,
};

function WeightChart({
  measurements,
  plan,
}: {
  measurements: Measurement[];
  plan: PlanParams | null;
}) {
  const target = plan?.targetWeightKg ?? 75;
  const points = useMemo(() => {
    const weights = measurements.filter((m) => m.weightKg != null);
    return weights.map((m) => {
      const window = weights.filter(
        (w) => diffDays(w.date, m.date) >= 0 && diffDays(w.date, m.date) <= 6,
      );
      const avg =
        window.reduce((s, w) => s + (w.weightKg ?? 0), 0) / window.length;
      const d = new Date(`${m.date}T00:00:00`);
      return {
        date: m.date,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        weight: m.weightKg,
        avg: Math.round(avg * 100) / 100,
      };
    });
  }, [measurements]);

  if (points.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-[var(--dim)]">
        还没有体重记录。晨起称完在「记录」页记一笔，趋势图会出现在这里。
      </p>
    );
  }
  const values = points.flatMap((p) => [p.weight ?? 0, p.avg, target]);
  const min = Math.floor(Math.min(...values) - 1);
  const max = Math.ceil(Math.max(...values) + 1);
  return (
    <div>
      <div className="mb-1 flex items-center gap-4 text-xs text-[var(--dim)]">
        <span className="flex items-center gap-1">
          <span className="inline-block h-[3px] w-4 bg-[var(--accent)]" /> 体重
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-[3px] w-4 bg-[var(--dim)]" /> 7 日平均
        </span>
        <span>虚线为目标 {target} kg</span>
      </div>
      <ResponsiveContainer width="100%" height={190}>
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "var(--dim)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            interval="preserveStartEnd"
          />
          <YAxis
            domain={[min, max]}
            tick={{ fontSize: 11, fill: "var(--dim)" }}
            tickLine={false}
            axisLine={false}
            width={36}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(value: number, name: string) => [
              `${fmtNum(value)} kg`,
              name === "weight" ? "体重" : "7 日平均",
            ]}
            labelFormatter={(label: string) => label}
          />
          <ReferenceLine y={target} stroke="var(--dim)" strokeDasharray="5 4" />
          <Line
            type="monotone"
            dataKey="avg"
            stroke="var(--dim)"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            dot={false}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="weight"
            stroke="var(--accent)"
            strokeWidth={2.5}
            dot={{ r: 3, fill: "var(--accent)" }}
            connectNulls
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function WaistChart({ measurements }: { measurements: Measurement[] }) {
  const points = useMemo(
    () =>
      measurements
        .filter((m) => m.waistCm != null)
        .map((m) => {
          const d = new Date(`${m.date}T00:00:00`);
          return {
            date: m.date,
            label: `${d.getMonth() + 1}/${d.getDate()}`,
            waist: m.waistCm,
          };
        }),
    [measurements],
  );
  if (points.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-[var(--dim)]">
        还没有腰围记录。每周一晨起量一次，在「记录」页的腰围栏里记一笔。
      </p>
    );
  }
  const values = points.map((p) => p.waist ?? 0);
  const min = Math.floor(Math.min(...values) - 2);
  const max = Math.ceil(Math.max(...values) + 2);
  return (
    <ResponsiveContainer width="100%" height={150}>
      <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="label"
          tick={{ fontSize: 11, fill: "var(--dim)" }}
          tickLine={false}
          axisLine={{ stroke: "var(--border)" }}
          interval="preserveStartEnd"
        />
        <YAxis
          domain={[min, max]}
          tick={{ fontSize: 11, fill: "var(--dim)" }}
          tickLine={false}
          axisLine={false}
          width={36}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(value: number) => [`${fmtNum(value)} cm`, "腰围"]}
        />
        <Line
          type="monotone"
          dataKey="waist"
          stroke="var(--teal)"
          strokeWidth={2.5}
          dot={{ r: 3, fill: "var(--teal)" }}
          connectNulls
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

/* ---------------- progress ring ---------------- */

function Ring({
  size = 116,
  stroke = 10,
  value,
  color,
  children,
  label,
}: {
  size?: number;
  stroke?: number;
  value: number; // 0..1
  color: string;
  children: ReactNode;
  label: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--surface-2)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - clamped)}
          style={{ transition: "stroke-dashoffset 0.6s ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
        {children}
      </div>
    </div>
  );
}

/* ---------------- steps bars + heatmap ----------------
   Both read steps through the unified DayIndex (Garmin first). Goal hits
   use the goal in force on that date; today is partial and never counts
   as a hit or a miss. */

/** 14-day step bars with the daily goal as a dashed line. */
function StepsBars({
  idx,
  plan,
  endDate,
}: {
  idx: DayIndex;
  plan: PlanParams | null;
  endDate: string;
}) {
  const today = todayStr();
  const days = Array.from({ length: 14 }, (_, i) => addDays(endDate, i - 13));
  const maxSteps = Math.max(
    ...days.map((d) => Math.max(idx.stepsOfDate(d) ?? 0, stepGoalOf(d, plan))),
    1,
  );
  const scale = maxSteps * 1.15;
  const todayGoal = stepGoalOf(endDate, plan);
  return (
    <div>
      <div className="relative">
        <div
          className="pointer-events-none absolute right-0 left-0 border-t border-dashed border-[var(--dim)]"
          style={{ bottom: `${(todayGoal / scale) * 100}%` }}
          aria-hidden="true"
        />
        <div className="flex h-32 items-end gap-1">
          {days.map((d) => {
            const steps = idx.stepsOfDate(d);
            const goal = stepGoalOf(d, plan);
            const partial = d === today;
            const hit = !partial && steps != null && steps >= goal;
            const h = steps != null ? Math.max(3, (steps / scale) * 100) : 0;
            return (
              <div
                key={d}
                className="flex flex-1 flex-col items-center justify-end gap-1 self-stretch"
                title={`${formatDateLabel(d)}${steps != null ? ` · ${steps} 步` : " · 未记录步数"}${partial ? " · 今日进行中" : ""}`}
              >
                <div className="flex w-full flex-1 items-end">
                  <div
                    className={`w-full rounded-t-sm ${
                      steps == null
                        ? ""
                        : partial
                          ? "bg-[var(--accent)] opacity-50"
                          : hit
                            ? "bg-[var(--accent)]"
                            : "bg-[var(--dim)] opacity-50"
                    }`}
                    style={{ height: steps == null ? 0 : `${h}%` }}
                  />
                </div>
                <span
                  className={`num text-[10px] ${
                    d === endDate
                      ? "font-bold text-[var(--accent)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {String(new Date(`${d}T00:00:00`).getDate())}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        虚线为步数目标（{todayGoal.toLocaleString("zh-CN")} 步，按日期所在周判定）；橙色为达标，灰色为未达标，今天仍在累计中、不计达标。
      </p>
    </div>
  );
}

/** 12-week calendar: training days in orange (depth = steps vs that day's
    goal), rest days in teal, unrecorded days in quiet gray. */
function Heatmap({
  idx,
  plan,
  endDate,
}: {
  idx: DayIndex;
  plan: PlanParams | null;
  endDate: string;
}) {
  const start = addDays(mondayOfWeek(endDate), -7 * 11);
  const weeks = Array.from({ length: 12 }, (_, w) =>
    Array.from({ length: 7 }, (_, i) => addDays(start, w * 7 + i)),
  );
  return (
    <div>
      <div className="flex gap-1 overflow-x-auto pb-1">
        {weeks.map((week, wi) => (
          <div key={wi} className="flex flex-1 flex-col gap-1">
            {week.map((d) => {
              const future = diffDays(endDate, d) > 0;
              const status = idx.statusOf(d);
              const daySteps = idx.stepsOfDate(d);
              const goal = stepGoalOf(d, plan);
              let bg = "var(--surface-2)";
              if (status === "training") {
                const ratio =
                  daySteps != null ? Math.min(1, daySteps / goal) : 0.55;
                const pct = Math.round(25 + ratio * 75);
                bg = `color-mix(in srgb, var(--accent) ${pct}%, var(--surface-2))`;
              } else if (status === "rest") {
                bg = "color-mix(in srgb, var(--teal) 45%, var(--surface-2))";
              }
              const statusText =
                status === "training"
                  ? "训练日"
                  : status === "rest"
                    ? "休息日"
                    : "未记录";
              return (
                <div
                  key={d}
                  role="img"
                  aria-label={`${formatDateLabel(d)} · ${statusText}${daySteps != null ? ` · ${daySteps} 步` : ""}`}
                  title={`${formatDateLabel(d)} · ${statusText}${daySteps != null ? ` · ${daySteps} 步` : ""}`}
                  className={`relative aspect-square w-full rounded-[4px] ${
                    d === endDate
                      ? "ring-2 ring-[var(--text)] ring-offset-1 ring-offset-[var(--surface)]"
                      : ""
                  } ${future ? "opacity-0" : ""}`}
                  style={{ background: future ? "transparent" : bg }}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--dim)]">
        <span>近 12 周</span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[var(--accent)]" />
          训练（深浅 = 步数）
        </span>
        <span className="flex items-center gap-1">
          <span
            className="inline-block h-2.5 w-2.5 rounded-[3px]"
            style={{
              background:
                "color-mix(in srgb, var(--teal) 45%, var(--surface-2))",
            }}
          />
          休息
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[var(--surface-2)]" />
          未记录
        </span>
      </div>
    </div>
  );
}

/* ---------------- Garmin daily health visuals ---------------- */

function fmtSleep(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分`;
}

function fmtMin(sec: number): string {
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m} 分`;
}

/* One low-saturation sleep-stage palette shared by every stage bar in
   the app (today page + sleep page, daily + history views). */
const STAGE_COLORS = {
  deep: "var(--stage-deep)",
  light: "var(--stage-light)",
  rem: "var(--stage-rem)",
  awake: "var(--stage-awake)",
};

/** Stacked sleep-stage bar: deep / light / REM / awake. */
function SleepStages({ h }: { h: Health }) {
  const stages = [
    { label: "深睡", sec: h.deepSec, color: STAGE_COLORS.deep },
    { label: "浅睡", sec: h.lightSec, color: STAGE_COLORS.light },
    { label: "REM", sec: h.remSec, color: STAGE_COLORS.rem },
    { label: "清醒", sec: h.awakeSec, color: STAGE_COLORS.awake },
  ].filter((s) => s.sec != null && s.sec > 0);
  const total = stages.reduce((s, x) => s + (x.sec ?? 0), 0);
  if (total === 0) return null;
  return (
    <div className="mt-3">
      <div
        className="flex h-3 w-full overflow-hidden rounded-full"
        role="img"
        aria-label={stages
          .map((s) => `${s.label} ${fmtMin(s.sec ?? 0)}`)
          .join("，")}
      >
        {stages.map((s) => (
          <div
            key={s.label}
            style={{
              width: `${((s.sec ?? 0) / total) * 100}%`,
              background: s.color,
            }}
          />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-[var(--dim)]">
        {stages.map((s) => (
          <span key={s.label} className="flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ background: s.color }}
            />
            {s.label}
            <span className="num font-semibold text-[var(--text)]">
              {fmtMin(s.sec ?? 0)}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Sleep score + resting HR trend over the days on record, ending at the
    selected date. */
function HealthTrend({
  health,
  endDate,
}: {
  health: Health[];
  endDate: string;
}) {
  const points = useMemo(() => {
    const rows = health.filter(
      (h) =>
        diffDays(h.date, endDate) >= 0 &&
        diffDays(h.date, endDate) <= 20 &&
        (h.sleepScore != null || h.restingHr != null),
    );
    return rows.map((h) => {
      const d = new Date(`${h.date}T00:00:00`);
      return {
        date: h.date,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        score: h.sleepScore,
        rhr: h.restingHr,
      };
    });
  }, [health, endDate]);
  if (points.length < 2) return null;
  return (
    <div>
      <div className="mb-1 flex items-center gap-4 text-xs text-[var(--dim)]">
        <span className="flex items-center gap-1">
          <span className="inline-block h-[3px] w-4 bg-[#3d5a80]" /> 睡眠评分
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-[3px] w-4 bg-[var(--accent)]" />{" "}
          静息心率
        </span>
      </div>
      <ResponsiveContainer width="100%" height={170}>
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "var(--dim)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            interval="preserveStartEnd"
          />
          <YAxis
            domain={[0, 100]}
            tick={{ fontSize: 11, fill: "var(--dim)" }}
            tickLine={false}
            axisLine={false}
            width={30}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(value: number, name: string) =>
              name === "score" ? [`${value} 分`, "睡眠评分"] : [`${value} bpm`, "静息心率"]
            }
          />
          <Line
            type="monotone"
            dataKey="score"
            stroke="#3d5a80"
            strokeWidth={2.5}
            dot={{ r: 3, fill: "#3d5a80" }}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="rhr"
            stroke="var(--accent)"
            strokeWidth={2}
            dot={{ r: 2.5, fill: "var(--accent)" }}
            connectNulls
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Overnight HRV against its weekly-average baseline. */
function HrvChart({
  health,
  endDate,
}: {
  health: Health[];
  endDate: string;
}) {
  const points = useMemo(() => {
    const rows = health.filter(
      (h) =>
        diffDays(h.date, endDate) >= 0 &&
        diffDays(h.date, endDate) <= 20 &&
        (h.hrvMs != null || h.hrvWeeklyMs != null),
    );
    return rows.map((h) => {
      const d = new Date(`${h.date}T00:00:00`);
      return {
        date: h.date,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        hrv: h.hrvMs,
        weekly: h.hrvWeeklyMs,
      };
    });
  }, [health, endDate]);
  if (points.length < 2) return null;
  return (
    <div>
      <div className="mb-1 flex items-center gap-4 text-xs text-[var(--dim)]">
        <span className="flex items-center gap-1">
          <span className="inline-block h-[3px] w-4 bg-[var(--teal)]" /> HRV（昨夜）
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-[3px] w-4 bg-[var(--dim)]" /> 周均基线
        </span>
      </div>
      <ResponsiveContainer width="100%" height={150}>
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "var(--dim)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            interval="preserveStartEnd"
          />
          <YAxis
            domain={["auto", "auto"]}
            tick={{ fontSize: 11, fill: "var(--dim)" }}
            tickLine={false}
            axisLine={false}
            width={30}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(value: number, name: string) =>
              name === "hrv" ? [`${value} ms`, "HRV（昨夜）"] : [`${value} ms`, "周均基线"]
            }
          />
          <Line
            type="monotone"
            dataKey="weekly"
            stroke="var(--dim)"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            dot={false}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="hrv"
            stroke="var(--teal)"
            strokeWidth={2.5}
            dot={{ r: 3, fill: "var(--teal)" }}
            connectNulls
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ---------------- coach advice ----------------
   Advice rows come from advice_log, written by the coach in chat during
   the shadow run. The card renders ONLY the server-derived
   advice.display object (title / conclusion / actions / observe /
   whitelisted basis metrics / findings / health notes / type and
   horizon labels): raw inputs_summary keys, flag enums, version
   strings and internal notes never reach this UI. The page records
   the user's execution feedback via updateAdviceOutcome; it never
   computes a recommendation itself. */

const OUTCOME_OPTIONS = ["已执行", "部分执行", "未执行"] as const;

function AdviceItem({
  advice,
  featured = false,
}: {
  advice: AdviceRow;
  featured?: boolean;
}) {
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const outcome = useMutation({
    mutationFn: async (action: string) =>
      await api.updateAdviceOutcome({
        adviceId: advice.adviceId,
        userAction: action,
      }),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ["fitness"] });
    },
    onError: (e) => setError(errText(e)),
  });

  const display = advice.display;
  const ongoing = advice.horizon === "ongoing";
  const logged = new Date(advice.loggedAt);
  const hasBasis = display.basis.length > 0 || display.findings.length > 0;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-white">
          影子运行建议
        </span>
        <span className="rounded-full bg-[var(--teal)] px-2 py-0.5 text-[11px] font-bold text-white">
          {display.typeLabel}
        </span>
        {display.horizonLabel && (
          <span className="rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">
            {display.horizonLabel}
          </span>
        )}
        {featured && (
          <span className="rounded-full border border-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent)]">
            当前建议
          </span>
        )}
        <span className="num text-xs text-[var(--dim)]">
          {formatDateLabel(toDateStr(logged))}{" "}
          {logged.toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
      </div>

      <h4 className="mt-2 text-base font-extrabold leading-snug">
        {display.title}
      </h4>
      {display.conclusion && (
        <p className="mt-1.5 text-sm leading-relaxed">{display.conclusion}</p>
      )}

      {display.healthNotes.length > 0 && (
        <div
          className="mt-3 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--surface-2)] p-3"
          role="note"
          aria-label="健康关注事项"
        >
          <p className="text-xs font-extrabold text-[var(--accent)]">
            健康关注
          </p>
          <ul className="mt-1 space-y-0.5">
            {display.healthNotes.map((n, i) => (
              <li key={`${n}-${i}`} className="text-sm leading-relaxed">
                {n}
              </li>
            ))}
          </ul>
        </div>
      )}

      {display.actions.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-medium text-[var(--dim)]">行动建议</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {display.actions.map((a, i) => (
              <li key={`${a}-${i}`} className="text-sm leading-relaxed">
                {a}
              </li>
            ))}
          </ul>
        </div>
      )}

      {display.observe.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-medium text-[var(--dim)]">观察目标</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {display.observe.map((o, i) => (
              <li key={`${o}-${i}`} className="text-sm leading-relaxed">
                {o}
              </li>
            ))}
          </ul>
        </div>
      )}

      {ongoing && (display.periodText || display.reviewText) && (
        <div className="mt-3 space-y-1 rounded-[var(--radius)] bg-[var(--surface-2)] p-3">
          {display.periodText && (
            <p className="text-sm">
              <span className="font-semibold">执行周期：</span>
              {display.periodText}
            </p>
          )}
          {display.reviewText && (
            <p className="text-sm">
              <span className="font-semibold">复盘目标：</span>
              {display.reviewText}
            </p>
          )}
        </div>
      )}

      {hasBasis && expanded && (
        <div className="mt-3">
          <p className="text-xs font-medium text-[var(--dim)]">分析依据</p>
          {display.basis.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {display.basis.map((e) => (
                <li key={e.label} className="text-sm text-[var(--dim)]">
                  <span className="font-semibold text-[var(--text)]">
                    {e.label}
                  </span>
                  ：<span className="num">{e.value}</span>
                </li>
              ))}
            </ul>
          )}
          {display.findings.length > 0 && (
            <ul className="mt-1.5 space-y-0.5">
              {display.findings.map((f, i) => (
                <li key={`${f}-${i}`} className="text-sm text-[var(--dim)]">
                  · {f}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-[var(--dim)]">
          {ongoing ? "复盘回填" : "执行状态"}
        </span>
        {OUTCOME_OPTIONS.map((opt) => {
          const on = advice.userAction === opt;
          return (
            <button
              key={opt}
              type="button"
              aria-pressed={on}
              disabled={outcome.isPending}
              onClick={() => outcome.mutate(opt)}
              className={`h-8 rounded-full border px-3 text-xs font-semibold disabled:opacity-50 ${
                on
                  ? "border-[var(--teal)] bg-[var(--teal)] text-white"
                  : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--dim)]"
              }`}
            >
              {opt}
            </button>
          );
        })}
        {advice.userAction == null && (
          <span className="text-xs text-[var(--dim)]">未反馈</span>
        )}
      </div>
      {advice.feedback && (
        <p className="mt-1.5 text-sm text-[var(--dim)]">
          {ongoing ? "复盘反馈" : "执行反馈"}：{advice.feedback}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--accent)]">
          {error}
        </p>
      )}

      {hasBasis && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="mt-3 h-8 text-sm font-semibold text-[var(--accent)]"
        >
          {expanded ? "收起分析依据" : "查看分析依据"}
        </button>
      )}
    </div>
  );
}

/* ---------------- session + feedback rendering ---------------- */

function formatSorenessByArea(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const parts = Object.entries(parsed as Record<string, unknown>)
        .map(([k, v]) => `${k} ${typeof v === "number" ? fmtNum(v) : String(v)}`)
        .filter(Boolean);
      return parts.length > 0 ? parts.join(" · ") : null;
    }
    return raw;
  } catch {
    return raw;
  }
}

function sourceLabel(source: string): string {
  switch (source) {
    case "chat":
      return "聊天补录";
    case "garmin":
      return "佳明同步";
    case "page":
      return "页面记录";
    default:
      return source;
  }
}

/** All exercise_sets rows of one date, grouped by session + exercise.
    Session-level rows (setIndex null) render as one-line summaries with
    their source and Garmin link state; set rows render weight × reps and
    RIR. Null fields are never rendered as 0. */
function SessionsForDate({ sets }: { sets: ExerciseSet[] }) {
  const groups = useMemo(() => {
    const groupMap = new Map<
      string,
      { exercise: string; sessionId: string; items: ExerciseSet[] }
    >();
    for (const s of sets) {
      const key = `${s.sessionId}::${s.exercise}`;
      const existing = groupMap.get(key);
      if (existing) {
        existing.items.push(s);
      } else {
        groupMap.set(key, {
          exercise: s.exercise,
          sessionId: s.sessionId,
          items: [s],
        });
      }
    }
    return [...groupMap.values()].map((g) => {
      const sorted = [...g.items].sort(
        (a, b) => (a.setIndex ?? 0) - (b.setIndex ?? 0) || a.id - b.id,
      );
      return {
        ...g,
        sessionItems: sorted.filter((s) => s.setIndex == null),
        setItems: sorted.filter((s) => s.setIndex != null),
      };
    });
  }, [sets]);

  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <div key={`${g.sessionId}-${g.exercise}`}>
          <p className="text-sm font-bold">{g.exercise}</p>
          {g.sessionItems.length > 0 && (
            <ul className="mt-1.5 divide-y divide-[var(--border)]">
              {g.sessionItems.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2"
                >
                  <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--dim)]">
                    场次
                  </span>
                  {s.muscleGroup && (
                    <span className="text-sm font-bold">{s.muscleGroup}</span>
                  )}
                  {s.durationMin != null && (
                    <span className="num text-sm text-[var(--dim)]">
                      {s.durationMin} 分钟
                    </span>
                  )}
                  <span className="text-[11px] text-[var(--dim)]">
                    来源：{sourceLabel(s.source)}
                    {s.garminActivityId ? " · 已关联佳明活动" : ""}
                  </span>
                  {s.isMaintenance && (
                    <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--dim)]">
                      维持
                    </span>
                  )}
                  {s.supersedes && (
                    <span className="text-[11px] text-[var(--dim)]">
                      更正记录
                    </span>
                  )}
                  {s.note && (
                    <span className="w-full text-sm text-[var(--dim)]">
                      {s.note}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {g.setItems.length > 0 && (
            <ul className="mt-1.5 divide-y divide-[var(--border)]">
              {g.setItems.map((s) => {
                const loadParts = [
                  s.weightKg != null ? `${fmtNum(s.weightKg)} kg` : null,
                  s.reps != null ? `${s.reps} 次` : null,
                ].filter(Boolean);
                return (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2"
                  >
                    <span className="num w-14 shrink-0 text-sm text-[var(--dim)]">
                      第 {s.setIndex} 组
                    </span>
                    {loadParts.length > 0 && (
                      <span className="num text-sm font-bold">
                        {loadParts.join(" × ")}
                      </span>
                    )}
                    <span className="num text-sm text-[var(--dim)]">
                      {s.rir != null ? `RIR ${fmtNum(s.rir)}` : "RIR —"}
                    </span>
                    {s.isWarmup && (
                      <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--dim)]">
                        热身组
                      </span>
                    )}
                    {s.isMaintenance && (
                      <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--dim)]">
                        维持组
                      </span>
                    )}
                    {s.supersedes && (
                      <span className="text-[11px] text-[var(--dim)]">
                        更正记录
                      </span>
                    )}
                    {s.note && (
                      <span className="w-full text-sm text-[var(--dim)]">
                        {s.note}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}

function FeedbackLines({ rows }: { rows: FeedbackRow[] }) {
  return (
    <ul className="space-y-2">
      {rows.map((f) => {
        const parts: string[] = [];
        if (f.fatigue != null) parts.push(`疲劳 ${fmtNum(f.fatigue)}`);
        if (f.soreness != null) parts.push(`酸痛 ${fmtNum(f.soreness)}`);
        if (f.pain != null) parts.push(`疼痛 ${fmtNum(f.pain)}`);
        const sorenessDetail = formatSorenessByArea(f.sorenessByArea);
        return (
          <li key={f.id} className="text-sm">
            <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              {parts.length > 0 && (
                <span className="num font-bold">{parts.join(" · ")}</span>
              )}
              {f.redFlag && (
                <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-white">
                  红旗
                </span>
              )}
              <span className="text-[11px] text-[var(--dim)]">
                来源：{sourceLabel(f.source)}
                {f.supersedes ? " · 更正记录" : ""}
              </span>
            </span>
            {(f.painLocation || sorenessDetail || f.note) && (
              <span className="mt-0.5 block text-[var(--dim)]">
                {[
                  f.painLocation ? `疼痛部位：${f.painLocation}` : null,
                  sorenessDetail ? `分部位酸痛：${sorenessDetail}` : null,
                  f.note ?? null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ---------------- today page ----------------
   Recovery status, the latest coach advice, today's training, core
   health metrics and this week's plan completion. */

function TodayPage({
  state,
  stats,
  goRecord,
}: {
  state: State;
  stats: Stats;
  goRecord: () => void;
}) {
  const queryClient = useQueryClient();
  const [syncNote, setSyncNote] = useState<string | null>(null);

  /* Garmin sync cooldown (15 min, enforced server-side): anchor the
     server-reported remaining seconds at fetch time and tick locally, so
     the button counts down and re-enables without extra requests. The
     server stays authoritative — a click inside the cooldown returns
     cooldown=true and never reaches the Garmin connector. */
  const [nowMs, setNowMs] = useState(() => Date.now());
  const syncAnchor = useRef<{ remainingSec: number; at: number }>({
    remainingSec: 0,
    at: Date.now(),
  });
  useEffect(() => {
    syncAnchor.current = {
      remainingSec: state.garminSync.cooldownRemainingSec,
      at: Date.now(),
    };
    setNowMs(Date.now());
  }, [state.garminSync.lastSyncAt, state.garminSync.cooldownRemainingSec]);
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 20000);
    return () => clearInterval(t);
  }, []);
  const syncRemainingSec = Math.max(
    0,
    syncAnchor.current.remainingSec -
      Math.floor((nowMs - syncAnchor.current.at) / 1000),
  );
  const syncRemainingMin = Math.ceil(syncRemainingSec / 60);
  const syncInCooldown = syncRemainingSec > 0;

  const sync = useMutation({
    mutationFn: async () => await api.refreshGarmin({}),
    onSuccess: (r) => {
      if (r.cooldown) {
        setSyncNote(
          `刚刚同步过，还需等 ${r.waitMin} 分钟再试，避免频繁调用佳明。`,
        );
      } else {
        setSyncNote(
          r.started
            ? "同步已开始，佳明数据会在一两分钟后刷新到这里"
            : "同步任务没能启动，稍后再试",
        );
      }
      queryClient.invalidateQueries({ queryKey: ["fitness"] });
    },
    onError: (e) => setSyncNote(errText(e)),
  });

  const { today, plan } = stats;
  const idx = stats.dayIndex;
  const health = state.health;
  if (!idx || !plan) return null;

  // Coach advice is grouped by type: the latest row of each type stays
  // visible side by side, so a sleep intervention never displaces the
  // day's training advice (and vice versa).
  const ADVICE_TYPE_ORDER = ["training", "sleep", "recovery", "periodic"];
  const adviceByType = ADVICE_TYPE_ORDER.map((t) =>
    [...state.adviceLog]
      .reverse()
      .find((a) => a.display.typeKey === t),
  ).filter((a): a is AdviceRow => a != null);
  const latestAdvice = state.adviceLog[state.adviceLog.length - 1] ?? null;

  const todayStatus = idx.statusOf(today);
  const todayCheckin = idx.checkinByDate.get(today) ?? null;
  const todaySets = state.exerciseSets.filter((s) => s.date === today);
  const todaySessions = idx.sessionCountOf(today);
  const weekTarget = plan.weeklyTrainingDays;
  const weekPct = Math.min(1, stats.weekTrainDays / weekTarget);
  const week = planWeekOf(today, plan);
  const isDeload = week != null && week === plan.deloadWeek;

  const todaySteps = idx.stepsOfDate(today);
  const todayGoal = stepGoalOf(today, plan);

  const sleepRow =
    [...health]
      .reverse()
      .find((x) => x.sleepScore != null || x.sleepSec != null) ?? null;
  const bbRow = [...health].reverse().find((x) => x.bbHigh != null) ?? null;
  const lastVal = (
    pick: (x: Health) => number | null,
  ): { date: string; value: number } | null => {
    for (let i = health.length - 1; i >= 0; i -= 1) {
      const row = health[i];
      if (!row) continue;
      const v = pick(row);
      if (v != null) return { date: row.date, value: v };
    }
    return null;
  };
  const rhr = lastVal((x) => x.restingHr);
  const hrv = lastVal((x) => x.hrvMs);
  const hrvWeek = lastVal((x) => x.hrvWeeklyMs);
  const stress = lastVal((x) =>
    x.avgStress != null && x.avgStress > 0 ? x.avgStress : null,
  );
  const maxHr = lastVal((x) => x.maxHr);
  const kcal = lastVal((x) => x.totalKcal);
  const activeKcal = lastVal((x) => x.activeKcal);
  const dist = lastVal((x) => x.distanceM);

  const tiles: { label: string; value: string; date?: string }[] = [];
  if (rhr)
    tiles.push({ label: "静息心率", value: `${rhr.value} bpm`, date: rhr.date });
  if (hrv)
    tiles.push({
      label: "HRV（昨夜）",
      value: `${hrv.value} ms${hrvWeek ? ` · 基线周均 ${hrvWeek.value}` : ""}`,
      date: hrv.date,
    });
  if (stress)
    tiles.push({ label: "平均压力", value: `${stress.value}`, date: stress.date });
  if (maxHr)
    tiles.push({ label: "最高心率", value: `${maxHr.value} bpm`, date: maxHr.date });
  if (kcal)
    tiles.push({
      label: "总消耗",
      value: `${Math.round(kcal.value)} kcal${activeKcal && activeKcal.date === kcal.date ? ` · 活动 ${Math.round(activeKcal.value)}` : ""}`,
      date: kcal.date,
    });
  if (dist)
    tiles.push({
      label: "距离",
      value: `${(dist.value / 1000).toFixed(2)} km`,
      date: dist.date,
    });

  const dayCaption = (d: string) =>
    d === today ? "今天" : formatDateLabel(d);
  const staleNote = (d: string) =>
    diffDays(d, today) >= 3 ? " · 数据较旧" : "";

  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-extrabold">今日</h2>
        <button
          type="button"
          onClick={() => sync.mutate()}
          disabled={sync.isPending || syncInCooldown}
          aria-label={
            syncInCooldown
              ? `同步佳明（冷却中，还需 ${syncRemainingMin} 分钟）`
              : "同步佳明"
          }
          className="h-8 rounded-[var(--radius)] border border-[var(--border)] px-3 text-xs font-semibold text-[var(--dim)] disabled:opacity-50"
        >
          {sync.isPending
            ? "启动中…"
            : syncInCooldown
              ? `同步佳明（还需 ${syncRemainingMin} 分钟）`
              : "同步佳明"}
        </button>
      </div>
      {syncNote && <p className="mt-2 text-xs text-[var(--dim)]">{syncNote}</p>}

      {/* ---------- coach advice ---------- */}
      <section
        className="mt-3 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--surface)] p-4"
        aria-label="最新教练建议"
      >
        <h3 className="mb-2 text-sm font-extrabold text-[var(--accent)]">
          教练建议
        </h3>
        {adviceByType.length > 0 ? (
          <div className="space-y-5">
            {adviceByType.map((a) => (
              <div
                key={a.id}
                className={
                  a.id !== adviceByType[0]?.id
                    ? "border-t border-[var(--border)] pt-4"
                    : undefined
                }
              >
                <AdviceItem
                  advice={a}
                  featured={latestAdvice != null && a.id === latestAdvice.id}
                />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-[var(--dim)]">
            暂无教练建议。建议由教练在聊天中生成后会出现在这里；在聊天里说一句「评估一下今天能不能练」即可开始。
          </p>
        )}
      </section>

      {/* ---------- today's training + week completion ---------- */}
      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="今日训练与本周完成度"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-base font-extrabold">今日训练</h3>
          <span
            className={`text-base font-extrabold ${
              todayStatus === "training" ? "text-[var(--accent)]" : ""
            }`}
          >
            {todayStatus === "training"
              ? `已训练${todaySessions > 0 ? ` · ${todaySessions} 场` : ""}${todayCheckin && todayCheckin.kind !== "休息" ? ` · ${KIND_LABEL[todayCheckin.kind]}` : ""}`
              : todayStatus === "rest"
                ? "休息日"
                : "尚未记录"}
          </span>
        </div>
        {todayCheckin?.durationMin != null && (
          <p className="num mt-1 text-sm text-[var(--dim)]">
            打卡时长 {todayCheckin.durationMin} 分钟
          </p>
        )}
        {todayCheckin?.note && (
          <p className="mt-1 text-sm text-[var(--dim)]">
            备注：{todayCheckin.note}
          </p>
        )}
        {todaySets.length > 0 && (
          <div className="mt-3">
            <SessionsForDate sets={todaySets} />
          </div>
        )}
        {todayStatus === "unrecorded" && (
          <div className="mt-2">
            <p className="text-sm text-[var(--dim)]">
              今天还没有训练记录。练完在聊天里报一句即可补录，或用记录页的打卡先记当天状态。
            </p>
            <button
              type="button"
              onClick={goRecord}
              className="mt-2 h-9 rounded-[var(--radius)] border border-[var(--accent)] px-3 text-sm font-semibold text-[var(--accent)]"
            >
              去记录页打卡
            </button>
          </div>
        )}
        {todayStatus === "rest" && todaySets.length === 0 && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            今天已确认休息。恢复也是计划的一部分。
          </p>
        )}

        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-bold">
              本周完成度
              {week != null && (
                <span className="ml-1 text-xs font-medium text-[var(--dim)]">
                  第 {week} / {plan.totalWeeks} 周{isDeload ? " · 减载周" : ""}
                </span>
              )}
            </p>
            <p className="num text-sm text-[var(--dim)]">
              训练 {stats.weekTrainDays} / {weekTarget} 天
              {stats.weekSessions > 0 ? ` · ${stats.weekSessions} 场` : ""}
            </p>
          </div>
          <div
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-2)]"
            role="img"
            aria-label={`本周训练完成度 ${stats.weekTrainDays}/${weekTarget} 天`}
          >
            <div
              className="h-full rounded-full bg-[var(--accent)]"
              style={{ width: `${weekPct * 100}%` }}
            />
          </div>
          <div className="mt-3 grid grid-cols-7 gap-1" aria-label="本周每日状态">
            {stats.weekDates.map((d) => {
              const st = idx.statusOf(d);
              const isToday = d === today;
              const future = diffDays(today, d) > 0;
              return (
                <div
                  key={d}
                  className={`rounded-[var(--radius)] border px-1 py-2 text-center ${
                    isToday ? "border-[var(--accent)]" : "border-[var(--border)]"
                  } ${future ? "opacity-40" : ""} bg-[var(--surface)]`}
                >
                  <p className="text-[11px] text-[var(--dim)]">
                    {weekdayOf(d).replace("周", "")}
                  </p>
                  <p
                    className={`num mt-0.5 text-sm font-bold ${
                      st === "training"
                        ? "text-[var(--accent)]"
                        : st === "rest"
                          ? "text-[var(--teal)]"
                          : "text-[var(--dim)]"
                    }`}
                  >
                    {st === "training"
                      ? (idx.checkinByDate.get(d)?.kind !== "休息"
                          ? (KIND_LABEL[idx.checkinByDate.get(d)?.kind ?? ""] ?? "练")
                          : "练")
                      : st === "rest"
                        ? "休"
                        : "—"}
                  </p>
                  <p className="num text-[11px] text-[var(--dim)]">
                    {idx.stepsOfDate(d) ?? ""}
                    {d === today && idx.stepsOfDate(d) != null ? " ·" : ""}
                  </p>
                </div>
              );
            })}
          </div>
          <p className="mt-1 text-[11px] text-[var(--dim)]">
            今日步数仍在累计（标 ·），不计入达标统计。
          </p>
        </div>
      </section>

      {/* ---------- recovery status ---------- */}
      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="身体恢复状态"
      >
        <h3 className="mb-3 text-base font-extrabold">身体恢复</h3>
        <div className="flex flex-wrap items-start justify-center gap-5">
          <div className="flex flex-col items-center gap-1">
            <Ring
              value={todaySteps != null ? todaySteps / todayGoal : 0}
              color="var(--accent)"
              label={`今日步数 ${todaySteps ?? "未记录"}，目标 ${todayGoal}，进行中`}
            >
              <span className="num text-xl leading-none font-extrabold">
                {todaySteps != null
                  ? todaySteps.toLocaleString("zh-CN")
                  : "—"}
              </span>
              <span className="text-[11px] text-[var(--dim)]">
                / {todayGoal.toLocaleString("zh-CN")} 步
              </span>
            </Ring>
            <span className="text-xs font-medium text-[var(--dim)]">
              步数 · 今天（进行中）
            </span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <Ring
              value={sleepRow?.sleepScore != null ? sleepRow.sleepScore / 100 : 0}
              color="#3d5a80"
              label={`睡眠评分 ${sleepRow?.sleepScore ?? "无"}`}
            >
              <span className="num text-2xl leading-none font-extrabold">
                {sleepRow?.sleepScore ?? "—"}
              </span>
              <span className="text-[11px] text-[var(--dim)]">睡眠评分</span>
            </Ring>
            <span className="num text-sm font-semibold">
              {sleepRow?.sleepSec != null
                ? fmtSleep(sleepRow.sleepSec)
                : "无睡眠记录"}
            </span>
            <span className="text-xs text-[var(--dim)]">
              睡眠{sleepRow ? ` · ${dayCaption(sleepRow.date)}${staleNote(sleepRow.date)}` : ""}
            </span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <Ring
              value={bbRow?.bbHigh != null ? bbRow.bbHigh / 100 : 0}
              color="var(--teal)"
              label={`身体电量峰值 ${bbRow?.bbHigh ?? "无"}（当日最高值，非实时电量）`}
            >
              <span className="num text-2xl leading-none font-extrabold">
                {bbRow?.bbHigh ?? "—"}
              </span>
              <span className="text-[11px] text-[var(--dim)]">电量峰值</span>
            </Ring>
            <span className="num text-sm font-semibold">
              {bbRow?.bbLow != null ? `低点 ${bbRow.bbLow}` : "—"}
              {bbRow?.bbCharged != null ? ` · 充 +${bbRow.bbCharged}` : ""}
              {bbRow?.bbDrained != null ? ` · 耗 −${bbRow.bbDrained}` : ""}
            </span>
            <span className="text-xs text-[var(--dim)]">
              身体电量峰值{bbRow ? ` · ${dayCaption(bbRow.date)}${staleNote(bbRow.date)}` : ""}
            </span>
          </div>
        </div>
        <p className="mt-2 text-center text-[11px] text-[var(--dim)]">
          身体电量为当日峰值（佳明记录的最高值），不是此刻的实时电量。
        </p>
        {sleepRow?.sleepSec != null && <SleepStages h={sleepRow} />}
        {tiles.length > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {tiles.map((t) => (
              <div
                key={t.label}
                className="rounded-[var(--radius)] bg-[var(--surface-2)] px-3 py-2.5"
              >
                <p className="num text-base font-extrabold">{t.value}</p>
                <p className="text-xs text-[var(--dim)]">
                  {t.label}
                  {t.date && t.date !== today
                    ? ` · ${formatDateLabel(t.date)}${staleNote(t.date)}`
                    : ""}
                </p>
              </div>
            ))}
          </div>
        )}
        {health.length === 0 && (
          <p className="mt-3 text-center text-sm text-[var(--dim)]">
            还没有佳明数据，点右上角「同步佳明」拉最近 7 天。
          </p>
        )}
      </section>
    </div>
  );
}

/* ---------------- record page ----------------
   Quick entry (check-in / measurement / feedback forms) plus one unified
   timeline: for each date, the day-level check-in, structured sessions
   and sets, subjective feedback, and any coach advice logged that day. */

function RecordPage({ state, stats }: { state: State; stats: Stats }) {
  const [checkinDate, setCheckinDate] = useState(todayStr());
  const [measureDate, setMeasureDate] = useState(todayStr());
  const [feedbackDate, setFeedbackDate] = useState(todayStr());
  const idx = stats.dayIndex;
  if (!idx) return null;

  const checkinExisting = idx.checkinByDate.get(checkinDate) ?? null;
  const measureExisting =
    state.measurements.find((m) => m.date === measureDate) ?? null;

  const adviceByDate = new Map<string, AdviceRow[]>();
  for (const a of state.adviceLog) {
    const d = toDateStr(new Date(a.loggedAt));
    const list = adviceByDate.get(d) ?? [];
    list.push(a);
    adviceByDate.set(d, list);
  }

  const timelineDates = useMemo(() => {
    const dates = new Set<string>();
    for (const c of state.checkins) dates.add(c.date);
    for (const s of state.exerciseSets) dates.add(s.date);
    for (const f of state.feedback) dates.add(f.date);
    for (const d of adviceByDate.keys()) dates.add(d);
    return [...dates].sort((a, b) => b.localeCompare(a)).slice(0, 21);
    // adviceByDate is derived from state above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <div className="mt-5">
      <section
        className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="训练打卡"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold">训练打卡</h2>
          <span className="text-sm text-[var(--dim)]">
            {formatDateLabel(checkinDate)}
          </span>
        </div>
        <DateStepper
          date={checkinDate}
          onChange={setCheckinDate}
          label="打卡日期"
        />
        <div className="mt-4">
          <CheckinForm
            key={`${checkinDate}:${checkinExisting?.id ?? "new"}`}
            date={checkinDate}
            existing={checkinExisting}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--dim)]">
          打卡只记当天状态（练了 / 休息）；具体场次和组数在聊天里补录，会按日期自动合并统计，不会重复计数。
        </p>
      </section>

      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="体重腰围记录"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold">体重 · 腰围</h2>
          <span className="text-sm text-[var(--dim)]">
            {formatDateLabel(measureDate)}
          </span>
        </div>
        <DateStepper
          date={measureDate}
          onChange={setMeasureDate}
          label="测量日期"
        />
        <div className="mt-4">
          <MeasureForm
            key={`${measureDate}:${measureExisting?.id ?? "new"}`}
            date={measureDate}
            existing={measureExisting}
          />
        </div>
      </section>

      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="主观反馈记录"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-extrabold">主观反馈</h2>
          <span className="text-sm text-[var(--dim)]">
            {formatDateLabel(feedbackDate)}
          </span>
        </div>
        <DateStepper
          date={feedbackDate}
          onChange={setFeedbackDate}
          label="反馈日期"
        />
        <div className="mt-4">
          <FeedbackForm key={feedbackDate} date={feedbackDate} />
        </div>
      </section>

      <section className="mt-6" aria-label="历史记录时间线">
        <h2 className="text-base font-extrabold">历史记录</h2>
        {timelineDates.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--dim)]">
            还没有任何记录。用上面的表单打卡、记体重，或训练后在聊天里补录，都会按日期出现在这里。
          </p>
        ) : (
          <div className="mt-3 space-y-4">
            {timelineDates.map((date) => {
              const checkin = idx.checkinByDate.get(date) ?? null;
              const daySets = state.exerciseSets.filter(
                (s) => s.date === date,
              );
              const dayFeedback = state.feedback.filter(
                (f) => f.date === date,
              );
              const dayAdvice = adviceByDate.get(date) ?? [];
              const status = idx.statusOf(date);
              const sessions = idx.sessionCountOf(date);
              const setCount = daySets.filter(
                (s) => s.setIndex != null,
              ).length;
              const steps = idx.stepsOfDate(date);
              return (
                <section
                  key={date}
                  className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
                  aria-label={`${formatDateLabel(date)}的记录`}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-extrabold">
                      {formatDateLabel(date)}
                    </h3>
                    <span className="num text-xs text-[var(--dim)]">
                      {[
                        status === "training"
                          ? "训练日"
                          : status === "rest"
                            ? "休息日"
                            : null,
                        sessions > 0 ? `${sessions} 场` : null,
                        setCount > 0 ? `${setCount} 组` : null,
                        steps != null
                          ? `${steps} 步${date === stats.today ? "（进行中）" : ""}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>

                  {checkin && (
                    <p className="mt-2 text-sm">
                      <span
                        className={`font-bold ${
                          checkin.kind === "休息"
                            ? "text-[var(--teal)]"
                            : "text-[var(--accent)]"
                        }`}
                      >
                        打卡 · {KIND_LABEL[checkin.kind]}
                      </span>
                      {checkin.durationMin != null && (
                        <span className="num text-[var(--dim)]">
                          {" "}
                          · {checkin.durationMin} 分钟
                        </span>
                      )}
                      {checkin.note && (
                        <span className="block text-[var(--dim)]">
                          {checkin.note}
                        </span>
                      )}
                    </p>
                  )}

                  {daySets.length > 0 && (
                    <div className="mt-3">
                      <SessionsForDate sets={daySets} />
                    </div>
                  )}

                  {dayFeedback.length > 0 && (
                    <div className="mt-3 border-t border-[var(--border)] pt-3">
                      <p className="mb-1.5 text-xs font-medium text-[var(--dim)]">
                        主观反馈
                      </p>
                      <FeedbackLines rows={dayFeedback} />
                    </div>
                  )}

                  {dayAdvice.length > 0 && (
                    <div className="mt-3 space-y-4 border-t border-[var(--border)] pt-3">
                      {dayAdvice.map((a) => (
                        <AdviceItem key={a.id} advice={a} />
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------------- trends page ----------------
   All trend charts live here (they used to be split between the record
   and overview pages), plus a short cycle review built from complete
   days only. */

function TrendsPage({ state, stats }: { state: State; stats: Stats }) {
  const { today, plan } = stats;
  const idx = stats.dayIndex;
  const health = state.health;
  if (!idx || !plan) return null;

  const avgSteps7 = completeDayAvgSteps(idx, today, 7);
  const avgSteps14 = completeDayAvgSteps(idx, today, 14);
  const last7Dates = Array.from({ length: 7 }, (_, i) => addDays(today, -i));
  const trainDays7 = last7Dates.filter(
    (d) => idx.statusOf(d) === "training",
  ).length;
  const sessions7 = last7Dates.reduce(
    (s, d) => s + idx.sessionCountOf(d),
    0,
  );
  const goalDays7 = last7Dates.filter((d) => {
    if (d >= today) return false;
    const s = idx.stepsOfDate(d);
    return s != null && s >= stepGoalOf(d, plan);
  }).length;
  const sleepRows7 = health.filter(
    (h) => diffDays(h.date, today) >= 0 && diffDays(h.date, today) <= 6,
  );
  const sleepSecs = sleepRows7
    .map((h) => h.sleepSec)
    .filter((v): v is number => v != null);
  const avgSleep =
    sleepSecs.length > 0
      ? sleepSecs.reduce((a, b) => a + b, 0) / sleepSecs.length
      : null;
  const weightDeltaTotal =
    stats.latestWeight?.weightKg != null
      ? Math.round(
          (stats.latestWeight.weightKg - plan.baselineWeightKg) * 10,
        ) / 10
      : null;

  const reviewCards: { label: string; value: string }[] = [
    { label: "近 7 天训练", value: `${trainDays7} 天 · ${sessions7} 场` },
    {
      label: "完整日均步数（7 天）",
      value: avgSteps7 != null ? avgSteps7.toLocaleString("zh-CN") : "—",
    },
    {
      label: "完整日均步数（14 天）",
      value: avgSteps14 != null ? avgSteps14.toLocaleString("zh-CN") : "—",
    },
    { label: "步数达标（近 7 天）", value: `${goalDays7} 天` },
    {
      label: "平均睡眠（近 7 天）",
      value: avgSleep != null ? fmtSleep(Math.round(avgSleep)) : "—",
    },
    {
      label: "体重较基线",
      value:
        weightDeltaTotal != null
          ? `${weightDeltaTotal > 0 ? "+" : ""}${fmtNum(weightDeltaTotal)} kg`
          : "—",
    },
  ];

  const hasHealthTrend =
    health.filter((x) => x.sleepScore != null || x.restingHr != null).length >=
    2;
  const hasHrvTrend =
    health.filter((x) => x.hrvMs != null || x.hrvWeeklyMs != null).length >= 2;

  return (
    <div className="mt-5">
      <section aria-label="周期复盘">
        <h2 className="text-base font-extrabold">周期复盘</h2>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {reviewCards.map((c) => (
            <div
              key={c.label}
              className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-center"
            >
              <p className="num text-lg font-extrabold">{c.value}</p>
              <p className="mt-0.5 text-xs text-[var(--dim)]">{c.label}</p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">
          步数均值与达标只统计完整日：今天仍在累计，不计入。
        </p>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <section
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="体重趋势"
        >
          <h3 className="mb-2 text-base font-extrabold">体重趋势</h3>
          <WeightChart measurements={state.measurements} plan={plan} />
        </section>
        <section
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="腰围趋势"
        >
          <h3 className="mb-2 text-base font-extrabold">腰围趋势</h3>
          <WaistChart measurements={state.measurements} />
        </section>
      </div>

      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="近 14 天步数"
      >
        <h3 className="mb-3 text-base font-extrabold">近 14 天步数</h3>
        <StepsBars idx={idx} plan={plan} endDate={today} />
      </section>

      {hasHealthTrend && (
        <section
          className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="睡眠评分与静息心率趋势"
        >
          <h3 className="mb-3 text-base font-extrabold">睡眠评分 · 静息心率</h3>
          <HealthTrend health={health} endDate={today} />
        </section>
      )}

      {hasHrvTrend && (
        <section
          className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="HRV 趋势"
        >
          <h3 className="mb-3 text-base font-extrabold">HRV 与基线</h3>
          <HrvChart health={health} endDate={today} />
        </section>
      )}

      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="近 12 周热力图"
      >
        <h3 className="mb-3 text-base font-extrabold">训练热力图</h3>
        <Heatmap idx={idx} plan={plan} endDate={today} />
      </section>
    </div>
  );
}

/* ---------------- sleep dynamics page ----------------
   All analysis numbers come from getState's sleepAnalysis, computed
   server-side with the deterministic sleep_analyze.py definitions.
   This page only renders stored rows and those results: the interval
   ratio is labelled「睡眠区间内睡眠占比」(never sleep efficiency), the
   onset time is the device-estimated fall-asleep time (not bedtime or
   lights-out), and Garmin score / need are labelled vendor values. */

type SleepAnalysis = State["sleepAnalysis"];

function fmtDurationMin(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分`;
}

function fmtHours(h: number): string {
  return `${fmtNum(Math.round(h * 100) / 100)} 小时`;
}

const shanghaiClockFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Shanghai",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Minutes since 18:00 (Shanghai clock) for an ISO instant; wake values
    are unwrapped past 24h relative to the same night's onset. */
function anchoredFromIso(
  iso: string,
  onsetAnchored: number | null,
): number | null {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  let h = 0;
  let m = 0;
  let s = 0;
  for (const part of shanghaiClockFmt.formatToParts(dt)) {
    if (part.type === "hour") h = Number(part.value) % 24;
    else if (part.type === "minute") m = Number(part.value);
    else if (part.type === "second") s = Number(part.value);
  }
  const clock = h * 60 + m + s / 60;
  let anchored = (((clock - 18 * 60) % 1440) + 1440) % 1440;
  if (onsetAnchored != null && anchored <= onsetAnchored) anchored += 1440;
  return anchored;
}

function anchoredTickLabel(anchored: number): string {
  const clock = (((anchored + 18 * 60) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(clock / 60)).padStart(2, "0");
  const mm = String(Math.floor(clock % 60)).padStart(2, "0");
  return `${hh}:${mm}`;
}

interface StageSegment {
  label: string;
  pct: number;
  color: string;
  detail: string;
}

/** Stage-share bar (percentages of total sleep time, device estimates). */
function StageBar({
  segments,
  ariaLabel,
}: {
  segments: StageSegment[];
  ariaLabel: string;
}) {
  const shown = segments.filter((s) => s.pct > 0);
  if (shown.length === 0) return null;
  return (
    <div>
      <div
        className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--surface-2)]"
        role="img"
        aria-label={ariaLabel}
      >
        {shown.map((s) => (
          <div
            key={s.label}
            style={{ width: `${s.pct}%`, background: s.color }}
          />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-[var(--dim)]">
        {shown.map((s) => (
          <span key={s.label} className="flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ background: s.color }}
            />
            {s.label}
            <span className="num font-semibold text-[var(--text)]">
              {s.detail}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

type SleepHistoryWindow = SleepAnalysis["history"]["w28"];
type SleepDay = SleepHistoryWindow["series"][number];

/* Shared horizontal axis for every sleep-interval visual: anchored
   minutes since 18:00, displayed from 20:00 to the next day's 12:00 so
   a cross-midnight night is one unbroken span. */
const AXIS_MIN = 120; // 20:00
const AXIS_MAX = 1080; // next-day 12:00
const AXIS_TICKS = [120, 360, 600, 840, 1080]; // 20:00 / 00:00 / 04:00 / 08:00 / 12:00

function axisRatio(v: number): number {
  const clamped = Math.min(AXIS_MAX, Math.max(AXIS_MIN, v));
  return (clamped - AXIS_MIN) / (AXIS_MAX - AXIS_MIN);
}

/** Onset-to-wake timeline inside the dark nightly card. */
function NightTimeline({ onset, wake }: { onset: number; wake: number }) {
  const left = axisRatio(onset) * 100;
  const width = Math.max(1.5, axisRatio(wake) * 100 - left);
  return (
    <div aria-hidden="true">
      <div
        className="relative h-2.5 rounded-full"
        style={{ background: "var(--night-track)" }}
      >
        <div
          className="absolute top-0 h-2.5 rounded-full"
          style={{
            left: `${left}%`,
            width: `${width}%`,
            background: "var(--stage-light)",
          }}
        />
      </div>
      <div
        className="relative mt-1.5 h-4 text-[10px]"
        style={{ color: "var(--night-dim)" }}
      >
        {AXIS_TICKS.map((t) => {
          const pct = axisRatio(t) * 100;
          const shift =
            t === AXIS_MIN ? "0" : t === AXIS_MAX ? "-100%" : "-50%";
          return (
            <span
              key={t}
              className="num absolute"
              style={{ left: `${pct}%`, transform: `translateX(${shift})` }}
            >
              {anchoredTickLabel(t)}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** Per-day sleep-duration bars for one history window. Missing nights
    stay empty slots (a faint baseline tick, never a zero-height bar
    that reads as 0 hours); the dashed line is the 7h reference. */
function DurationBars({
  series,
  targetH,
}: {
  series: SleepDay[];
  targetH: number;
}) {
  const valid = series.filter((d) => d.tstH != null);
  if (valid.length === 0) {
    return <p className="py-4 text-sm text-[var(--dim)]">该窗口暂无有效睡眠记录。</p>;
  }
  const W = 340;
  const H = 118;
  const MT = 16;
  const MB = 18;
  const ML = 4;
  const MR = 4;
  const yMax = 10;
  const plotH = H - MT - MB;
  const plotW = W - ML - MR;
  const slot = plotW / Math.max(1, series.length);
  const barW = Math.max(2, slot * 0.62);
  const yOf = (h: number) => MT + (1 - h / yMax) * plotH;
  const first = series[0];
  const last = series[series.length - 1];
  const labelOf = (date: string) => {
    const d = new Date(`${date}T00:00:00`);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full"
      role="img"
      aria-label={`逐日睡眠时长，共 ${valid.length} 个有效夜，虚线为 ${targetH} 小时参考目标`}
    >
      <line
        x1={ML}
        x2={W - MR}
        y1={yOf(targetH)}
        y2={yOf(targetH)}
        stroke="var(--dim)"
        strokeDasharray="4 3"
        strokeWidth="1"
      />
      <text
        x={W - MR}
        y={yOf(targetH) - 4}
        textAnchor="end"
        fontSize="9"
        fill="var(--dim)"
      >
        参考目标 {targetH} 小时
      </text>
      {series.map((d, i) => {
        const cx = ML + slot * i + slot / 2;
        if (d.tstH == null) {
          return (
            <line
              key={d.date}
              x1={cx - barW / 2}
              x2={cx + barW / 2}
              y1={yOf(0)}
              y2={yOf(0)}
              stroke="var(--border)"
              strokeWidth="2"
            />
          );
        }
        return (
          <rect
            key={d.date}
            x={cx - barW / 2}
            y={yOf(d.tstH)}
            width={barW}
            height={Math.max(1.5, yOf(0) - yOf(d.tstH))}
            rx="1.5"
            fill={d.tstH >= targetH ? "var(--stage-light)" : "var(--stage-awake)"}
          >
            <title>{`${labelOf(d.date)} 睡眠 ${d.tstH} 小时`}</title>
          </rect>
        );
      })}
      {first && (
        <text x={ML} y={H - 4} fontSize="9" fill="var(--dim)">
          {labelOf(first.date)}
        </text>
      )}
      {last && (
        <text x={W - MR} y={H - 4} textAnchor="end" fontSize="9" fill="var(--dim)">
          {labelOf(last.date)}
        </text>
      )}
    </svg>
  );
}

/** One horizontal sleep-interval bar per night on the 18:00-anchored
    axis: onset and wake read directly off the bar, cross-midnight is
    continuous, and a night without timestamps is an empty labelled
    row — never a zero-length bar. */
function IntervalBars({ series }: { series: SleepDay[] }) {
  const days = series.length;
  const rowH = days <= 7 ? 24 : days <= 28 ? 14 : 10;
  const W = 340;
  const ML = 34;
  const MR = 6;
  const MT = 16;
  const MB = 4;
  const H = MT + days * rowH + MB;
  const plotW = W - ML - MR;
  const xOf = (v: number) => ML + axisRatio(v) * plotW;
  const labelOf = (date: string) => {
    const d = new Date(`${date}T00:00:00`);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const showLabel = (i: number) =>
    days <= 28 || i % 5 === 0 || i === days - 1;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full"
      role="img"
      aria-label={`每晚睡眠区间条，共 ${days} 天，横轴为 20:00 至次日 12:00`}
    >
      {AXIS_TICKS.map((t) => (
        <g key={t}>
          <line
            x1={xOf(t)}
            x2={xOf(t)}
            y1={MT - 2}
            y2={H - MB}
            stroke="var(--border)"
            strokeDasharray="2 3"
          />
          <text
            x={xOf(t)}
            y={MT - 6}
            textAnchor={
              t === AXIS_MIN ? "start" : t === AXIS_MAX ? "end" : "middle"
            }
            fontSize="8.5"
            fill="var(--dim)"
          >
            {anchoredTickLabel(t)}
          </text>
        </g>
      ))}
      {series.map((d, i) => {
        const cy = MT + i * rowH + rowH / 2;
        return (
          <g key={d.date}>
            {showLabel(i) && (
              <text
                x={ML - 4}
                y={cy + 3}
                textAnchor="end"
                fontSize="8.5"
                fill="var(--dim)"
              >
                {labelOf(d.date)}
              </text>
            )}
            {d.onsetAnchoredMin != null && d.wakeAnchoredMin != null ? (
              <rect
                x={xOf(d.onsetAnchoredMin)}
                y={cy - rowH * 0.28}
                width={Math.max(
                  2,
                  xOf(d.wakeAnchoredMin) - xOf(d.onsetAnchoredMin),
                )}
                height={rowH * 0.56}
                rx={Math.min(3, rowH * 0.28)}
                fill="var(--stage-deep)"
                opacity="0.88"
              >
                <title>{`${labelOf(d.date)} 入睡 ${anchoredTickLabel(d.onsetAnchoredMin)} · 醒来 ${anchoredTickLabel(d.wakeAnchoredMin)}`}</title>
              </rect>
            ) : (
              <text x={ML + 4} y={cy + 3} fontSize="8.5" fill="var(--dim)">
                无数据
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** One small trend chart; each metric gets its own chart and its own
    y-axis — different units never share an axis. */
function MiniTrend({
  title,
  points,
  color,
  format,
}: {
  title: string;
  points: { label: string; value: number }[];
  color: string;
  format: (v: number) => string;
}) {
  return (
    <div>
      <p className="mb-1 text-sm font-bold">{title}</p>
      {points.length < 2 ? (
        <p className="py-4 text-sm text-[var(--dim)]">数据不足，暂不画趋势。</p>
      ) : (
        <ResponsiveContainer width="100%" height={120}>
          <LineChart data={points} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: "var(--dim)" }}
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
              interval="preserveStartEnd"
            />
            <YAxis
              domain={["auto", "auto"]}
              tick={{ fontSize: 11, fill: "var(--dim)" }}
              tickLine={false}
              axisLine={false}
              width={34}
            />
            <Tooltip
              contentStyle={tooltipStyle}
              formatter={(value: number) => [format(value), title]}
            />
            <Line
              type="monotone"
              dataKey="value"
              stroke={color}
              strokeWidth={2.5}
              dot={{ r: 2.5, fill: color }}
              connectNulls
            />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

/** Small metric tile used by both sleep regions; `big` raises the
    value size for the one or two numbers that carry a section. */
function MetricTile({
  label,
  value,
  sub,
  big,
}: {
  label: string;
  value: string;
  sub?: string;
  big?: boolean;
}) {
  return (
    <div className="rounded-[var(--radius)] bg-[var(--surface-2)] px-3 py-2.5">
      <p className="text-xs font-medium text-[var(--dim)]">{label}</p>
      <p
        className={`num mt-0.5 font-extrabold leading-tight ${
          big ? "text-2xl" : "text-lg"
        }`}
      >
        {value}
      </p>
      {sub && <p className="mt-0.5 text-xs text-[var(--dim)]">{sub}</p>}
    </div>
  );
}

const generatedAtFmt = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function fmtGeneratedAt(iso: string): string {
  const dt = new Date(iso);
  return Number.isNaN(dt.getTime()) ? "—" : generatedAtFmt.format(dt);
}

type SleepRange = 7 | 28 | 60;

function SleepPage({ state }: { state: State }) {
  const analysis = state.sleepAnalysis;
  const health = state.health;

  /* --- daily region state: only dates that have a health row are
     selectable; the default is the latest valid night. --- */
  const healthDates = useMemo(
    () => health.map((h) => h.date).sort().reverse(),
    [health],
  );
  const [selDate, setSelDate] = useState<string>(
    () => analysis.latestDate ?? healthDates[0] ?? "",
  );
  const rowByDate = useMemo(
    () => new Map(health.map((h) => [h.date, h])),
    [health],
  );
  const row = selDate ? rowByDate.get(selDate) : undefined;
  const nightValid =
    row != null && row.sleepSec != null && row.sleepSec > 0;
  const onsetA = row?.sleepStartIso
    ? anchoredFromIso(row.sleepStartIso, null)
    : null;
  const wakeA = row?.sleepEndIso
    ? anchoredFromIso(row.sleepEndIso, onsetA)
    : null;
  const onsetClock = onsetA != null ? anchoredTickLabel(onsetA) : null;
  const wakeClock = wakeA != null ? anchoredTickLabel(wakeA) : null;
  let intervalRatio: number | null = null;
  if (row?.sleepStartIso && row?.sleepEndIso && row.sleepSec) {
    const ivSec =
      (new Date(row.sleepEndIso).getTime() -
        new Date(row.sleepStartIso).getTime()) /
      1000;
    if (ivSec > 0 && row.sleepSec <= ivSec + 300) {
      intervalRatio = Math.round((row.sleepSec / ivSec) * 1000) / 10;
    }
  }
  const dailySummary =
    analysis.dailySummaries.find((s) => s.date === selDate) ?? null;

  const dailySegments: StageSegment[] = useMemo(() => {
    if (!row || !nightValid) return [];
    const parts = [
      { label: "深睡", sec: row.deepSec, color: STAGE_COLORS.deep },
      { label: "浅睡", sec: row.lightSec, color: STAGE_COLORS.light },
      { label: "快速眼动", sec: row.remSec, color: STAGE_COLORS.rem },
      { label: "清醒", sec: row.awakeSec, color: STAGE_COLORS.awake },
    ].filter(
      (p): p is { label: string; sec: number; color: string } =>
        p.sec != null && p.sec > 0,
    );
    const total = parts.reduce((s, p) => s + p.sec, 0);
    if (total === 0) return [];
    return parts.map((p) => {
      const pct = (p.sec / total) * 100;
      return {
        label: p.label,
        pct,
        color: p.color,
        detail: `${fmtMin(p.sec)} · ${Math.round(pct * 10) / 10}%`,
      };
    });
  }, [row, nightValid]);

  /* --- history region state: window switch is independent of the
     daily date selection. --- */
  const [range, setRange] = useState<SleepRange>(28);
  const [showTrends, setShowTrends] = useState(false);
  const [showDetail, setShowDetail] = useState(false);
  const win =
    range === 7
      ? analysis.history.w7
      : range === 28
        ? analysis.history.w28
        : analysis.history.w60;
  const suf = win.sufficiency;
  const reg = win.regularity;
  const metNights = suf.validNights - suf.nightsBelowTarget;
  const metPct =
    suf.pctNightsBelowTarget != null
      ? Math.round((100 - suf.pctNightsBelowTarget) * 10) / 10
      : null;
  const midDiff = reg.weekendMinusWeekdayMidpointMin;

  const trendPoints = useMemo(() => {
    const build = (
      pick: (d: SleepDay) => number | null,
    ): { label: string; value: number }[] =>
      win.series
        .map((d) => {
          const v = pick(d);
          if (v == null) return null;
          const dt = new Date(`${d.date}T00:00:00`);
          return { label: `${dt.getMonth() + 1}/${dt.getDate()}`, value: v };
        })
        .filter((p): p is { label: string; value: number } => p != null);
    return {
      duration: build((d) => d.tstH),
      hrv: build((d) => d.hrvMs),
      rhr: build((d) => d.restingHr),
    };
  }, [win]);

  const avgSegments: StageSegment[] =
    win.stageAvg.deepPct != null &&
    win.stageAvg.lightPct != null &&
    win.stageAvg.remPct != null
      ? [
          {
            label: "深睡",
            pct: win.stageAvg.deepPct,
            color: STAGE_COLORS.deep,
            detail: `平均 ${win.stageAvg.deepPct}%`,
          },
          {
            label: "浅睡",
            pct: win.stageAvg.lightPct,
            color: STAGE_COLORS.light,
            detail: `平均 ${win.stageAvg.lightPct}%`,
          },
          {
            label: "快速眼动",
            pct: win.stageAvg.remPct,
            color: STAGE_COLORS.rem,
            detail: `平均 ${win.stageAvg.remPct}%`,
          },
        ]
      : [];

  if (health.length === 0) {
    return (
      <div className="mt-5">
        <section
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
          aria-label="睡眠动态"
        >
          <h2 className="text-base font-extrabold">睡眠动态</h2>
          <p className="mt-2 text-sm text-[var(--dim)]">
            还没有睡眠数据。佩戴手表睡觉并同步佳明后，这里会显示每日睡眠与历史睡眠分析。
          </p>
        </section>
      </div>
    );
  }

  const gapMin =
    row?.sleepSec != null ? Math.round(7 * 60 - row.sleepSec / 60) : null;

  return (
    <div className="mt-5">
      {/* ================= 每日睡眠 ================= */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold">每日睡眠</h2>
        <label className="flex items-center gap-2 text-sm text-[var(--dim)]">
          <span className="sr-only">选择日期</span>
          <select
            aria-label="选择要查看的日期"
            value={selDate}
            onChange={(e) => setSelDate(e.target.value)}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm font-semibold text-[var(--text)]"
          >
            {healthDates.map((d) => (
              <option key={d} value={d}>
                {formatDateLabel(d)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* ① 主卡片（深色） */}
      <section
        className="mt-3 rounded-[var(--radius)] p-4"
        style={{ background: "var(--night-bg)", color: "var(--night-text)" }}
        aria-label="单晚睡眠主卡片"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-base font-extrabold">
            {selDate === analysis.latestDate ? "最近一晚" : "这一晚"}
            <span
              className="ml-2 text-sm font-medium"
              style={{ color: "var(--night-dim)" }}
            >
              {selDate ? `${formatDateLabel(selDate)}醒来` : ""}
            </span>
          </h3>
          {row?.sleepScore != null && nightValid && (
            <span
              className="rounded-full px-2.5 py-1 text-xs font-semibold"
              style={{
                background: "var(--night-surface)",
                color: "var(--night-text)",
              }}
            >
              睡眠评分 <span className="num">{row.sleepScore}</span> 分 ·
              厂商口径
            </span>
          )}
        </div>
        {nightValid && row ? (
          <>
            <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="num text-5xl font-extrabold leading-none">
                {fmtSleep(row.sleepSec ?? 0)}
              </p>
              {gapMin != null &&
                (gapMin > 0 ? (
                  <p className="text-sm" style={{ color: "var(--night-dim)" }}>
                    比 7 小时参考目标少{" "}
                    <span className="num font-bold" style={{ color: "var(--night-text)" }}>
                      {fmtDurationMin(gapMin)}
                    </span>
                  </p>
                ) : gapMin < 0 ? (
                  <p className="text-sm" style={{ color: "var(--night-dim)" }}>
                    比 7 小时参考目标多{" "}
                    <span className="num font-bold" style={{ color: "var(--night-text)" }}>
                      {fmtDurationMin(-gapMin)}
                    </span>
                  </p>
                ) : (
                  <p className="text-sm" style={{ color: "var(--night-dim)" }}>
                    正好达到 7 小时参考目标
                  </p>
                ))}
            </div>
            <div className="mt-4 flex items-center gap-6 text-sm">
              <span>
                <span style={{ color: "var(--night-dim)" }}>
                  入睡（设备估计）{" "}
                </span>
                <span className="num font-bold">{onsetClock ?? "—"}</span>
              </span>
              <span>
                <span style={{ color: "var(--night-dim)" }}>醒来 </span>
                <span className="num font-bold">{wakeClock ?? "—"}</span>
              </span>
            </div>
            {onsetA != null && wakeA != null && (
              <div className="mt-3">
                <NightTimeline onset={onsetA} wake={wakeA} />
              </div>
            )}
          </>
        ) : (
          <p className="mt-3 text-sm" style={{ color: "var(--night-dim)" }}>
            该晚无睡眠数据：这一天有健康记录，但没有有效睡眠记录，不按 0
            小时计算。
          </p>
        )}
      </section>

      {nightValid && row && (
        <>
          {/* ② 每日关键指标 */}
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MetricTile
              label="睡眠区间内睡眠占比"
              value={intervalRatio != null ? `${intervalRatio}%` : "—"}
              sub="实际睡眠 ÷ 入睡至醒来区间"
            />
            <MetricTile
              label="清醒"
              value={row.awakeSec != null ? fmtMin(row.awakeSec) : "—"}
              sub={
                row.awakeCount != null
                  ? `${row.awakeCount} 次 · 厂商计数`
                  : "区间内设备识别的清醒"
              }
            />
            <MetricTile
              label="整夜身体电量变化"
              value={
                row.bbChargeOvernight != null
                  ? `${row.bbChargeOvernight > 0 ? "+" : ""}${row.bbChargeOvernight}`
                  : "—"
              }
              sub="Garmin 厂商值"
            />
            <MetricTile
              label="动态睡眠需求（厂商口径）"
              value={
                row.sleepNeedMin != null
                  ? fmtDurationMin(row.sleepNeedMin)
                  : "—"
              }
              sub="Garmin 厂商需求，与 7 小时参考目标分开"
            />
          </div>

          {/* ③ 每日睡眠结构 */}
          <section
            className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
            aria-label="每日睡眠结构"
          >
            <h3 className="mb-3 text-base font-extrabold">睡眠结构</h3>
            {dailySegments.length > 0 ? (
              <StageBar
                segments={dailySegments}
                ariaLabel="这一晚睡眠分期构成（设备估计）"
              />
            ) : (
              <p className="text-sm text-[var(--dim)]">这一晚没有分期数据。</p>
            )}
            <p className="mt-3 text-xs text-[var(--dim)]">
              分期为消费级设备估计，不是医学测量；只看多晚趋势，不取单晚绝对值。
            </p>
          </section>
        </>
      )}

      {/* ④ 每日睡眠分析 */}
      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="每日睡眠分析"
      >
        <h3 className="mb-2 text-base font-extrabold">每日分析</h3>
        {dailySummary ? (
          <>
            {dailySummary.safetyNote && (
              <div
                className="mb-3 rounded-[var(--radius)] border px-3 py-2.5 text-sm leading-relaxed"
                style={{
                  borderColor: "var(--accent)",
                  background:
                    "color-mix(in srgb, var(--accent) 8%, var(--surface))",
                }}
                role="alert"
              >
                <span className="font-bold">需要注意：</span>
                {dailySummary.safetyNote}
              </div>
            )}
            <p className="text-sm leading-relaxed">{dailySummary.summary}</p>
          </>
        ) : (
          <p className="text-sm text-[var(--dim)]">
            {nightValid
              ? "这一晚的分析尚未生成。"
              : "该晚无睡眠数据，暂无分析。"}
          </p>
        )}
        <p className="mt-3 text-xs text-[var(--dim)]">
          数据日期 {selDate || "—"} · 分析更新于{" "}
          {fmtGeneratedAt(analysis.generatedAt)} · 计算版本 {analysis.version}
        </p>
      </section>

      {/* ================= 历史睡眠 ================= */}
      <div className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t-2 border-[var(--border)] pt-5">
        <h2 className="text-lg font-extrabold">历史睡眠</h2>
        <div
          className="flex overflow-hidden rounded-[var(--radius)] border border-[var(--border)]"
          role="group"
          aria-label="历史时间范围"
        >
          {([7, 28, 60] as SleepRange[]).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
              className={`px-3 py-1.5 text-sm font-semibold ${
                range === r
                  ? "bg-[var(--text)] text-[var(--bg)]"
                  : "bg-[var(--surface)] text-[var(--dim)]"
              }`}
            >
              {r} 日
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        {win.windowStart && win.windowEnd
          ? `${win.windowStart} 至 ${win.windowEnd} · 以最近一个有效夜为终点`
          : "暂无有效睡眠记录"}
      </p>

      {/* ① 历史概览 */}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <MetricTile
          label="平均睡眠时长"
          value={suf.meanTstH != null ? fmtHours(suf.meanTstH) : "—"}
          sub={`有效样本 ${suf.validNights} / ${range} 晚`}
          big
        />
        <MetricTile
          label="充足睡眠比例"
          value={metPct != null ? `${metPct}%` : "—"}
          sub={`达标 ${metNights} / ${suf.validNights} 晚（≥ 7 小时）`}
          big
        />
        <MetricTile
          label="累计不足量"
          value={fmtHours(suf.cumulativeShortfallH)}
          sub="逐夜缺口之和，不能按 1:1 补回"
        />
        <MetricTile
          label="平均入睡（设备估计）"
          value={reg.sufficient ? (reg.onsetMeanClock ?? "—") : "样本不足"}
          sub={
            reg.sufficient && reg.onsetSdMin != null
              ? `标准差约 ${reg.onsetSdMin} 分钟`
              : `带时间戳 ${reg.timedNights} 晚`
          }
        />
        <MetricTile
          label="平均醒来"
          value={reg.sufficient ? (reg.wakeMeanClock ?? "—") : "样本不足"}
          sub={
            reg.sufficient && reg.wakeSdMin != null
              ? `标准差约 ${reg.wakeSdMin} 分钟`
              : `带时间戳 ${reg.timedNights} 晚`
          }
        />
        <MetricTile
          label="睡眠中点平均"
          value={reg.sufficient ? (reg.midpointMeanClock ?? "—") : "样本不足"}
          sub={
            midDiff != null
              ? `周末比工作日${midDiff >= 0 ? "晚" : "早"} ${Math.abs(midDiff)} 分钟`
              : "周末与工作日差异暂不计算"
          }
        />
      </div>

      {/* ② 睡眠时长趋势 */}
      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="睡眠时长趋势"
      >
        <h3 className="mb-2 text-base font-extrabold">
          逐日睡眠时长
          <span className="ml-2 text-xs font-medium text-[var(--dim)]">
            浅色为空缺夜，不计入统计
          </span>
        </h3>
        <DurationBars series={win.series} targetH={suf.targetH} />
      </section>

      {/* ③ 作息规律 */}
      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="作息规律"
      >
        <h3 className="mb-2 text-base font-extrabold">作息规律</h3>
        {win.series.some((d) => d.onsetAnchoredMin != null) ? (
          <IntervalBars series={win.series} />
        ) : (
          <p className="py-3 text-sm text-[var(--dim)]">
            该窗口没有带入睡与醒来时间戳的夜晚。
          </p>
        )}
        {reg.sufficient ? (
          <p className="mt-2 text-sm text-[var(--dim)]">
            入睡平均 <span className="num font-bold text-[var(--text)]">{reg.onsetMeanClock}</span>
            （标准差约 {reg.onsetSdMin ?? "—"} 分钟） · 醒来平均{" "}
            <span className="num font-bold text-[var(--text)]">{reg.wakeMeanClock}</span>
            （标准差约 {reg.wakeSdMin ?? "—"} 分钟） · 中点平均{" "}
            <span className="num font-bold text-[var(--text)]">{reg.midpointMeanClock}</span>
          </p>
        ) : (
          <p className="mt-2 text-sm text-[var(--dim)]">
            带完整入睡与醒来时间戳的有效夜为 {reg.timedNights} 晚，未达到{" "}
            {reg.minNightsRequired} 晚的规律性总结下限，暂不给出平均与波动。
          </p>
        )}
        <p className="mt-1 text-sm">
          {midDiff != null ? (
            <>
              周末睡眠中点比工作日{midDiff >= 0 ? "晚" : "早"}{" "}
              <span className="num font-bold">{Math.abs(midDiff)} 分钟</span>
              <span className="text-[var(--dim)]">
                （工作日 {reg.weekdayNights} 晚 · 周末 {reg.weekendNights}{" "}
                晚，仅为描述性差异）
              </span>
            </>
          ) : (
            <span className="text-[var(--dim)]">
              工作日与周末中点差暂不计算：工作日 {reg.weekdayNights} 晚 ·
              周末 {reg.weekendNights} 晚，样本不足。
            </span>
          )}
        </p>
      </section>

      {/* ④ 历史睡眠结构 */}
      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="历史睡眠结构"
      >
        <h3 className="mb-3 text-base font-extrabold">
          睡眠结构（{range} 日平均）
          {win.stageAvg.nights > 0 && (
            <span className="ml-2 text-xs font-medium text-[var(--dim)]">
              {win.stageAvg.nights} 晚
            </span>
          )}
        </h3>
        {avgSegments.length > 0 ? (
          <StageBar
            segments={avgSegments}
            ariaLabel={`${range} 日平均睡眠分期占比（设备估计）`}
          />
        ) : (
          <p className="text-sm text-[var(--dim)]">该窗口没有足够的分期数据。</p>
        )}
      </section>

      {/* ⑤ 联合趋势（默认折叠） */}
      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="联合趋势"
      >
        <button
          type="button"
          aria-expanded={showTrends}
          onClick={() => setShowTrends((v) => !v)}
          className="flex w-full items-center justify-between text-left"
        >
          <span className="text-base font-extrabold">
            联合趋势
            <span className="ml-2 text-xs font-medium text-[var(--dim)]">
              睡眠时长 · HRV · 静息心率，各自独立纵轴
            </span>
          </span>
          <span className="text-sm font-semibold text-[var(--dim)]">
            {showTrends ? "收起" : "展开"}
          </span>
        </button>
        {showTrends && (
          <div className="mt-3 grid gap-4 lg:grid-cols-3">
            <MiniTrend
              title="睡眠时长"
              points={trendPoints.duration}
              color="var(--stage-deep)"
              format={(v) => `${v} 小时`}
            />
            <MiniTrend
              title="HRV（昨夜）"
              points={trendPoints.hrv}
              color="var(--stage-rem)"
              format={(v) => `${v} ms`}
            />
            <MiniTrend
              title="静息心率"
              points={trendPoints.rhr}
              color="var(--accent)"
              format={(v) => `${v} bpm`}
            />
          </div>
        )}
      </section>

      {/* ⑥ 历史睡眠分析 */}
      <section
        className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-label="历史睡眠分析"
      >
        <h3 className="mb-3 text-base font-extrabold">历史分析</h3>
        {analysis.conclusions.length > 0 ? (
          <div className="space-y-3">
            <div>
              <p className="text-xs font-bold text-[var(--dim)]">核心结论</p>
              <p className="mt-1 text-sm leading-relaxed">
                {analysis.conclusions[0]}
              </p>
            </div>
            {analysis.conclusions.length > 1 && (
              <div>
                <p className="text-xs font-bold text-[var(--dim)]">主要问题与观察</p>
                <div className="mt-1 space-y-1.5">
                  {analysis.conclusions.slice(1).map((c, i) => (
                    <p key={i} className="text-sm leading-relaxed">
                      {c}
                    </p>
                  ))}
                </div>
              </div>
            )}
            <div>
              <p className="text-xs font-bold text-[var(--dim)]">下一阶段改善建议</p>
              <p className="mt-1 text-sm leading-relaxed">
                继续执行既定改善措施：入睡时间分阶段提前（当前阶段
                0:30 前入睡），23:30
                后手机不带上床；每周复盘时同时看睡眠时长、入睡时间与主观精神状态三项，不只盯单一数字。
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-[var(--dim)]">历史分析尚未生成。</p>
        )}
        <button
          type="button"
          aria-expanded={showDetail}
          onClick={() => setShowDetail((v) => !v)}
          className="mt-4 text-sm font-semibold text-[var(--dim)]"
        >
          {showDetail ? "收起详细依据" : "展开详细依据（窗口对比 · 数据质量 · 测量局限）"}
        </button>
        {showDetail && (
          <div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3">
            <div>
              <p className="text-xs font-bold text-[var(--dim)]">窗口对比（充足性）</p>
              <div className="mt-1.5 space-y-1 text-sm">
                {([analysis.history.w7, analysis.history.w28, analysis.history.w60] as const).map(
                  (w) => (
                    <p key={w.windowDays}>
                      近 {w.windowDays} 天：平均{" "}
                      {w.sufficiency.meanTstH != null
                        ? fmtHours(w.sufficiency.meanTstH)
                        : "—"}
                      {" · "}达标{" "}
                      {w.sufficiency.pctNightsBelowTarget != null
                        ? `${Math.round((100 - w.sufficiency.pctNightsBelowTarget) * 10) / 10}%`
                        : "—"}
                      {" · "}累计不足 {fmtHours(w.sufficiency.cumulativeShortfallH)}
                      {" · "}有效 {w.sufficiency.validNights} 晚
                    </p>
                  ),
                )}
              </div>
            </div>
            <div>
              <p className="text-xs font-bold text-[var(--dim)]">数据质量</p>
              <p className="mt-1 text-sm leading-relaxed">
                全部记录共 {analysis.validNights} 个有效夜；当前窗口有效{" "}
                {suf.validNights} 晚，其中带完整入睡与醒来时间戳{" "}
                {reg.timedNights} 晚。缺失夜晚不计入任何比例与累计量，也不按
                0 小时处理。
              </p>
            </div>
            <div>
              <p className="text-xs font-bold text-[var(--dim)]">测量局限</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-xs leading-relaxed text-[var(--dim)]">
                {analysis.validityNotes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
        <p className="mt-3 text-xs text-[var(--dim)]">
          结论基于近 28 天窗口 · 数据截至 {analysis.latestDate ?? "—"} ·
          更新于 {fmtGeneratedAt(analysis.generatedAt)} · 计算版本{" "}
          {analysis.version}
        </p>
      </section>
    </div>
  );
}

/* ---------------- app ---------------- */

export function App() {
  const state = useQuery({
    queryKey: ["fitness"],
    queryFn: () => api.getState({}),
  });
  const [view, setView] = useState<"today" | "record" | "trends" | "sleep">("today");
  const stats = useStats(state.data);
  const plan = stats.plan;

  const latestW = stats.latestWeight?.weightKg ?? null;
  const latestRounded =
    latestW != null ? Math.round(latestW * 10) / 10 : null;
  const target = plan?.targetWeightKg ?? null;
  const delta =
    latestRounded != null && target != null
      ? Math.round((latestRounded - target) * 10) / 10
      : null;
  const waistDelta =
    stats.latestWaist?.waistCm != null && stats.firstWaist?.waistCm != null
      ? stats.latestWaist.waistCm - stats.firstWaist.waistCm
      : null;
  const week = planWeekOf(stats.today, plan);
  const todaySteps = stats.dayIndex?.stepsOfDate(stats.today) ?? null;
  const todayGoal = stepGoalOf(stats.today, plan);
  const weekTarget = plan?.weeklyTrainingDays ?? 5;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-10">
        {/* hero stats */}
        <section className="pt-5" aria-label="当前状态">
          <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
            <div>
              <p className="text-xs font-medium text-[var(--dim)]">当前体重</p>
              <p className="num text-5xl font-extrabold leading-none">
                {latestRounded != null ? fmtNum(latestRounded) : "—"}
                <span className="ml-1 text-lg font-bold text-[var(--dim)]">kg</span>
              </p>
              <p className="mt-1 text-sm">
                {delta == null || target == null ? (
                  <span className="text-[var(--dim)]">还没有体重记录</span>
                ) : delta > 0 ? (
                  <>
                    距 {target} kg 还差{" "}
                    <span className="num font-bold text-[var(--accent)]">
                      {fmtNum(delta)} kg
                    </span>
                  </>
                ) : (
                  <span className="font-bold text-[var(--teal)]">
                    已进入 {target} kg 以内
                  </span>
                )}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-[var(--dim)]">7 日平均</p>
              <p className="num text-2xl font-extrabold leading-tight">
                {stats.avg7 != null ? `${fmtNum(stats.avg7)} kg` : "—"}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-[var(--dim)]">腰围</p>
              <p className="num text-2xl font-extrabold leading-tight">
                {stats.latestWaist?.waistCm != null
                  ? `${fmtNum(stats.latestWaist.waistCm)} cm`
                  : "—"}
              </p>
              {waistDelta != null && waistDelta !== 0 && (
                <p className="text-xs text-[var(--dim)]">
                  较首次 {waistDelta > 0 ? "+" : ""}
                  {fmtNum(waistDelta)} cm
                </p>
              )}
            </div>
            <div>
              <p className="text-xs font-medium text-[var(--dim)]">本周训练</p>
              <p className="num text-2xl font-extrabold leading-tight">
                {stats.weekTrainDays}
                <span className="text-base font-bold text-[var(--dim)]">
                  {" "}
                  / {weekTarget} 天
                </span>
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs text-[var(--dim)]">
            {week != null && plan
              ? `减脂计划第 ${week} 周（共 ${plan.totalWeeks} 周） · 步数达标 ${stats.weekStepGoalDays} 天（完整日）`
              : plan
                ? `减脂计划 ${formatDateLabel(plan.planStart)} 开始`
                : ""}
            {todaySteps != null &&
              ` · 今日步数 ${todaySteps} / ${todayGoal}（进行中）`}
          </p>
        </section>

        {/* view switch */}
        <div
          className="mt-4 grid grid-cols-4 gap-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-1"
          role="group"
          aria-label="页面切换"
        >
          {(
            [
              { key: "today", label: "今日" },
              { key: "record", label: "记录" },
              { key: "trends", label: "趋势" },
              { key: "sleep", label: "睡眠" },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={view === t.key}
              onClick={() => setView(t.key)}
              className={`h-10 rounded-[calc(var(--radius)-3px)] text-sm font-bold ${
                view === t.key
                  ? "bg-[var(--surface)] text-[var(--text)] shadow-sm"
                  : "text-[var(--dim)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {state.isPending && (
          <p className="py-10 text-center text-sm text-[var(--dim)]">加载中…</p>
        )}
        {state.error && (
          <p role="alert" className="py-10 text-center text-sm text-[var(--accent)]">
            数据加载失败，检查网络后重新打开。
          </p>
        )}

        {state.data && view === "today" && (
          <TodayPage
            state={state.data}
            stats={stats}
            goRecord={() => setView("record")}
          />
        )}
        {state.data && view === "record" && (
          <RecordPage state={state.data} stats={stats} />
        )}
        {state.data && view === "trends" && (
          <TrendsPage state={state.data} stats={stats} />
        )}
        {state.data && view === "sleep" && <SleepPage state={state.data} />}
      </main>
    </div>
  );
}
