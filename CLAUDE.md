# automatic_feeder

ESP32 の自動給餌器。device-hub 経由でインターネットから操作する。

## 進め方（必須）

1. コードを変更する前に、`docs/` の該当する設計書を先に更新する。設計書とコードが食い違ったまま終えない。
2. `vendor/device-hub` はサブモジュール。ここで直接変更せず、device-hub のリポジトリで直す。
3. リポジトリは公開。Wi-Fi のパスワード、トークン、鍵を書かない（`secrets.h` と `.env*.local` は Git に含めない）。
4. 給餌の予定は、通信が切れていても動くことを保つ。

## コマンド

- `pio test -d firmware -e native` : 予定の計算のテスト（PC 上で実行）
- `pio run -d firmware -e usb` : ESP32 向けビルド
- `npm --prefix web test` / `npm --prefix web run typecheck` : 操作画面のテストと型検査
- `npm --prefix web run dev` : 操作画面のローカル起動
