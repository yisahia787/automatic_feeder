/** 容量不足のときにトークンを消さないよう、ブラウザーに求める。断られても使えるため、結果は見ない */
export async function keepStorage(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // 対応していない環境では、何もしない
  }
}

type Browser = { vendor: string; maxTouchPoints: number; standalone?: boolean };

/** WebKit のタブでは、操作しない日が続くとトークンが消える。追加の案内を返し、不要なら空文字を返す */
export function installHint(browser: Browser, standalone: boolean): string {
  if (!browser.vendor.startsWith("Apple") || standalone || browser.standalone) return "";
  // iPad は Mac を名乗るため、タッチの有無で見分ける
  const [place, steps] =
    browser.maxTouchPoints > 0 ? ["ホーム画面", "共有メニューの「ホーム画面に追加」"] : ["Dock", "Safari の「ファイル」メニューの「Dock に追加」"];
  return `このまま使うと、しばらく操作しない間に登録が消えることがあります。${steps}で追加し、${place}から開いて登録すると、消えにくくなります。`;
}
