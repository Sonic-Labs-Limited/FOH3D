// Printer tent temperature and humidity sensor. See ../BRIEF.md.
#include <Arduino.h>
#include <ArduinoOTA.h>
#include <ESPmDNS.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_http_server.h>
#include <esp_ota_ops.h>
#include <esp_task_wdt.h>
#include <esp_timer.h>

#include <atomic>

#include "Readings.h"
#include "Sht4x.h"
#include "secrets.h"

static const char* const kVersion = "1.0.0";
static const char* const kHostName = "printer-tent";
static constexpr float TEMP_OFFSET = -1.7f;  // added to every temperature, for calibration

static constexpr int kSda = 21, kScl = 22;
static constexpr int kFailuresBeforeBusRestart = 3;
static constexpr int64_t kSensorWarningMs = 30000;
static constexpr int64_t kWifiDownMs = 60000;
static constexpr int64_t kServerCheckMs = 10000, kServerStuckMs = 60000;
static constexpr uint32_t kWatchdogSeconds = 15;

// Milliseconds since start. 64-bit, so unlike millis() it does not roll over after 49 days.
static int64_t nowMs() { return esp_timer_get_time() / 1000; }

static void restart(const char* why) {
  Serial.printf("Restarting: %s\n", why);
  Serial.flush();
  ESP.restart();
}

// ---------- Readings, shared between the main loop and the web server task ----------

static Readings readings;
static SemaphoreHandle_t readingsLock;

// ---------- Sensor ----------

static uint8_t sensorAddress = 0;  // 0 while there is no working sensor
static int sensorFailures = 0;

static void startBus() {
  Wire.end();
  // If the sensor was cut off mid-reply it can hold SDA low. Clocking SCL frees it.
  pinMode(kSda, INPUT_PULLUP);
  pinMode(kScl, OUTPUT_OPEN_DRAIN);
  for (int i = 0; i < 9; i++) {
    digitalWrite(kScl, LOW);
    delayMicroseconds(5);
    digitalWrite(kScl, HIGH);
    delayMicroseconds(5);
  }
  Wire.begin(kSda, kScl, 100000);
  Wire.setTimeOut(50);
}

static bool readFrom(uint8_t address, float& temperature, float& humidity) {
  Wire.beginTransmission(address);
  Wire.write(sht4x::kMeasureHighPrecision);
  if (Wire.endTransmission() != 0) return false;
  delay(sht4x::kMeasureMs);
  uint8_t reply[sht4x::kReplyBytes];
  if (Wire.requestFrom(static_cast<int>(address), sht4x::kReplyBytes) != sht4x::kReplyBytes) return false;
  for (uint8_t& b : reply) b = static_cast<uint8_t>(Wire.read());
  return sht4x::decode(reply, TEMP_OFFSET, temperature, humidity);
}

static bool readSensor(float& temperature, float& humidity) {
  if (sensorAddress) return readFrom(sensorAddress, temperature, humidity);
  for (uint8_t address : sht4x::kAddresses) {
    if (readFrom(address, temperature, humidity)) {
      sensorAddress = address;
      Serial.printf("Sensor found at 0x%02X\n", address);
      return true;
    }
  }
  return false;
}

static void takeReading(int64_t now) {
  static int64_t lastWarning = -kSensorWarningMs;
  float temperature, humidity;
  if (readSensor(temperature, humidity)) {
    sensorFailures = 0;
    xSemaphoreTake(readingsLock, portMAX_DELAY);
    readings.add(temperature, humidity, now);
    xSemaphoreGive(readingsLock);
    Serial.printf("%.2f C  %.1f %%\n", temperature, humidity);
    return;
  }
  if (now - lastWarning >= kSensorWarningMs) {
    lastWarning = now;
    Serial.println("No reading from the SHT41. Check the four wires: VIN-3V3, GND-GND, SDA-IO21, SCL-IO22.");
  }
  if (++sensorFailures >= kFailuresBeforeBusRestart) {
    sensorFailures = 0;
    sensorAddress = 0;
    startBus();
  }
}

// ---------- Web server ----------
// The ESP-IDF server that ships with the core. Unlike WebServer, an idle connection
// (browsers open spare ones) does not hold up other requests.

static httpd_handle_t server = nullptr;
static std::atomic<bool> serverAlive{false};

static void commonHeaders(httpd_req_t* request) {
  httpd_resp_set_hdr(request, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(request, "Cache-Control", "no-store");
}

static esp_err_t sendReadings(httpd_req_t* request) {
  // Static to keep them off the stack. Safe because the server runs one handler at a time.
  static Readings copy;
  static char json[2048];
  xSemaphoreTake(readingsLock, portMAX_DELAY);
  copy = readings;
  xSemaphoreGive(readingsLock);
  const size_t length = copy.toJson(json, sizeof json, nowMs(), WiFi.RSSI());
  commonHeaders(request);
  if (!length) {
    httpd_resp_set_status(request, "500 Internal Server Error");
    return httpd_resp_send(request, nullptr, 0);
  }
  httpd_resp_set_type(request, "application/json");
  return httpd_resp_send(request, json, static_cast<ssize_t>(length));
}

static esp_err_t sendOptions(httpd_req_t* request) {
  commonHeaders(request);
  httpd_resp_set_status(request, "204 No Content");
  httpd_resp_set_hdr(request, "Access-Control-Allow-Methods", "GET, OPTIONS");
  httpd_resp_set_hdr(request, "Access-Control-Allow-Private-Network", "true");
  return httpd_resp_send(request, nullptr, 0);
}

static esp_err_t sendError(httpd_req_t* request, httpd_err_code_t error) {
  // OPTIONS is accepted on every path, so the server calls an unknown path "wrong method".
  const bool isRoot = request->uri[0] == '/' && (request->uri[1] == '\0' || request->uri[1] == '?');
  if (error == HTTPD_405_METHOD_NOT_ALLOWED && !isRoot) error = HTTPD_404_NOT_FOUND;
  const char* status = error == HTTPD_404_NOT_FOUND            ? "404 Not Found"
                       : error == HTTPD_405_METHOD_NOT_ALLOWED ? "405 Method Not Allowed"
                                                               : "400 Bad Request";
  commonHeaders(request);
  httpd_resp_set_status(request, status);
  httpd_resp_set_type(request, "text/plain");
  httpd_resp_sendstr(request, status);
  return ESP_FAIL;  // closes this connection
}

static void startServer() {
  httpd_config_t config = HTTPD_DEFAULT_CONFIG();
  config.lru_purge_enable = true;  // a new visitor replaces the oldest idle connection
  config.recv_wait_timeout = 2;
  config.send_wait_timeout = 2;
  config.uri_match_fn = httpd_uri_match_wildcard;
  if (httpd_start(&server, &config) != ESP_OK) restart("the web server did not start");

  httpd_uri_t get = {};
  get.uri = "/";
  get.method = HTTP_GET;
  get.handler = sendReadings;
  httpd_register_uri_handler(server, &get);

  httpd_uri_t options = {};
  options.uri = "/*";
  options.method = HTTP_OPTIONS;
  options.handler = sendOptions;
  httpd_register_uri_handler(server, &options);

  for (int code = 0; code < HTTPD_ERR_CODE_MAX; code++) {
    httpd_register_err_handler(server, static_cast<httpd_err_code_t>(code), sendError);
  }
}

// The task watchdog covers the main loop. This does the same for the server's own task.
static void checkServer(int64_t now) {
  static int64_t lastCheck = 0, lastAlive = 0;
  if (serverAlive.exchange(false)) lastAlive = now;
  if (now - lastAlive > kServerStuckMs) restart("the web server stopped responding");
  if (now - lastCheck < kServerCheckMs) return;
  lastCheck = now;
  httpd_queue_work(server, [](void*) { serverAlive = true; }, nullptr);
}

// ---------- Updates over Wi-Fi ----------

// Tells the core not to accept a new version as soon as it starts. It is accepted once it has
// joined the Wi-Fi (see checkWifi). If it restarts before that, the old version comes back.
extern "C" bool verifyRollbackLater() { return true; }

static void startUpdates() {
  ArduinoOTA.setHostname(kHostName);
  ArduinoOTA.setPassword(UPDATE_PASSWORD);
  ArduinoOTA.setMdnsEnabled(false);  // checkWifi looks after mDNS
  ArduinoOTA.onStart([] { Serial.println("Update started"); });
  // An update holds up the main loop, so feed the watchdog, but only while data is arriving.
  ArduinoOTA.onProgress([](unsigned int, unsigned int) { esp_task_wdt_reset(); });
  ArduinoOTA.onEnd([] { Serial.println("Update finished"); });
  ArduinoOTA.onError([](ota_error_t error) {
    Serial.printf("Update failed: %s\n", error == OTA_AUTH_ERROR ? "wrong password" : "try again");
    serverAlive = true;  // the server could not be checked meanwhile, so do not count that time
  });
  ArduinoOTA.begin();
}

// ---------- Network ----------

static std::atomic<bool> gotAddress{false};

static void startWifi() {
  WiFi.persistent(false);
  WiFi.setHostname(kHostName);  // only takes effect if set before the mode
  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t) { gotAddress = true; }, ARDUINO_EVENT_WIFI_STA_GOT_IP);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(true);  // power saving on: less heat next to the sensor
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
}

static void checkWifi(int64_t now) {
  static int64_t lastOnline = 0;
  if (gotAddress.exchange(false)) {
    Serial.printf("Wi-Fi connected: http://%s/  %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
    MDNS.end();  // start afresh after every reconnection
    if (MDNS.begin(kHostName)) {
      MDNS.addService("http", "tcp", 80);
      MDNS.enableArduino(3232, true);
    } else {
      Serial.println("mDNS did not start. Use the IP address.");
    }
    esp_ota_mark_app_valid_cancel_rollback();  // this version works, so keep it
  }
  if (WiFi.status() == WL_CONNECTED) {
    lastOnline = now;
  } else if (now - lastOnline > kWifiDownMs) {
    restart("no Wi-Fi for 60 seconds. If this repeats, check the name and password in secrets.h.");
  }
}

// ---------- Start and loop ----------

static const char* resetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "power on";
    case ESP_RST_EXT: return "reset pin";
    case ESP_RST_SW: return "restarted by the firmware";
    case ESP_RST_PANIC: return "crash";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT: return "watchdog (something hung)";
    case ESP_RST_BROWNOUT: return "low voltage (check the USB supply)";
    default: return "unknown";
  }
}

void setup() {
  Serial.begin(115200);
  Serial.printf("\nPrinter tent sensor %s, %lu MHz. Last restart: %s\n", kVersion,
                static_cast<unsigned long>(getCpuFrequencyMhz()), resetReason());

  esp_task_wdt_config_t watchdog = {};
  watchdog.timeout_ms = kWatchdogSeconds * 1000;
  watchdog.idle_core_mask = 1 << 0;  // keep the core's own check on processor core 0, where Wi-Fi runs
  watchdog.trigger_panic = true;  // restart if the main loop hangs
  // The core may have started the watchdog already, in which case it only needs new settings.
  if (esp_task_wdt_reconfigure(&watchdog) != ESP_OK) ESP_ERROR_CHECK(esp_task_wdt_init(&watchdog));
  ESP_ERROR_CHECK(esp_task_wdt_add(nullptr));

  readingsLock = xSemaphoreCreateMutex();
  startBus();
  startWifi();
  startServer();
  startUpdates();
}

void loop() {
  static int64_t nextReading = 0;
  esp_task_wdt_reset();
  const int64_t now = nowMs();
  checkWifi(now);
  checkServer(now);
  ArduinoOTA.handle();
  if (now >= nextReading) {
    nextReading += kEveryMs;  // from the due time, so the 5 seconds do not drift
    if (nextReading <= now) nextReading = now + kEveryMs;
    takeReading(now);
  }
  delay(10);
}
