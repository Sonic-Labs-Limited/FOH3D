// SHT4x protocol: everything that can be checked without a sensor.
#pragma once
#include <stdint.h>

namespace sht4x {

constexpr uint8_t kAddresses[] = {0x44, 0x45, 0x46};
constexpr uint8_t kMeasureHighPrecision = 0xFD;
constexpr uint32_t kMeasureMs = 10;
constexpr int kReplyBytes = 6;

// CRC-8 over one two-byte word: polynomial 0x31, initial value 0xFF, no final XOR.
inline uint8_t crc8(const uint8_t* word) {
  uint8_t crc = 0xFF;
  for (int i = 0; i < 2; i++) {
    crc ^= word[i];
    for (int bit = 0; bit < 8; bit++) {
      crc = static_cast<uint8_t>((crc & 0x80) ? (crc << 1) ^ 0x31 : crc << 1);
    }
  }
  return crc;
}

// Turns the 6-byte reply into a reading. Returns false, leaving the outputs
// alone, if either CRC is wrong.
inline bool decode(const uint8_t* reply, float offset, float& temperature, float& humidity) {
  if (crc8(reply) != reply[2] || crc8(reply + 3) != reply[5]) return false;
  const uint16_t rawT = static_cast<uint16_t>((reply[0] << 8) | reply[1]);
  const uint16_t rawH = static_cast<uint16_t>((reply[3] << 8) | reply[4]);
  temperature = -45.0f + 175.0f * rawT / 65535.0f + offset;
  const float h = -6.0f + 125.0f * rawH / 65535.0f;
  humidity = h < 0.0f ? 0.0f : h > 100.0f ? 100.0f : h;
  return true;
}

}  // namespace sht4x
