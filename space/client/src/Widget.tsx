import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { widgetId, widgetSize } from "./spaceTarget";
import { fmtNum, stepGoalOf, todayStr } from "./lib";

export function Widget() {
  const size = widgetSize ?? "small";
  const state = useQuery({
    queryKey: ["fitness"],
    queryFn: () => api.getState({}),
  });

  const today = todayStr();
  const data = state.data;
  const plan = data?.planParams ?? null;
  const checkins = data?.checkins ?? [];
  const measurements = data?.measurements ?? [];
  const sets = data?.exerciseSets ?? [];
  const byDate = new Map(checkins.map((c) => [c.date, c]));
  const todayCheckin = byDate.get(today) ?? null;
  const todaySessions = new Set(
    sets.filter((s) => s.date === today).map((s) => s.sessionId),
  ).size;
  // Steps sync automatically from Garmin; a steps value stored on an older
  // check-in is the fallback. Today's count is still accumulating.
  const todaySteps =
    (data?.health ?? []).find((h) => h.date === today)?.garminSteps ??
    todayCheckin?.steps ??
    null;
  const weights = measurements.filter((m) => m.weightKg != null);
  const latestRaw = weights[weights.length - 1]?.weightKg ?? null;
  const latestW = latestRaw != null ? Math.round(latestRaw * 10) / 10 : null;
  const target = plan?.targetWeightKg ?? null;
  const delta =
    latestW != null && target != null
      ? Math.round((latestW - target) * 10) / 10
      : null;

  const latestAdvice = data?.adviceLog[data.adviceLog.length - 1] ?? null;
  const adviceLine = latestAdvice ? latestAdvice.display.title : "";

  const trained = todaySessions > 0 || (todayCheckin != null && todayCheckin.kind !== "休息");
  const statusText = state.isPending
    ? "加载中…"
    : todaySessions > 0
      ? `今日已练 · ${todaySessions} 场`
      : todayCheckin == null
        ? "今日未记录"
        : todayCheckin.kind === "休息"
          ? "今日休息"
          : `今日已练 · ${todayCheckin.kind}`;

  return (
    <div
      className="flex h-screen w-screen flex-col justify-between bg-[var(--bg)] p-4 text-[var(--text)]"
      data-widget={widgetId ?? "default"}
      data-widget-size={size}
    >
      <div>
        <p
          className={`text-base font-extrabold ${
            trained ? "text-[var(--accent)]" : "text-[var(--text)]"
          }`}
        >
          {statusText}
        </p>
        {size !== "small" && adviceLine && (
          <p className="mt-1 line-clamp-2 text-xs leading-snug text-[var(--dim)]">
            教练建议：{adviceLine}
          </p>
        )}
        {todaySteps != null && (
          <p className="num mt-1 text-xs text-[var(--dim)]">
            今日步数 {todaySteps.toLocaleString("zh-CN")} /{" "}
            {stepGoalOf(today, plan).toLocaleString("zh-CN")}（进行中）
          </p>
        )}
      </div>

      <div>
        <p className="text-xs font-medium text-[var(--dim)]">当前体重</p>
        <p className="num text-4xl font-extrabold leading-tight">
          {latestW != null ? fmtNum(latestW) : "—"}
          <span className="ml-1 text-sm font-bold text-[var(--dim)]">kg</span>
        </p>
        <p className="text-xs text-[var(--dim)]">
          {delta == null || target == null
            ? "暂无记录"
            : delta > 0
              ? `距 ${target} kg 还差 ${fmtNum(delta)} kg`
              : `已进入 ${target} kg 以内`}
        </p>
      </div>
    </div>
  );
}
