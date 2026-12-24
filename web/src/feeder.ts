// 給餌器の状態の型と、表示用の計算。DOM に依存しない。形式は docs/03-commands.md
export type Mode = "off" | "times" | "interval";

export interface Schedule {
  mode: Mode;
  times: string[];
  everyMin: number;
}

export interface HistoryEntry {
  /** UTC の秒。時刻が合う前の記録は 0 */
  at: number;
  by: string;
}

export interface FeederState {
  schedule: Schedule;
  history: HistoryEntry[];
  next: number | undefined;
  moving: boolean;
  clock: boolean;
}

export const MAX_TIMES = 10;
export const MAX_EVERY_MIN = 7 * 24 * 60;
/** 直前の給餌からこの秒数以内なら、手動の給餌の前に確認する */
export const RECENT_SEC = 60 * 60;

// 給餌器の予定は日本時間で動くため、見る人の時間帯によらず日本時間で表示する
const JST_OFFSET_SEC = 9 * 3600;
const DAY_SEC = 86_400;
const DEFAULTS = { times: ["08:00"], everyMin: 480 };

export function readState(raw: Record<string, unknown>): FeederState {
  const schedule = (raw.schedule ?? {}) as Partial<Schedule>;
  return {
    schedule: {
      mode: schedule.mode ?? "off",
      times: schedule.times ?? DEFAULTS.times,
      everyMin: schedule.everyMin ?? DEFAULTS.everyMin,
    },
    history: (raw.history ?? []) as HistoryEntry[],
    next: raw.next as number | undefined,
    moving: raw.moving === true,
    clock: raw.clock === true,
  };
}

/** 給餌器に送る形にする。誤りがあれば、直し方を伝える文を返す */
export function toCommand(draft: Schedule): { args: object } | { error: string } {
  switch (draft.mode) {
    case "off":
      return { args: { mode: "off" } };
    case "times": {
      if (draft.times.length === 0) return { error: "時刻を 1 つ以上追加してください。" };
      if (draft.times.includes("")) return { error: "空の時刻があります。入力するか削除してください。" };
      return { args: { mode: "times", times: [...new Set(draft.times)].sort() } };
    }
    case "interval":
      if (!Number.isInteger(draft.everyMin) || draft.everyMin < 1 || draft.everyMin > MAX_EVERY_MIN) {
        return { error: "間隔は 1 分から 7 日（168 時間）までの整数で入力してください。" };
      }
      return { args: { mode: "interval", everyMin: draft.everyMin } };
  }
}

const pad = (n: number): string => String(n).padStart(2, "0");
const dayOf = (sec: number): number => Math.floor((sec + JST_OFFSET_SEC) / DAY_SEC);

/** 日本時間での 0:00 からの分 */
export const minuteOfDay = (sec: number): number => Math.floor(((sec + JST_OFFSET_SEC) % DAY_SEC) / 60);

export function clockText(sec: number): string {
  const minute = minuteOfDay(sec);
  return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
}

export function dayText(sec: number, now: number): string {
  const diff = dayOf(sec) - dayOf(now);
  if (diff === 0) return "今日";
  if (diff === 1) return "明日";
  if (diff === -1) return "昨日";
  const date = new Date((sec + JST_OFFSET_SEC) * 1000);
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}

export function durationText(totalMin: number): string {
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  if (hours === 0) return `${minutes}分`;
  return minutes === 0 ? `${hours}時間` : `${hours}時間${minutes}分`;
}

export function untilText(sec: number, now: number): string {
  return sec - now < 60 ? "まもなく" : `あと${durationText(Math.floor((sec - now) / 60))}`;
}

/** これから 24 時間の給餌を、0:00 からの分で返す */
export function upcomingMinutes(schedule: Schedule, next: number | undefined, now: number): number[] {
  if (schedule.mode === "times") {
    return schedule.times.map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)));
  }
  if (schedule.mode === "off" || next === undefined) return [];
  const result: number[] = [];
  for (let at = next; at < now + DAY_SEC; at += schedule.everyMin * 60) result.push(minuteOfDay(at));
  return result;
}

/** 今日の給餌の記録を、0:00 からの分で返す */
export const fedToday = (history: HistoryEntry[], now: number): number[] =>
  history.filter((h) => h.by !== "missed" && h.at > 0 && dayOf(h.at) === dayOf(now)).map((h) => minuteOfDay(h.at));

export const lastFed = (history: HistoryEntry[]): HistoryEntry | undefined => history.find((h) => h.by !== "missed");
