// 操作画面。設計は docs/05-web.md
import { type Device, HubClient, HubError } from "../../vendor/device-hub/client/src/index.ts";
import {
  type FeederState, MAX_TIMES, RECENT_SEC, type Schedule, clockText, dayText, fedToday, lastFed, minuteOfDay, readState,
  toCommand, untilText, upcomingMinutes,
} from "./feeder.ts";

const HUB_URL: string = import.meta.env.VITE_HUB_URL;
const TOKEN_KEY = "feeder.token";
const MODEL = "automatic-feeder";
const CONNECT_PATIENCE_MS = 10_000;

const $ = <T extends Element = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const nowSec = (): number => Date.now() / 1000;

const ERRORS: Record<string, string> = {
  busy: "円盤が動いています。止まってからもう一度押してください。",
  offline: "給餌器がオフラインのため、実行できませんでした。",
  forbidden: "このトークンでは操作できません。操作用（operator）のトークンで登録し直してください。",
  disconnected: "通信が切れました。実行されたかどうかは、つながった後に最新の表示で確認してください。",
  timeout: "給餌器から応答がありません。実行された可能性があるため、もう一度押す前に最新の表示を確認してください。",
};
const errorText = (error: unknown): string =>
  (error instanceof HubError && ERRORS[error.code]) || `実行できませんでした（${String(error)}）。`;

// ---- 登録 ----

function showRegister(message = ""): void {
  $("#panel").hidden = true;
  $("#register").hidden = false;
  $("#register-error").textContent = message;
  $("#link").textContent = "";
}

/** WebSocket では認証の失敗と通信の失敗を区別できないため、HTTP で確かめる */
async function isRejected(token: string): Promise<boolean> {
  try {
    const response = await fetch(new URL("/v1/devices", HUB_URL), { headers: { Authorization: `Bearer ${token}` } });
    return response.status === 401 || response.status === 403;
  } catch {
    return false;
  }
}

$("#register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $<HTMLInputElement>("#token");
  const button = $<HTMLButtonElement>("#register-form button");
  const token = input.value.trim();
  // トークンに使えない文字があると、WebSocket を作る時点で失敗する
  button.disabled = true;
  const rejected = !/^[\w.-]+$/.test(token) || (await isRejected(token));
  button.disabled = false;
  if (rejected) {
    $("#register-error").textContent = "このトークンは使えません。途中で切れていないか、期限が切れていないか確認してください。";
    input.focus();
    return;
  }
  input.value = "";
  localStorage.setItem(TOKEN_KEY, token);
  start(token);
});

// ---- 操作 ----

function start(token: string): void {
  $("#register").hidden = true;
  $("#panel").hidden = false;
  $("#register-error").textContent = "";

  const hub = new HubClient({ url: HUB_URL, token });
  const page = new AbortController();
  const { signal } = page;
  let draft: Schedule | undefined;
  let dirty = false;
  let sending = false;
  let slow = false;

  const device = (): Device | undefined => [...hub.devices.values()].find((d) => d.info.model === MODEL);
  const state = (): FeederState => readState(device()?.state ?? {});
  const on = (selector: string, type: string, handler: (event: Event) => void): void =>
    $(selector).addEventListener(type, handler, { signal });

  function leave(message = ""): void {
    page.abort();
    clearInterval(ticker);
    clearTimeout(patience);
    hub.close();
    localStorage.removeItem(TOKEN_KEY);
    showRegister(message);
  }

  async function run(name: string, args: object, resultId: string, done: string): Promise<boolean> {
    const target = device();
    const result = $(resultId);
    result.textContent = "";
    result.classList.remove("error");
    if (!target || sending) return false;
    sending = true;
    render();
    try {
      await hub.command(target.id, name, args);
      result.textContent = done;
      return true;
    } catch (error) {
      result.classList.add("error");
      result.textContent = errorText(error);
      return false;
    } finally {
      sending = false;
      if (!signal.aborted) render();
    }
  }

  const feed = () => run("feed.now", {}, "#feed-result", "エサをあげました。");

  on("#feed", "click", () => {
    const last = lastFed(state().history);
    const elapsed = last ? nowSec() - last.at : Number.POSITIVE_INFINITY;
    if (!last || elapsed > RECENT_SEC) return void feed();
    $("#confirm-text").textContent = `${clockText(last.at)} にあげたばかりです。`;
    $<HTMLDialogElement>("#confirm").showModal();
  });
  on("#confirm", "close", () => {
    const dialog = $<HTMLDialogElement>("#confirm");
    if (dialog.returnValue === "feed") void feed();
    dialog.returnValue = "";
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-steps]")) {
    const steps = Number(button.dataset.steps);
    button.addEventListener("click", () => void run("motor.step", { steps }, "#step-result", `${steps} 動かしました。`), { signal });
  }
  on("#unregister", "click", () => leave());

  // ---- 予定の編集。編集中は、給餌器から届いた値で上書きしない ----

  function edited(): void {
    dirty = true;
    $("#schedule-error").textContent = "";
    $("#schedule-result").textContent = "";
    renderActions();
  }

  function renderDraft(): void {
    if (!draft) return;
    const current = draft;
    for (const radio of document.querySelectorAll<HTMLInputElement>("[name=mode]")) radio.checked = radio.value === current.mode;
    for (const mode of ["times", "interval", "off"]) $(`#mode-${mode}`).hidden = mode !== current.mode;
    $("#times").replaceChildren(
      ...current.times.map((time, index) => {
        const item = document.createElement("li");
        const input = document.createElement("input");
        input.type = "time";
        input.value = time;
        input.setAttribute("aria-label", `給餌の時刻 ${index + 1}`);
        input.addEventListener("input", () => {
          current.times[index] = input.value;
          edited();
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "削除";
        remove.setAttribute("aria-label", `給餌の時刻 ${index + 1} を削除`);
        remove.addEventListener("click", () => {
          current.times.splice(index, 1);
          edited();
          renderDraft();
          $("#add-time").focus();
        });
        item.append(input, remove);
        return item;
      }),
    );
    $<HTMLButtonElement>("#add-time").disabled = current.times.length >= MAX_TIMES;
    $<HTMLInputElement>("#hours").value = String(Math.floor(current.everyMin / 60));
    $<HTMLInputElement>("#minutes").value = String(current.everyMin % 60);
    renderActions();
  }

  function renderActions(): void {
    $("#schedule-actions").hidden = !dirty;
    $<HTMLButtonElement>("#schedule .save").disabled = sending || !canOperate();
  }

  on("#schedule", "change", (event) => {
    const target = event.target as HTMLInputElement;
    if (target.name !== "mode" || !draft) return;
    draft.mode = target.value as Schedule["mode"];
    edited();
    renderDraft();
  });
  on("#add-time", "click", () => {
    if (!draft) return;
    draft.times.push("");
    edited();
    renderDraft();
    $<HTMLInputElement>("#times li:last-child input").focus();
  });
  for (const id of ["#hours", "#minutes"]) {
    on(id, "input", () => {
      if (!draft) return;
      draft.everyMin = Number($<HTMLInputElement>("#hours").value) * 60 + Number($<HTMLInputElement>("#minutes").value);
      edited();
    });
  }
  on("#revert", "click", () => {
    dirty = false;
    $("#schedule-error").textContent = "";
    render();
  });
  on("#schedule", "submit", async (event) => {
    event.preventDefault();
    if (!draft || !dirty) return;
    const command = toCommand(draft);
    if ("error" in command) {
      $("#schedule-error").textContent = command.error;
      const empty = [...document.querySelectorAll<HTMLInputElement>("#times input")].find((i) => !i.value);
      (draft.mode === "interval" ? $("#hours") : (empty ?? $("#add-time"))).focus();
      return;
    }
    const sent = JSON.stringify(draft);
    if (await run("schedule.set", command.args, "#schedule-result", "予定を保存しました。")) {
      // 送信中にさらに編集していたら、その内容を残す
      if (JSON.stringify(draft) === sent) dirty = false;
      render();
    }
  });

  // ---- 表示 ----

  const canOperate = (): boolean => hub.status === "open" && device()?.online === true;

  function noticeText(): string {
    const target = device();
    if (hub.status !== "open") {
      return slow ? "サーバーにつながりません。この端末の通信を確認してください。自動でつなぎ直します。" : "";
    }
    if (!target) return "給餌器がまだ一度もつながっていません。給餌器の電源と Wi-Fi の設定を確認してください。";
    if (!target.online) {
      const seen = target.seen / 1000;
      return `給餌器がオフラインです（${dayText(seen, nowSec())} ${clockText(seen)} から）。電源が入っていれば、保存済みの予定どおりに給餌を続けます。`;
    }
    if (!state().clock) return "給餌器の時計がまだ合っていません。合うまで自動の給餌は始まりません。";
    return "";
  }

  function renderDial(current: FeederState): void {
    const now = nowSec();
    const mark = (kind: string, minute: number, r: number): SVGCircleElement => {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      const angle = (minute / 1440) * 2 * Math.PI;
      circle.setAttribute("class", kind);
      circle.setAttribute("cx", String(120 + 92 * Math.sin(angle)));
      circle.setAttribute("cy", String(120 - 92 * Math.cos(angle)));
      circle.setAttribute("r", String(r));
      return circle;
    };
    const planned = upcomingMinutes(current.schedule, current.next, now);
    // 間隔が短いと丸が重なるため、小さくする
    const size = planned.length > 24 ? 2 : 7;
    $("#dial-marks").replaceChildren(
      ...planned.map((minute) => mark("planned", minute, size)),
      ...fedToday(current.history, now).map((minute) => mark("fed", minute, 5)),
    );
    $("#dial-now").setAttribute("transform", `rotate(${(minuteOfDay(now) / 1440) * 360} 120 120)`);
  }

  function render(): void {
    const target = device();
    const current = state();
    const now = nowSec();
    const usable = canOperate();

    const link = $("#link");
    link.textContent = hub.status !== "open" ? "接続しています" : usable ? "オンライン" : "オフライン";
    link.dataset.online = String(usable);
    const notice = noticeText();
    $("#notice").hidden = notice === "";
    if ($("#notice").textContent !== notice) $("#notice").textContent = notice;

    const nextTime = $("#next-time");
    const words = current.next === undefined;
    nextTime.classList.toggle("words", words);
    nextTime.textContent =
      current.next !== undefined ? clockText(current.next)
      : !target ? "―"
      : current.schedule.mode === "off" ? "予定なし"
      : "時計合わせ中";
    $("#next-until").textContent =
      current.next === undefined ? ""
      : current.next < now ? "確認中"
      : `${dayText(current.next, now)}、${untilText(current.next, now)}`;
    renderDial(current);

    const last = lastFed(current.history);
    $("#last").textContent = !last ? "給餌の記録はまだありません" : last.at === 0 ? "最後の給餌の時刻は不明です" : `最後の給餌は${dayText(last.at, now)} ${clockText(last.at)}`;

    const feedButton = $<HTMLButtonElement>("#feed");
    feedButton.disabled = !usable || sending || current.moving;
    feedButton.textContent = usable && current.moving ? "円盤が動いています" : "エサをあげる";
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-steps]")) {
      button.disabled = !usable || sending || current.moving;
    }

    $("#schedule").hidden = !target;
    if (target && !dirty && JSON.stringify(draft) !== JSON.stringify(current.schedule)) {
      draft = structuredClone(current.schedule);
      renderDraft();
    }
    renderActions();

    const labels: Record<string, string> = { manual: "手動", schedule: "予定", missed: "給餌できず" };
    $("#history").replaceChildren(
      ...current.history.map((entry) => {
        const item = document.createElement("li");
        const time = document.createElement("span");
        time.textContent = entry.at === 0 ? "時刻不明" : `${dayText(entry.at, now)} ${clockText(entry.at)}`;
        const by = document.createElement("span");
        by.textContent = labels[entry.by] ?? entry.by;
        by.classList.toggle("missed", entry.by === "missed");
        item.append(time, by);
        return item;
      }),
    );
    if (current.history.length === 0) $("#history").textContent = "まだありません。";
    $("#device-info").textContent = target ? `給餌器 ${target.id}、ファームウェア ${String(target.info.fw ?? "不明")}` : "";
  }

  // 開いている間に何度も切れても、つながらない時間が続いたときだけ知らせる
  let patience: ReturnType<typeof setTimeout> | undefined;
  function watchConnection(): void {
    clearTimeout(patience);
    slow = false;
    if (hub.status === "open") return;
    patience = setTimeout(async () => {
      slow = true;
      render();
      if ((await isRejected(token)) && !signal.aborted) leave("トークンが使えなくなりました。新しいトークンで登録し直してください。");
    }, CONNECT_PATIENCE_MS);
  }

  let wasOpen = false;
  hub.on("change", render);
  hub.on("status", (status) => {
    if (signal.aborted) return;
    if (status === "closed") return leave("トークンが使えなくなりました。新しいトークンで登録し直してください。");
    // 再接続を繰り返す間は、待ち時間を数え直さない
    if ((status === "open") !== wasOpen) {
      wasOpen = status === "open";
      watchConnection();
    }
    render();
  });
  const ticker = setInterval(render, 15_000);
  watchConnection();
  hub.connect();
  render();
}

// ---- 起動 ----

for (const hour of [0, 6, 12, 18]) {
  const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
  const angle = (hour / 24) * 2 * Math.PI;
  text.setAttribute("class", "hour");
  text.setAttribute("x", String(120 + 70 * Math.sin(angle)));
  text.setAttribute("y", String(120 - 70 * Math.cos(angle)));
  text.textContent = String(hour);
  $("#dial-hours").append(text);
}

// 登録用リンク（#token=...）。# 以降はサーバーに送られない。履歴に残さないよう、すぐに消す
const linked = /^#token=([\w.-]+)$/.exec(location.hash)?.[1];
if (linked) {
  history.replaceState(null, "", location.pathname);
  localStorage.setItem(TOKEN_KEY, linked);
}
const saved = localStorage.getItem(TOKEN_KEY);
if (saved) start(saved);
else showRegister();
