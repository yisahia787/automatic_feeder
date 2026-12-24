// 28BYJ-48 ステッピングモーター。loop() を止めないよう専用のタスクで回す
#pragma once

#include <Arduino.h>

#include <atomic>

class Motor {
 public:
  static constexpr int kStepsPerRevolution = 2048;

  void begin();
  /// 回し始める。動作中なら何もせず false を返す
  bool move(int steps);
  bool busy() const { return steps_ != 0; }

 private:
  void run();

  std::atomic<int> steps_{0};
  TaskHandle_t task_ = nullptr;
  uint8_t phase_ = 0;
};
