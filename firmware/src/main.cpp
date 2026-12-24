// 自動給餌器。設計は docs/04-firmware.md、コマンドと状態は docs/03-commands.md
#include <ArduinoOTA.h>
#include <DeviceHub.h>
#include <FeederCore.h>
#include <Preferences.h>
#include <WiFi.h>
#include <time.h>

#include "Motor.h"

#if __has_include("secrets.h")
#include "secrets.h"
#else
#include "secrets.example.h"
#endif

constexpr char FW_VERSION[] = "1.0.0";
constexpr char HOSTNAME[] = "automatic-feeder";
constexpr uint8_t READY_PIN = 12;
// 円盤は 8 区画。1 回の給餌で 1 区画（45 度）進める
constexpr int STEPS_PER_FEED = Motor::kStepsPerRevolution / 8;
constexpr uint32_t WIFI_RETRY_MS = 60000;
// これより前の時刻は、NTP で合わせる前とみなす（2025-01-01 UTC）
constexpr time_t VALID_TIME = 1735689600;

DeviceHub hub;
FeederCore feeder;
Motor motor;
Preferences prefs;

/// UTC の秒。まだ合っていなければ 0
int64_t now() {
  const time_t t = time(nullptr);
  return t >= VALID_TIME ? t : 0;
}

void save() {
  if (prefs.putString("feeder", feeder.save().c_str()) == 0) Serial.println("save failed");
}

void publish() {
  JsonDocument doc;
  feeder.writeSchedule(doc["schedule"].to<JsonVariant>());
  feeder.writeHistory(doc["history"].to<JsonVariant>());
  hub.setState("schedule", doc["schedule"]);
  hub.setState("history", doc["history"]);
  if (feeder.next() > 0) {
    hub.setState("next", feeder.next());
  } else {
    hub.removeState("next");
  }
}

void feed(const char* by) {
  feeder.record(now(), by);
  // 回している途中で電源が落ちても二重に給餌しないよう、先に保存する
  save();
  motor.move(STEPS_PER_FEED);
  publish();
  Serial.printf("feed: %s\n", by);
}

void setupCommands() {
  hub.onCommand("feed.now", [](DeviceHubCommand& cmd) {
    if (motor.busy()) return cmd.fail("busy", "motor is moving");
    feed("manual");
  });
  hub.onCommand("schedule.set", [](DeviceHubCommand& cmd) {
    if (const char* error = feeder.setSchedule(cmd.args, now())) return cmd.fail("bad_args", error);
    save();
    publish();
  });
  hub.onCommand("motor.step", [](DeviceHubCommand& cmd) {
    const int steps = cmd.args["steps"] | 0;
    if (steps == 0 || abs(steps) > STEPS_PER_FEED) return cmd.fail("bad_args", "steps must be 1-256 or -256--1");
    if (!motor.move(steps)) return cmd.fail("busy", "motor is moving");
  });
}

void loopWifi() {
  static bool wasConnected = false;
  static uint32_t triedAt = 0;
  const bool connected = WiFi.status() == WL_CONNECTED;
  if (connected && !wasConnected) {
    Serial.printf("wifi: %s\n", WiFi.localIP().toString().c_str());
    static bool otaStarted = false;
    if (!otaStarted && OTA_PASSWORD[0] != '\0') {
      ArduinoOTA.setHostname(HOSTNAME);
      ArduinoOTA.setPassword(OTA_PASSWORD);
      ArduinoOTA.begin();
      otaStarted = true;
    }
  }
  if (connected) {
    triedAt = millis();
    // 書き込みを始めると終わるまで戻らないため、モーターが止まってから受け付ける
    if (!motor.busy()) ArduinoOTA.handle();
  } else if (millis() - triedAt >= WIFI_RETRY_MS) {
    // 自動の再接続が諦めた場合に備える
    triedAt = millis();
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }
  wasConnected = connected;
}

void loopSchedule() {
  if (motor.busy()) return;
  const int64_t before = feeder.next();
  switch (feeder.check(now())) {
    case FeederCore::Due::Feed:
      feed("schedule");
      break;
    case FeederCore::Due::Missed:
      feeder.record(before, "missed");
      save();
      publish();
      break;
    case FeederCore::Due::None:
      // 時刻が合い、最初の予定が決まったとき
      if (feeder.next() != before) {
        save();
        publish();
      }
      break;
  }
}

void loopStatus() {
  static int8_t wasMoving = -1;
  static int8_t wasClock = -1;
  const bool moving = motor.busy();
  const bool clock = now() > 0;
  if (moving != wasMoving) hub.setState("moving", moving);
  if (clock != wasClock) hub.setState("clock", clock);
  wasMoving = moving;
  wasClock = clock;
}

void setup() {
  pinMode(READY_PIN, OUTPUT);
  digitalWrite(READY_PIN, LOW);
  Serial.begin(115200);
  motor.begin();

  prefs.begin("feeder");
  feeder.load(prefs.getString("feeder", "").c_str());

  WiFi.mode(WIFI_STA);
  WiFi.setHostname(HOSTNAME);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  configTime(0, 0, "ntp.nict.jp", "pool.ntp.org");

  hub.setInfo("model", "automatic-feeder");
  hub.setInfo("fw", FW_VERSION);
  setupCommands();
  publish();
  hub.begin(HUB_HOST, HUB_TOKEN);
  digitalWrite(READY_PIN, HIGH);
}

void loop() {
  // 予定の給餌は、通信の状態にかかわらず最優先で続ける
  loopSchedule();
  loopWifi();
  loopStatus();
  hub.loop();
  delay(1);
}
