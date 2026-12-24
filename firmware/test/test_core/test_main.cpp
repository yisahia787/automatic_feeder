#include <FeederCore.h>
#include <unity.h>

using Due = FeederCore::Due;

// 2026-12-24 00:00 JST
constexpr int64_t DAY = 1798038000;
constexpr int64_t at(int hour, int minute = 0, int second = 0) { return DAY + hour * 3600 + minute * 60 + second; }

const char* set(FeederCore& feeder, const char* json, int64_t now) {
  JsonDocument doc;
  deserializeJson(doc, json);
  return feeder.setSchedule(doc, now);
}

void check(Due expected, Due actual) { TEST_ASSERT_EQUAL_INT(static_cast<int>(expected), static_cast<int>(actual)); }

void setUp() {}
void tearDown() {}

void test_times_fire_once_in_order() {
  FeederCore f;
  TEST_ASSERT_NULL(set(f, R"({"mode":"times","times":["18:00","07:30","18:00"]})", at(7)));
  TEST_ASSERT_EQUAL_INT64(at(7, 30), f.next());
  check(Due::None, f.check(at(7, 29, 59)));
  check(Due::Feed, f.check(at(7, 30)));
  check(Due::None, f.check(at(7, 30, 1)));
  check(Due::Feed, f.check(at(18, 0, 5)));
  TEST_ASSERT_EQUAL_INT64(at(24 + 7, 30), f.next());
}

void test_midnight() {
  FeederCore f;
  set(f, R"({"mode":"times","times":["00:00"]})", at(23, 59, 59));
  TEST_ASSERT_EQUAL_INT64(at(24), f.next());
  check(Due::Feed, f.check(at(24)));
  TEST_ASSERT_EQUAL_INT64(at(48), f.next());
}

void test_setting_at_the_same_time_waits_until_tomorrow() {
  FeederCore f;
  set(f, R"({"mode":"times","times":["08:00"]})", at(8, 0, 10));
  TEST_ASSERT_EQUAL_INT64(at(32), f.next());
}

void test_late_times_are_missed_after_grace() {
  FeederCore f;
  set(f, R"({"mode":"times","times":["08:00","20:00"]})", at(7));
  check(Due::Feed, f.check(at(8, 30)));
  check(Due::Missed, f.check(at(20, 30, 1)));
  check(Due::None, f.check(at(20, 30, 2)));
}

void test_interval() {
  FeederCore f;
  TEST_ASSERT_NULL(set(f, R"({"mode":"interval","everyMin":1500})", at(8)));
  TEST_ASSERT_EQUAL_INT64(at(33), f.next());
  // 長い停電の後でも、給餌は 1 回だけ
  check(Due::Feed, f.check(at(100)));
  TEST_ASSERT_EQUAL_INT64(at(125), f.next());
  check(Due::None, f.check(at(100, 0, 1)));
}

void test_without_clock_waits() {
  FeederCore f;
  set(f, R"({"mode":"interval","everyMin":60})", 0);
  TEST_ASSERT_EQUAL_INT64(0, f.next());
  check(Due::None, f.check(0));
  check(Due::None, f.check(at(8)));
  TEST_ASSERT_EQUAL_INT64(at(9), f.next());
}

void test_off() {
  FeederCore f;
  set(f, R"({"mode":"times","times":["08:00"]})", at(7));
  TEST_ASSERT_NULL(set(f, R"({"mode":"off"})", at(7)));
  TEST_ASSERT_EQUAL_INT64(0, f.next());
  check(Due::None, f.check(at(8)));
}

void test_bad_input_changes_nothing() {
  FeederCore f;
  set(f, R"({"mode":"times","times":["08:00"]})", at(7));
  for (const char* bad : {R"({})", R"({"mode":"x"})", R"({"mode":"times"})", R"({"mode":"times","times":[]})",
                          R"({"mode":"times","times":["24:00"]})", R"({"mode":"times","times":["8:00"]})",
                          R"({"mode":"times","times":[800]})", R"({"mode":"interval"})",
                          R"({"mode":"times","times":["01:00","01:00","01:00","01:00","01:00","01:00","01:00","01:00","01:00","01:00","01:00"]})",
                          R"({"mode":"interval","everyMin":0})", R"({"mode":"interval","everyMin":10081})",
                          R"({"mode":"interval","everyMin":1.5})"}) {
    TEST_ASSERT_NOT_NULL_MESSAGE(set(f, bad, at(7)), bad);
  }
  TEST_ASSERT_EQUAL_INT64(at(8), f.next());
}

void test_save_and_load() {
  FeederCore a;
  set(a, R"({"mode":"times","times":["08:00","20:00"]})", at(7));
  for (int i = 0; i < 12; i++) a.record(at(0, i), "manual");
  FeederCore b;
  b.load(a.save());
  TEST_ASSERT_EQUAL_STRING(a.save().c_str(), b.save().c_str());
  JsonDocument history;
  b.writeHistory(history.to<JsonVariant>());
  TEST_ASSERT_EQUAL_INT(10, history.size());
  TEST_ASSERT_EQUAL_INT64(at(0, 11), history[0]["at"].as<int64_t>());
  // 再起動をまたいでも予定を引き継ぐ
  check(Due::Feed, b.check(at(8, 5)));
}

void test_load_ignores_broken_data() {
  FeederCore f;
  f.load("");
  f.load("{");
  f.load("{\"schedule\":{\"mode\":\"times\"},\"next\":1}");
  check(Due::None, f.check(at(8)));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_times_fire_once_in_order);
  RUN_TEST(test_midnight);
  RUN_TEST(test_setting_at_the_same_time_waits_until_tomorrow);
  RUN_TEST(test_late_times_are_missed_after_grace);
  RUN_TEST(test_interval);
  RUN_TEST(test_without_clock_waits);
  RUN_TEST(test_off);
  RUN_TEST(test_bad_input_changes_nothing);
  RUN_TEST(test_save_and_load);
  RUN_TEST(test_load_ignores_broken_data);
  return UNITY_END();
}
