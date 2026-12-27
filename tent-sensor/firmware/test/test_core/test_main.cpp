// Runs on the PC, no board or sensor needed: pio test -e native
#include <Readings.h>
#include <Sht4x.h>
#include <string.h>
#include <unity.h>

void setUp() {}
void tearDown() {}

static char json[2048];

static void makeReply(uint16_t rawT, uint16_t rawH, uint8_t* r) {
  r[0] = rawT >> 8; r[1] = rawT & 0xFF; r[2] = sht4x::crc8(r);
  r[3] = rawH >> 8; r[4] = rawH & 0xFF; r[5] = sht4x::crc8(r + 3);
}

static void crc_matches_check_value() {
  const uint8_t word[] = {0xBE, 0xEF};
  TEST_ASSERT_EQUAL_HEX8(0x92, sht4x::crc8(word));
}

static void decode_converts_and_limits() {
  uint8_t r[6];
  float t, h;
  makeReply(0, 0, r);
  TEST_ASSERT_TRUE(sht4x::decode(r, 0, t, h));
  TEST_ASSERT_FLOAT_WITHIN(0.001f, -45, t);
  TEST_ASSERT_EQUAL_FLOAT(0, h);
  makeReply(65535, 65535, r);
  TEST_ASSERT_TRUE(sht4x::decode(r, 0, t, h));
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 130, t);
  TEST_ASSERT_EQUAL_FLOAT(100, h);
  makeReply(0x6666, 0x6666, r);  // two fifths of full scale
  TEST_ASSERT_TRUE(sht4x::decode(r, -1.5f, t, h));
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 23.5f, t);
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 44, h);
}

static void decode_rejects_any_flipped_bit() {
  for (int bit = 0; bit < 48; bit++) {
    uint8_t r[6];
    makeReply(0x6789, 0x5432, r);
    r[bit / 8] ^= 1 << (bit % 8);
    float t = 1, h = 2;
    TEST_ASSERT_FALSE(sht4x::decode(r, 0, t, h));
    TEST_ASSERT_EQUAL_FLOAT(1, t);
    TEST_ASSERT_EQUAL_FLOAT(2, h);
  }
}

static void json_without_sensor() {
  Readings r;
  TEST_ASSERT_GREATER_THAN(0, r.toJson(json, sizeof json, 12999, -58));
  TEST_ASSERT_EQUAL_STRING(
      "{\"ok\":false,\"temperature\":null,\"humidity\":null,\"every\":5,"
      "\"temperatures\":[],\"humidities\":[],\"wifi\":-58,\"uptime\":12}", json);
}

static void json_with_readings() {
  Readings r;
  r.add(27.3f, 38.4f, 0);  // a reading at time zero still counts
  TEST_ASSERT_TRUE(r.ok(0));
  r.add(27.41f, 38.2f, 5000);
  const size_t n = r.toJson(json, sizeof json, 6000, -58);
  TEST_ASSERT_EQUAL_STRING(
      "{\"ok\":true,\"temperature\":27.41,\"humidity\":38.2,\"every\":5,"
      "\"temperatures\":[27.3,27.4],\"humidities\":[38.4,38.2],\"wifi\":-58,\"uptime\":6}", json);
  TEST_ASSERT_EQUAL(strlen(json), n);
}

static void goes_stale_at_30_seconds() {
  Readings r;
  r.add(20, 40, 1000);
  TEST_ASSERT_TRUE(r.ok(30999));
  TEST_ASSERT_FALSE(r.ok(31000));
  r.toJson(json, sizeof json, 31000, -58);
  TEST_ASSERT_NOT_NULL(strstr(json, "\"ok\":false,\"temperature\":null,\"humidity\":null"));
}

static void long_gap_clears_history() {
  Readings r;
  r.add(20, 40, 0);
  r.add(21, 41, 30000);  // exactly 30 s: kept
  TEST_ASSERT_EQUAL(2, r.count());
  r.add(22, 42, 60001);  // more than 30 s: cleared first
  TEST_ASSERT_EQUAL(1, r.count());
  r.toJson(json, sizeof json, 60001, -58);
  TEST_ASSERT_NOT_NULL(strstr(json, "\"temperatures\":[22.0],\"humidities\":[42.0]"));
}

static void history_keeps_newest_120_oldest_first() {
  Readings r;
  for (int i = 0; i < 125; i++) r.add(i, 50, i * kEveryMs);
  TEST_ASSERT_EQUAL(120, r.count());
  r.toJson(json, sizeof json, 124 * kEveryMs, -58);
  TEST_ASSERT_NOT_NULL(strstr(json, "\"temperatures\":[5.0,6.0,"));
  TEST_ASSERT_NOT_NULL(strstr(json, ",123.0,124.0],\"humidities\""));
}

static void works_past_the_49_day_millis_rollover() {
  Readings r;
  const int64_t rollover = 4294967296LL;
  r.add(20, 40, rollover - 2000);
  r.add(21, 41, rollover + 3000);
  TEST_ASSERT_EQUAL(2, r.count());
  TEST_ASSERT_TRUE(r.ok(rollover + 4000));
  r.toJson(json, sizeof json, rollover + 4000, -58);
  TEST_ASSERT_NOT_NULL(strstr(json, "\"uptime\":4294971}"));
}

static void longest_reply_fits_and_overflow_is_caught() {
  Readings r;
  for (int i = 0; i < 120; i++) r.add(-145.55f, 100, i * kEveryMs);
  const int64_t tenYears = 315360000000LL;
  r.add(-145.55f, 100, 120 * kEveryMs);
  const size_t n = r.toJson(json, sizeof json, 120 * kEveryMs, -100);
  TEST_ASSERT_GREATER_THAN(0, n);
  TEST_ASSERT_LESS_THAN(sizeof json - 100, n);
  TEST_ASSERT_GREATER_THAN(0, r.toJson(json, sizeof json, tenYears, -100));
  TEST_ASSERT_EQUAL(0, r.toJson(json, n, 120 * kEveryMs, -100));  // one byte short
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(crc_matches_check_value);
  RUN_TEST(decode_converts_and_limits);
  RUN_TEST(decode_rejects_any_flipped_bit);
  RUN_TEST(json_without_sensor);
  RUN_TEST(json_with_readings);
  RUN_TEST(goes_stale_at_30_seconds);
  RUN_TEST(long_gap_clears_history);
  RUN_TEST(history_keeps_newest_120_oldest_first);
  RUN_TEST(works_past_the_49_day_millis_rollover);
  RUN_TEST(longest_reply_fits_and_overflow_is_caught);
  return UNITY_END();
}
