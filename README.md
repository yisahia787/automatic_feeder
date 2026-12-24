# automatic_feeder

ESP32 の自動給餌器。外出先からスマートフォンなどで給餌と予定の変更ができる。

```
ESP32（予定の実行、モーター） ⇔ device-hub（中継） ⇔ 操作画面（Cloudflare Workers）
```

通信の中継には [device-hub](https://github.com/yisahia787/device-hub) を使う。予定は ESP32 が自分で実行するため、インターネットが切れても給餌は続く。

- `firmware/` : ESP32 のファームウェア（PlatformIO）
- `web/` : 操作画面
- `vendor/device-hub/` : device-hub（Git サブモジュール）
- `docs/` : [設計書](docs/README.md)

始め方は [docs/06-operations.md](docs/06-operations.md) を参照。
