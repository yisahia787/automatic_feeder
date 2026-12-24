// 疑似給餌器。実機なしで操作画面を確かめるために使う。使い方は docs/06-operations.md
// コマンドの検査や遅れの扱いは簡略化している。正しい動作は firmware/lib/FeederCore を見る。
const token = process.argv[2];
export {};
if (!token) {
  console.error("使い方: npm run simulate -- <device トークン>  （接続先は環境変数 HUB_URL）");
  process.exit(1);
}
const url = new URL("/v1/ws", process.env.HUB_URL ?? "http://localhost:8787");
url.protocol = url.protocol.replace("http", "ws");

const JST = 9 * 3600;
const now = (): number => Math.floor(Date.now() / 1000);
type Schedule = { mode: string; times?: string[]; everyMin?: number };

let schedule: Schedule = { mode: "times", times: ["07:30", "12:00", "18:30"] };
let next = nextAfter(now());
let moving = false;
const history = [
  { at: now() - 5 * 3600, by: "schedule" },
  { at: now() - 12 * 3600, by: "missed" },
  { at: now() - 20 * 3600, by: "manual" },
];

function nextAfter(t: number): number | null {
  if (schedule.mode === "interval") return t + schedule.everyMin! * 60;
  if (schedule.mode !== "times") return null;
  const midnight = Math.floor((t + JST) / 86_400) * 86_400 - JST;
  const all = schedule.times!.map((s) => midnight + Number(s.slice(0, 2)) * 3600 + Number(s.slice(3)) * 60);
  return all.find((at) => at > t) ?? all[0]! + 86_400;
}

const ws = new WebSocket(url, ["devicehub.v1", `token.${token}`]);
const send = (message: unknown) => ws.send(JSON.stringify(message));
const publish = () => send({ t: "state", d: { schedule, next, history, moving } });

function move(): void {
  moving = true;
  setTimeout(() => {
    moving = false;
    publish();
  }, 800);
}
function feed(by: string): void {
  history.unshift({ at: now(), by });
  history.length = Math.min(history.length, 10);
  move();
}

ws.addEventListener("open", () => {
  console.log("connected");
  const state = { schedule, history, moving, clock: true, ...(next === null ? {} : { next }) };
  send({ t: "hello", info: { model: "automatic-feeder", fw: "simulator" }, state });
  setInterval(() => ws.send("ping"), 30_000);
  setInterval(() => {
    if (next === null || now() < next) return;
    next = nextAfter(now());
    feed("schedule");
    publish();
  }, 1_000);
});

ws.addEventListener("message", ({ data }) => {
  if (data === "pong") return;
  console.log("<", data);
  const message = JSON.parse(String(data));
  if (message.t !== "cmd") return;
  const respond = (body: object) => message.id && send({ t: "res", id: message.id, ...body });
  if (moving && message.n !== "schedule.set") return respond({ ok: false, err: { code: "busy", msg: "" } });
  if (message.n === "feed.now") feed("manual");
  else if (message.n === "motor.step") move();
  else if (message.n === "schedule.set") {
    schedule = message.d;
    next = nextAfter(now());
  } else return respond({ ok: false, err: { code: "unknown_command", msg: message.n } });
  respond({ ok: true });
  publish();
});

ws.addEventListener("close", ({ code, reason }) => {
  console.log(`closed: ${code} ${reason}`);
  process.exit(1);
});
