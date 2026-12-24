// 給餌の予定と記録。Arduino に依存しない。設計は docs/04-firmware.md
#pragma once

#include <ArduinoJson.h>

#include <cstdint>
#include <deque>
#include <string>
#include <vector>

struct Schedule {
  enum class Mode { Off, Times, Interval };
  Mode mode = Mode::Off;
  /// 0:00 からの分。昇順で重複なし
  std::vector<uint16_t> times;
  uint16_t everyMin = 0;
};

class FeederCore {
 public:
  enum class Due { None, Feed, Missed };

  static constexpr size_t kMaxTimes = 10;
  static constexpr size_t kMaxHistory = 10;
  static constexpr uint16_t kMaxEveryMin = 7 * 24 * 60;
  /// 時刻指定の給餌を、遅れても実行する上限（秒）
  static constexpr int64_t kGraceSec = 30 * 60;
  static constexpr int64_t kUtcOffsetSec = 9 * 3600;

  /// 正しければ反映して nullptr を、誤りなら何も変えずに理由を返す。now は UTC の秒、時刻が未取得なら 0
  const char* setSchedule(JsonVariantConst json, int64_t now);
  /// 予定の時刻を過ぎていれば Feed か Missed を 1 回だけ返し、次の予定へ進める
  Due check(int64_t now);
  void record(int64_t at, const char* by);

  void writeSchedule(JsonVariant out) const;
  void writeHistory(JsonVariant out) const;
  /// 次の給餌の時刻（UTC の秒）。なければ 0
  int64_t next() const { return next_; }

  std::string save() const;
  void load(const std::string& text);

 private:
  struct Entry {
    int64_t at;
    std::string by;
  };

  static const char* parse(JsonVariantConst json, Schedule& out);
  int64_t nextAfter(int64_t now) const;

  Schedule schedule_;
  int64_t next_ = 0;
  std::deque<Entry> history_;
};
