import { expect, test } from "vitest";
import {
  type Schedule, clockText, dayText, durationText, fedToday, lastFed, readState, toCommand, untilText, upcomingMinutes,
} from "../src/feeder.ts";

const DAY = 1798038000; // 2026-12-24 00:00 JST
const at = (h: number, m = 0) => DAY + h * 3600 + m * 60;
const schedule = (part: Partial<Schedule>): Schedule => ({ mode: "off", times: [], everyMin: 60, ...part });

test("日本時間で表示する", () => {
  expect(clockText(at(0))).toBe("00:00");
  expect(clockText(at(23, 59))).toBe("23:59");
  expect(dayText(at(0), at(23))).toBe("今日");
  expect(dayText(at(24), at(23))).toBe("明日");
  expect(dayText(at(-1), at(1))).toBe("昨日");
  expect(dayText(at(24 * 8), at(1))).toBe("1月1日");
});

test("残り時間", () => {
  expect(untilText(at(8), at(7, 59) + 30)).toBe("まもなく");
  expect(untilText(at(8), at(5, 30))).toBe("あと2時間30分");
  expect(durationText(480)).toBe("8時間");
});

test("送信する予定を整える", () => {
  expect(toCommand(schedule({ mode: "times", times: ["18:00", "07:00", "18:00"] }))).toEqual({
    args: { mode: "times", times: ["07:00", "18:00"] },
  });
  expect(toCommand(schedule({ mode: "off" }))).toEqual({ args: { mode: "off" } });
  for (const bad of [
    schedule({ mode: "times" }),
    schedule({ mode: "times", times: [""] }),
    schedule({ mode: "interval", everyMin: 0 }),
    schedule({ mode: "interval", everyMin: Number.NaN }),
    schedule({ mode: "interval", everyMin: 10_081 }),
  ]) {
    expect(toCommand(bad)).toHaveProperty("error");
  }
});

test("これから 24 時間の予定", () => {
  expect(upcomingMinutes(schedule({ mode: "times", times: ["07:30"] }), undefined, at(0))).toEqual([450]);
  expect(upcomingMinutes(schedule({ mode: "interval", everyMin: 480 }), at(20), at(12))).toEqual([1200, 240]);
  expect(upcomingMinutes(schedule({}), undefined, at(0))).toEqual([]);
});

test("記録", () => {
  const history = [
    { at: at(9), by: "missed" },
    { at: at(8), by: "schedule" },
    { at: 0, by: "manual" },
    { at: at(-1), by: "schedule" },
  ];
  expect(fedToday(history, at(12))).toEqual([480]);
  expect(lastFed(history)?.at).toBe(at(8));
});

test("空の状態でも読める", () => {
  expect(readState({})).toMatchObject({ schedule: { mode: "off" }, history: [], next: undefined, moving: false });
});
