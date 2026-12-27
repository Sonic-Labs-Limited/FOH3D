/*
  Printer tent sensor for the Ender-3 dashboard.
  Board:  D1 Mini ESP32 (Arduino IDE: "WEMOS D1 MINI ESP32")
  Sensor: SHT41 (any SHT4x at address 0x44)

  Wiring   SHT41 VIN -> 3V3     SHT41 GND -> GND
           SHT41 SDA -> IO21    SHT41 SCL -> IO22

  Open http://printer-tent.local/ for the readings. No libraries to install.
*/
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <Wire.h>

const char* WIFI_NAME = "YOUR-WIFI-NAME";      // 2.4 GHz only
const char* WIFI_PASS = "YOUR-WIFI-PASSWORD";
const char* HOST_NAME = "printer-tent";
const float TEMP_OFFSET = 0.0;                 // add this to every temperature, if it reads high or low

const uint8_t SHT4X = 0x44;
const int KEEP = 120;                          // 10 minutes, one reading every 5 seconds
float temps[KEEP], hums[KEEP];
int head = 0, stored = 0;
float temperature = NAN, humidity = NAN;
unsigned long lastRead = 0, lastGood = 0, lastWifi = 0;
bool started = false;
WebServer server(80);

uint8_t crc8(const uint8_t* d) {
  uint8_t c = 0xFF;
  for (int i = 0; i < 2; i++) {
    c ^= d[i];
    for (int b = 0; b < 8; b++) c = (c & 0x80) ? (c << 1) ^ 0x31 : c << 1;
  }
  return c;
}

bool readSensor(float& t, float& h) {
  Wire.beginTransmission(SHT4X);
  Wire.write(0xFD);                            // one high-precision reading
  if (Wire.endTransmission() != 0) return false;
  delay(10);
  uint8_t d[6];
  if (Wire.requestFrom((int)SHT4X, 6) != 6) return false;
  for (int i = 0; i < 6; i++) d[i] = Wire.read();
  if (crc8(d) != d[2] || crc8(d + 3) != d[5]) return false;
  t = -45.0f + 175.0f * ((d[0] << 8) | d[1]) / 65535.0f + TEMP_OFFSET;
  h = constrain(-6.0f + 125.0f * ((d[3] << 8) | d[4]) / 65535.0f, 0.0f, 100.0f);
  return true;
}

String series(const float* v) {
  String s = "[";
  for (int i = 0; i < stored; i++) {
    if (i) s += ',';
    s += String(v[(head - stored + i + KEEP) % KEEP], 1);
  }
  return s + "]";
}

void sendReading() {
  bool ok = lastGood && millis() - lastGood < 30000;
  String s = "{\"ok\":" + String(ok ? "true" : "false");
  s += ",\"temperature\":" + (ok ? String(temperature, 2) : String("null"));
  s += ",\"humidity\":" + (ok ? String(humidity, 1) : String("null"));
  s += ",\"every\":5,\"temperatures\":" + series(temps) + ",\"humidities\":" + series(hums);
  s += ",\"wifi\":" + String(WiFi.RSSI()) + ",\"uptime\":" + String(millis() / 1000) + "}";
  server.sendHeader("Access-Control-Allow-Origin", "*");   // lets the dashboard page read it
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", s);
}

void setup() {
  setCpuFrequencyMhz(80);                      // plenty for this, and it runs cooler
  Serial.begin(115200);
  Wire.begin(21, 22);
  WiFi.mode(WIFI_STA);
  WiFi.setHostname(HOST_NAME);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_NAME, WIFI_PASS);
  server.on("/", sendReading);
  server.onNotFound([]() { server.send(404, "text/plain", "Not found"); });
}

void loop() {
  unsigned long now = millis();
  if (WiFi.status() == WL_CONNECTED) {
    if (!started) {
      started = true;
      server.begin();
      if (MDNS.begin(HOST_NAME)) MDNS.addService("http", "tcp", 80);
      Serial.println("Connected. Readings at http://" + WiFi.localIP().toString() + "/");
    }
    server.handleClient();
    lastWifi = now;
  } else if (now - lastWifi > 60000) {         // stuck offline: start again
    ESP.restart();
  }
  if (now - lastRead >= 5000 || !lastRead) {
    lastRead = now ? now : 1;
    float t, h;
    if (readSensor(t, h)) {
      temperature = t; humidity = h; lastGood = lastRead;
      temps[head] = t; hums[head] = h;
      head = (head + 1) % KEEP;
      if (stored < KEEP) stored++;
      Serial.printf("%.2f C  %.1f %%\n", t, h);
    } else {
      Serial.println("No reading from the SHT41. Check the four wires.");
    }
  }
  delay(2);
}
