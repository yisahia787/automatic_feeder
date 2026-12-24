// カメラで QR コードを読む。映像は端末の中だけで処理する。設計は docs/05-web.md
import { readToken } from "./token.ts";

const INTERVAL_MS = 120;
/** 読み取りに使う画像の一辺。大きいほど細かい QR コードを読めるが、遅くなる */
const SIZE = 720;

/** QR コードが写っていないコマでは例外が出るため、undefined にそろえる */
function decode(read: () => string): string | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** ダイアログを開いて読み取る。中止したら undefined。カメラを使えなければ例外を投げる */
export async function scanToken(dialog: HTMLDialogElement, video: HTMLVideoElement, status: HTMLElement): Promise<string | undefined> {
  const stop = new AbortController();
  const { signal } = stop;
  dialog.addEventListener("close", () => stop.abort(), { signal });
  document.addEventListener("visibilitychange", () => document.hidden && stop.abort(), { signal });

  status.textContent = "カメラを準備しています。";
  dialog.showModal();
  let stream: MediaStream | undefined;
  try {
    const [{ decodeQR }, camera] = await Promise.all([
      import("qr/decode.js"),
      navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 1280 } },
      }).then((opened) => {
        stream = opened;
        // 許可を待つ間に終わっていたら、後始末がもう済んでいるので、ここで止める
        if (signal.aborted) for (const track of opened.getTracks()) track.stop();
        return opened;
      }),
    ]);
    if (signal.aborted) return undefined;
    video.srcObject = camera;
    await video.play();
    status.textContent = "枠の中に QR コードを写してください。";

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    while (!signal.aborted) {
      // 画面に見えている中央の正方形だけを調べる
      const side = Math.min(video.videoWidth, video.videoHeight);
      if (side > 0) {
        context.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, SIZE, SIZE);
        const text = decode(() => decodeQR(context.getImageData(0, 0, SIZE, SIZE)));
        const token = text && readToken(text);
        if (token) return token;
        if (text) status.textContent = "トークンの QR コードではありません。発行画面の QR コードを写してください。";
      }
      await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS));
    }
    return undefined;
  } catch (error) {
    // 準備中に中止したときの失敗は、知らせる必要がない
    if (signal.aborted) return undefined;
    throw error;
  } finally {
    stop.abort();
    for (const track of stream?.getTracks() ?? []) track.stop();
    video.srcObject = null;
    dialog.close();
  }
}
