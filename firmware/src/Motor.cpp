#include "Motor.h"

namespace {
// ドライバーの IN1, IN3, IN2, IN4 の順。元のスケッチの Stepper(2048, 14, 26, 27, 25) と同じ並び
constexpr uint8_t kPins[4] = {14, 26, 27, 25};
constexpr uint8_t kPhases[4][4] = {{1, 0, 1, 0}, {0, 1, 1, 0}, {0, 1, 0, 1}, {1, 0, 0, 1}};
// 1 ステップ 3 ms で約 9.8 RPM。元の 10 RPM とほぼ同じ
constexpr TickType_t kStepTicks = pdMS_TO_TICKS(3);
}  // namespace

void Motor::begin() {
  for (uint8_t pin : kPins) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
  xTaskCreate([](void* self) { static_cast<Motor*>(self)->run(); }, "motor", 2048, this, 2, &task_);
}

bool Motor::move(int steps) {
  if (steps == 0 || busy()) return false;
  steps_ = steps;
  xTaskNotifyGive(task_);
  return true;
}

void Motor::run() {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    const int steps = steps_;
    const uint8_t advance = steps > 0 ? 1 : 3;
    TickType_t wake = xTaskGetTickCount();
    for (int i = abs(steps); i > 0; i--) {
      phase_ = (phase_ + advance) % 4;
      for (int pin = 0; pin < 4; pin++) digitalWrite(kPins[pin], kPhases[phase_][pin]);
      vTaskDelayUntil(&wake, kStepTicks);
    }
    // 発熱を防ぐため、止まっている間は通電しない
    for (uint8_t pin : kPins) digitalWrite(pin, LOW);
    steps_ = 0;
  }
}
