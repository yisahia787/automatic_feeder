# 設定と運用

## 必要なもの

- Node.js 24 以降、PlatformIO
- デプロイ済みの device-hub（手順は device-hub の `docs/10-operations.md`）

```sh
git clone --recurse-submodules https://github.com/yisahia787/automatic_feeder
cd automatic_feeder
npm --prefix web ci
```

複製した後にサブモジュールだけ取り込む場合は `git submodule update --init`。

## 初回の設定

### 1. トークンを発行する

鍵のある device-hub のディレクトリーで実行する。

```sh
node --env-file=.env.production tools/token.ts --project feeder --role device --sub feeder-1
node --env-file=.env.production tools/token.ts --project feeder --role operator --sub my-phone
```

1 つ目は ESP32 用、2 つ目は操作する端末用。操作用は、device-hub のトークン発行画面（device-hub の `docs/12-token-gui.md`）で発行すると QR コードが表示され、端末のカメラで登録できる。端末ごとに `--sub` を変えて発行すると、紛失時にその端末だけ失効できる。

### 2. ESP32 に書き込む

```sh
cp firmware/include/secrets.example.h firmware/include/secrets.h   # 値を書く
pio run -d firmware -e usb -t upload
pio device monitor -d firmware
```

`HUB_HOST` には `https://` を付けない。ESP32 の Wi-Fi は 2.4 GHz だけに対応する。

### 3. 操作画面をデプロイする

```sh
cd web
cp .env.example .env.production.local   # device-hub の URL を書く
npx wrangler login
npm run deploy
```

表示された URL を端末で開き、「カメラで読み取る」で QR コードを読むか、操作用のトークンを貼り付けて登録する。iPhone でホーム画面に追加した場合、Safari とは保存場所が別なので、ホーム画面から開いてもう一度登録する。

## 操作画面の自動デプロイ

Cloudflare の Workers Builds を GitHub につなぎ、`main` へのプッシュで操作画面をデプロイする。ダッシュボードの Workers & Pages → `automatic-feeder` → Settings → Build で次を設定する。

| 項目 | 値 |
|---|---|
| Git repository | `automatic_feeder` のリポジトリ |
| Production branch | `main` |
| Root directory | `web` |
| Build command | `git submodule update --init && npm run typecheck && npm test && npm run build` |
| Deploy command | `npx wrangler deploy` |
| Preview Builds | 無効 |
| Build watch paths（include） | `web/*`, `vendor/*`, `.gitmodules` |
| Build variables | `VITE_HUB_URL` = device-hub の URL（`https://` から） |

- 型検査、テスト、ビルドのどれかが失敗したらデプロイしない。
- サブモジュールが自動で取得されるかは Cloudflare の資料に書かれていないため、ビルドコマンドで取得する。device-hub が非公開になると取得に失敗する。
- `VITE_HUB_URL` はビルド時に埋め込まれる。値を変えたら、もう一度デプロイする。手元の `web/.env.production.local` は使われない。
- トークンと鍵は登録しない。画面のビルドには不要。
- ESP32 のファームウェアは更新されない。

## ファームウェアの更新

USB でつなぐか、同じ LAN から書き込む。LAN から書き込むには、先に `secrets.h` の `OTA_PASSWORD` を設定して USB で一度書き込んでおく。

```sh
FEEDER_OTA_PASSWORD='設定したパスワード' pio run -d firmware -e ota -t upload
```

`automatic-feeder.local` が見つからないときは `--upload-port <IPアドレス>` を付ける。インターネット経由の更新はできない。

## 端末をなくしたとき

device-hub の `POST /v1/revocations` で失効させる。`admin` トークンが必要。

```sh
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://<device-hub>/v1/revocations \
  -d '{"kind":"client","s":"my-phone"}'
```

## ローカルで試す

device-hub を `npm run dev` で起動し（`http://localhost:8787`）、`feeder` プロジェクトのトークンを `npm run -s token --` で発行する。

```sh
cd web
npm run simulate -- <device トークン>   # 疑似給餌器
npm run dev                             # 別の端末で
```

別のポートを使うときは、疑似給餌器に環境変数 `HUB_URL`、画面に環境変数 `VITE_HUB_URL` を渡す。

## device-hub を更新する

```sh
git -C vendor/device-hub pull origin main
```

テストとビルドを通してから、`vendor/device-hub` の変更をコミットする。

## 困ったとき

| 症状 | 確認すること |
|---|---|
| ずっとオフライン | シリアルの出力。`wifi:` が出なければ SSID とパスワード、出るなら `HUB_HOST` と `HUB_TOKEN` |
| 「時計がまだ合っていません」 | ルーターが NTP（UDP 123）を通すか |
| 理由の表示なしに登録画面へ戻った | ブラウザーがトークンを消した可能性がある（[05](05-web.md) の「トークンが消えることへの備え」）。登録し直す。iPhone ではホーム画面に追加して使う |
| カメラが使えない | ブラウザーの設定で、この画面のカメラを許可しているか。貼り付けでも登録できる |
| ホーム画面のアイコンが古い、または文字になる | ホーム画面から削除し、ブラウザーで画面を再読み込みしてから追加し直す |
| 記録に「給餌できず」がある | 停電などで予定から 30 分以上遅れた。必要なら手動で給餌する |
| 記録はあるのにエサが出ていない | 円盤の詰まり、エサの残量、モーターの電源、円盤の位置 |
