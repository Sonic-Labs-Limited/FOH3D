// The latest reading, the last 10 minutes of history, and the JSON made from them.
// Fixed size, no heap. Times are 64-bit milliseconds since start, so they never roll over.
#pragma once
#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

constexpr int kEverySeconds = 5;
constexpr int64_t kEveryMs = kEverySeconds * 1000;
constexpr int64_t kStaleMs = 30000;

class Readings {
 public:
  static constexpr int kKeep = 120;  // 10 minutes

  void add(float temperature, float humidity, int64_t now) {
    // The dashboard counts back 5 seconds per entry, so history must not span a long gap.
    if (hasReading_ && now - lastGood_ > kStaleMs) count_ = head_ = 0;
    temperatures_[head_] = temperature;
    humidities_[head_] = humidity;
    head_ = (head_ + 1) % kKeep;
    if (count_ < kKeep) count_++;
    temperature_ = temperature;
    humidity_ = humidity;
    lastGood_ = now;
    hasReading_ = true;
  }

  bool ok(int64_t now) const { return hasReading_ && now - lastGood_ < kStaleMs; }
  int count() const { return count_; }

  // Writes the reply into out. Returns its length, or 0 if it does not fit.
  size_t toJson(char* out, size_t size, int64_t now, int wifi) const {
    Writer w{out, size, 0, true};
    if (ok(now)) {
      w.print("{\"ok\":true,\"temperature\":%.2f,\"humidity\":%.1f", static_cast<double>(temperature_),
              static_cast<double>(humidity_));
    } else {
      w.print("{\"ok\":false,\"temperature\":null,\"humidity\":null");
    }
    w.print(",\"every\":%d,\"temperatures\":[", kEverySeconds);
    series(w, temperatures_);
    w.print("],\"humidities\":[");
    series(w, humidities_);
    w.print("],\"wifi\":%d,\"uptime\":%lu}", wifi, static_cast<unsigned long>(now / 1000));
    return w.fits ? w.used : 0;
  }

 private:
  struct Writer {
    char* out;
    size_t size, used;
    bool fits;

    __attribute__((format(printf, 2, 3))) void print(const char* format, ...) {
      if (!fits) return;
      va_list args;
      va_start(args, format);
      const int n = vsnprintf(out + used, size - used, format, args);
      va_end(args);
      if (n < 0 || static_cast<size_t>(n) >= size - used) {
        fits = false;
      } else {
        used += static_cast<size_t>(n);
      }
    }
  };

  void series(Writer& w, const float* values) const {
    for (int i = 0; i < count_; i++) {
      const int at = (head_ - count_ + i + kKeep) % kKeep;
      w.print(i ? ",%.1f" : "%.1f", static_cast<double>(values[at]));
    }
  }

  float temperatures_[kKeep] = {}, humidities_[kKeep] = {};
  float temperature_ = 0, humidity_ = 0;
  int head_ = 0, count_ = 0;
  int64_t lastGood_ = 0;
  bool hasReading_ = false;
};
