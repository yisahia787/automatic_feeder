// 操作画面。設計は docs/05-web.md
import { type Device, HubClient, HubError } from "../../vendor/device-hub/client/src/index.ts";
import {
  type FeederState, MAX_TIMES, RECENT_SEC, type Schedule, clockText, dayText, durationText, lastFed, readState, toCommand,
  untilText,
} from "./feeder.ts";
import { scanToken } from "./scan.ts";
import { installHint, keepStorage } from "./storage.ts";
import { readToken } from "./token.ts";

const HUB_URL: string = import.meta.env.VITE_HUB_URL;
const TOKEN_KEY = "feeder.token";
const MODEL = "automatic-feeder";
const CONNECT_PATIENCE_MS = 10_000;
const STEPS_PER_TURN = 2048;
const DEGREES_PER_FEED = 45;
/** 切断中などに済んだ古い給餌では、絵を動かさない */
const FRESH_SEC = 30;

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

async function register(token: string | undefined): Promise<void> {
  const buttons = document.querySelectorAll<HTMLButtonElement>("#register-form button");
  $("#register-error").textContent = "";
  for (const button of buttons) button.disabled = true;
  const rejected = !token || (await isRejected(token));
  for (const button of buttons) button.disabled = false;
  if (rejected) {
    $("#register-error").textContent = "このトークンは使えません。途中で切れていないか、期限が切れていないか確認してください。";
    return;
  }
  $<HTMLInputElement>("#token").value = "";
  localStorage.setItem(TOKEN_KEY, token);
  start(token);
}

$("#register-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void register(readToken($<HTMLInputElement>("#token").value));
});

// http で開いたときなど、カメラを使えない環境ではボタンを出さない
$("#scan").hidden = !navigator.mediaDevices?.getUserMedia;
$("#scan").addEventListener("click", async () => {
  $("#register-error").textContent = "";
  try {
    const token = await scanToken($("#scanner"), $("#camera"), $("#scan-status"));
    if (token) await register(token);
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    $("#register-error").textContent =
      name === "NotAllowedError" ? "カメラの使用が許可されていません。ブラウザーの設定でこの画面のカメラを許可するか、トークンを貼り付けてください。"
      : name === "NotFoundError" ? "カメラが見つかりません。トークンを貼り付けてください。"
      : "カメラを使えませんでした。ほかのアプリが使っていないか確認するか、トークンを貼り付けてください。";
  }
});

// ---- 操作 ----

function start(token: string): void {
  void keepStorage();
  $("#register").hidden = true;
  $("#panel").hidden = false;
  $("#register-error").textContent = "";

  const hub = new HubClient({ url: HUB_URL, token });
  const page = new AbortController();
  const { signal } = page;
  /** 編集中の予定。ダイアログを開いた時点の予定を写す */
  let draft: Schedule = readState({}).schedule;
  let shownPlan = "";
  let shownFeed: string | undefined;
  let turn = 0;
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
    $<HTMLDialogElement>("#editor").close();
    $<HTMLDialogElement>("#confirm").close();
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
    button.addEventListener(
      "click",
      async () => {
        if (await run("motor.step", { steps }, "#step-result", `${steps} 動かしました。`)) turnDisc((steps / STEPS_PER_TURN) * 360);
      },
      { signal },
    );
  }
  on("#unregister", "click", () => leave());

  // ---- 予定の編集 ----

  function clearError(): void {
    $("#schedule-error").textContent = "";
  }

  function renderDraft(): void {
    for (const radio of document.querySelectorAll<HTMLInputElement>("[name=mode]")) radio.checked = radio.value === draft.mode;
    for (const mode of ["times", "interval", "off"]) $(`#mode-${mode}`).hidden = mode !== draft.mode;
    $("#times").replaceChildren(
      ...draft.times.map((time, index) => {
        const item = document.createElement("li");
        const input = document.createElement("input");
        input.type = "time";
        input.value = time;
        input.setAttribute("aria-label", `給餌の時刻 ${index + 1}`);
        input.addEventListener("input", () => {
          draft.times[index] = input.value;
          clearError();
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "削除";
        remove.setAttribute("aria-label", `給餌の時刻 ${index + 1} を削除`);
        remove.addEventListener("click", () => {
          draft.times.splice(index, 1);
          clearError();
          renderDraft();
          $("#add-time").focus();
        });
        item.append(input, remove);
        return item;
      }),
    );
    $<HTMLButtonElement>("#add-time").disabled = draft.times.length >= MAX_TIMES;
    $<HTMLInputElement>("#hours").value = String(Math.floor(draft.everyMin / 60));
    $<HTMLInputElement>("#minutes").value = String(draft.everyMin % 60);
  }

  on("#edit", "click", () => {
    draft = structuredClone(state().schedule);
    clearError();
    $("#schedule-result").textContent = "";
    renderDraft();
    $<HTMLDialogElement>("#editor").showModal();
  });
  on("#cancel", "click", () => $<HTMLDialogElement>("#editor").close());
  on("#schedule", "change", (event) => {
    const target = event.target as HTMLInputElement;
    if (target.name !== "mode") return;
    draft.mode = target.value as Schedule["mode"];
    clearError();
    renderDraft();
  });
  on("#add-time", "click", () => {
    draft.times.push("");
    clearError();
    renderDraft();
    $("#times li:last-child").classList.add("added");
    $<HTMLInputElement>("#times li:last-child input").focus();
  });
  for (const id of ["#hours", "#minutes"]) {
    on(id, "input", () => {
      draft.everyMin = Number($<HTMLInputElement>("#hours").value) * 60 + Number($<HTMLInputElement>("#minutes").value);
      clearError();
    });
  }
  on("#schedule", "submit", async (event) => {
    event.preventDefault();
    const command = toCommand(draft);
    if ("error" in command) {
      $("#schedule-error").textContent = command.error;
      const empty = [...document.querySelectorAll<HTMLInputElement>("#times input")].find((i) => !i.value);
      (draft.mode === "interval" ? $("#hours") : (empty ?? $("#add-time"))).focus();
      return;
    }
    if (!canOperate()) {
      $("#schedule-error").textContent = "給餌器とつながっていないため、保存できません。つながってからもう一度押してください。";
      return;
    }
    if (await run("schedule.set", command.args, "#schedule-result", "予定を保存しました。")) {
      $<HTMLDialogElement>("#editor").close();
    } else {
      // 結果の欄はダイアログの後ろに隠れるため、理由をダイアログの中に移す
      $("#schedule-error").textContent = $("#schedule-result").textContent;
      $("#schedule-result").textContent = "";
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

  function turnDisc(degrees: number): void {
    turn += degrees;
    $<SVGElement>("#feeder").style.setProperty("--turn", `${turn}deg`);
  }

  /** 新しい給餌の記録が届いたら、絵を動かす */
  function renderFeeder(current: FeederState, usable: boolean): void {
    const feeder = $<SVGElement>("#feeder");
    feeder.classList.toggle("asleep", !usable);
    if (!device()) return;
    const last = lastFed(current.history);
    const key = JSON.stringify(current.history);
    const fresh = last !== undefined && current.history[0] === last && (last.at === 0 || nowSec() - last.at < FRESH_SEC);
    if (shownFeed !== undefined && shownFeed !== key && fresh) {
      turnDisc(DEGREES_PER_FEED);
      feeder.classList.remove("feeding");
      // 続けて給餌したときも、動きを最初からやり直す
      feeder.getBoundingClientRect();
      feeder.classList.add("feeding");
    }
    shownFeed = key;
  }

  function renderPlan(current: FeederState): void {
    const { schedule } = current;
    const upcoming = current.next === undefined ? "" : clockText(current.next);
    const plan = JSON.stringify([schedule, schedule.mode === "times" && upcoming]);
    // 同じ内容で作り直すと、そのたびに札の動きが出てしまう
    if (plan === shownPlan) return;
    shownPlan = plan;
    $("#plan-text").textContent = {
      times: "毎日、この時刻にあげます。",
      interval: "この間隔であげます。",
      off: "自動の給餌は止まっています。",
    }[schedule.mode];
    const labels = { times: schedule.times, interval: [`${durationText(schedule.everyMin)}ごと`], off: [] }[schedule.mode];
    $("#plan-chips").replaceChildren(
      ...labels.map((label, index) => {
        const chip = document.createElement("li");
        chip.textContent = label;
        chip.style.setProperty("--order", String(index));
        if (schedule.mode === "times" && label === upcoming) {
          const mark = document.createElement("span");
          mark.textContent = "つぎ";
          chip.classList.add("upcoming");
          chip.append(mark);
        }
        return chip;
      }),
    );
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
    renderFeeder(current, usable);

    const last = lastFed(current.history);
    $("#last").textContent = !last ? "給餌の記録はまだありません" : last.at === 0 ? "最後の給餌の時刻は不明です" : `最後の給餌は${dayText(last.at, now)} ${clockText(last.at)}`;

    const feedButton = $<HTMLButtonElement>("#feed");
    feedButton.disabled = !usable || sending || current.moving;
    feedButton.textContent = usable && current.moving ? "円盤が動いています" : "エサをあげる";
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-steps]")) {
      button.disabled = !usable || sending || current.moving;
    }

    $("#current").hidden = !target;
    $<HTMLButtonElement>("#edit").disabled = !usable;
    $<HTMLButtonElement>("#schedule .save").disabled = sending;
    if (target) renderPlan(current);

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

// Safari は、タップの後にスクリプトやダイアログがフォーカスを移しても枠を出す。直前の操作を記録し、CSS で消す
for (const [type, input] of [["pointerdown", "pointer"], ["keydown", "keyboard"]] as const) {
  document.addEventListener(type, () => (document.documentElement.dataset.input = input), { capture: true });
}

const hint = installHint(navigator, matchMedia("(display-mode: standalone)").matches);
$("#install-hint").textContent = hint;
$("#install-hint").hidden = hint === "";

// 登録用リンク（#token=...）。# 以降はサーバーに送られない。履歴に残さないよう、すぐに消す
const linked = location.hash && readToken(location.href);
if (linked) {
  history.replaceState(null, "", location.pathname);
  localStorage.setItem(TOKEN_KEY, linked);
}
const saved = localStorage.getItem(TOKEN_KEY);
if (saved) start(saved);
else showRegister();
