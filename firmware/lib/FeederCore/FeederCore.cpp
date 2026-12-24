#include "FeederCore.h"

#include <algorithm>
#include <cstdio>
#include <cstring>

namespace {
constexpr int64_t kDaySec = 24 * 3600;

/// "HH:MM" を 0:00 からの分にする。誤りなら -1
int parseTime(const char* text) {
  if (!text || std::strlen(text) != 5 || text[2] != ':') return -1;
  for (int i : {0, 1, 3, 4}) {
    if (text[i] < '0' || text[i] > '9') return -1;
  }
  const int hour = (text[0] - '0') * 10 + (text[1] - '0');
  const int minute = (text[3] - '0') * 10 + (text[4] - '0');
  return hour < 24 && minute < 60 ? hour * 60 + minute : -1;
}
}  // namespace

const char* FeederCore::parse(JsonVariantConst json, Schedule& out) {
  const char* mode = json["mode"] | "";
  if (std::strcmp(mode, "off") == 0) {
    out.mode = Schedule::Mode::Off;
    return nullptr;
  }
  if (std::strcmp(mode, "times") == 0) {
    const JsonArrayConst times = json["times"];
    if (times.size() == 0 || times.size() > kMaxTimes) return "times must have 1-10 items";
    for (JsonVariantConst item : times) {
      const int minute = parseTime(item.as<const char*>());
      if (minute < 0) return "times must be HH:MM";
      out.times.push_back(static_cast<uint16_t>(minute));
    }
    std::sort(out.times.begin(), out.times.end());
    out.times.erase(std::unique(out.times.begin(), out.times.end()), out.times.end());
    out.mode = Schedule::Mode::Times;
    return nullptr;
  }
  if (std::strcmp(mode, "interval") == 0) {
    const JsonVariantConst every = json["everyMin"];
    if (!every.is<int>() || every.as<int>() < 1 || every.as<int>() > kMaxEveryMin) return "everyMin must be 1-10080";
    out.everyMin = every.as<uint16_t>();
    out.mode = Schedule::Mode::Interval;
    return nullptr;
  }
  return "mode must be off, times or interval";
}

const char* FeederCore::setSchedule(JsonVariantConst json, int64_t now) {
  Schedule parsed;
  if (const char* error = parse(json, parsed)) return error;
  schedule_ = std::move(parsed);
  next_ = now > 0 ? nextAfter(now) : 0;
  return nullptr;
}

int64_t FeederCore::nextAfter(int64_t now) const {
  if (schedule_.mode == Schedule::Mode::Interval) return now + schedule_.everyMin * 60;
  if (schedule_.mode == Schedule::Mode::Off || schedule_.times.empty()) return 0;
  const int64_t midnight = (now + kUtcOffsetSec) / kDaySec * kDaySec - kUtcOffsetSec;
  for (uint16_t minute : schedule_.times) {
    const int64_t at = midnight + minute * 60;
    if (at > now) return at;
  }
  return midnight + kDaySec + schedule_.times.front() * 60;
}

FeederCore::Due FeederCore::check(int64_t now) {
  if (now <= 0 || schedule_.mode == Schedule::Mode::Off) return Due::None;
  if (next_ == 0) {
    next_ = nextAfter(now);
    return Due::None;
  }
  if (now < next_) return Due::None;
  // 間隔指定は「前回から一定時間以上」が目的なので、どれだけ遅れても 1 回だけ実行する
  const bool feed = schedule_.mode == Schedule::Mode::Interval || now - next_ <= kGraceSec;
  next_ = nextAfter(now);
  return feed ? Due::Feed : Due::Missed;
}

void FeederCore::record(int64_t at, const char* by) {
  history_.push_front({at, by});
  if (history_.size() > kMaxHistory) history_.pop_back();
}

void FeederCore::writeSchedule(JsonVariant out) const {
  switch (schedule_.mode) {
    case Schedule::Mode::Off:
      out["mode"] = "off";
      return;
    case Schedule::Mode::Times: {
      out["mode"] = "times";
      JsonArray times = out["times"].to<JsonArray>();
      for (uint16_t minute : schedule_.times) {
        char text[12];
        std::snprintf(text, sizeof(text), "%02u:%02u", minute / 60u, minute % 60u);
        times.add(text);
      }
      return;
    }
    case Schedule::Mode::Interval:
      out["mode"] = "interval";
      out["everyMin"] = schedule_.everyMin;
      return;
  }
}

void FeederCore::writeHistory(JsonVariant out) const {
  JsonArray list = out.to<JsonArray>();
  for (const Entry& entry : history_) {
    JsonObject item = list.add<JsonObject>();
    item["at"] = entry.at;
    item["by"] = entry.by;
  }
}

std::string FeederCore::save() const {
  JsonDocument doc;
  writeSchedule(doc["schedule"].to<JsonVariant>());
  writeHistory(doc["history"].to<JsonVariant>());
  doc["next"] = next_;
  std::string text;
  serializeJson(doc, text);
  return text;
}

void FeederCore::load(const std::string& text) {
  JsonDocument doc;
  if (deserializeJson(doc, text)) return;
  Schedule parsed;
  if (parse(doc["schedule"], parsed)) return;
  schedule_ = std::move(parsed);
  next_ = doc["next"] | int64_t{0};
  history_.clear();
  for (JsonVariantConst item : doc["history"].as<JsonArrayConst>()) {
    if (history_.size() < kMaxHistory) history_.push_back({item["at"] | int64_t{0}, item["by"] | ""});
  }
}
