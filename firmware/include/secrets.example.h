// secrets.h に複写して値を書く。secrets.h は Git に含めない
#pragma once

#define WIFI_SSID "your-ssid"
#define WIFI_PASSWORD "your-password"
#define HUB_HOST "device-hub.example.workers.dev"
#define HUB_TOKEN "dh1.xxx.xxx"
// 空のままなら、LAN 経由の書き込みを受け付けない
#define OTA_PASSWORD ""
