# Brief: printer tent temperature and humidity sensor

## What to build

Firmware for a D1 Mini ESP32 that reads an SHT41 sensor and serves the readings as JSON over Wi-Fi. A dashboard for my 3D printer already exists and reads that JSON every 5 seconds. The dashboard is finished, so the firmware must match the format below exactly.

The unit clips to the top bar of an Ender-3 S1 Pro inside a tent. Once built, the case stays shut and it runs all the time from USB power. It must recover from any fault without being touched.

## Starting point

A working draft is in `draft/tent-sensor.ino`, next to this file. Its logic has been checked, but it has never been compiled for an ESP32 or run on real hardware. Use it as a reference. Where it differs from this brief, follow the brief.

## Hardware

| Part | Detail |
|---|---|
| Board | D1 Mini ESP32 (ESP32-WROOM-32, 4 MB flash) |
| Sensor | DollaTek SHT41 breakout, I2C |
| Power | USB, 5 V |

| Sensor pin | ESP32 pin |
|---|---|
| VIN | 3V3 (not 5V) |
| GND | GND |
| SDA | IO21 |
| SCL | IO22 |
| 3Vo | not connected |

The sensor arrives on 28 December 2026. Until then, build and test without it.

## Project setup

- VS Code with PlatformIO, Arduino framework, C++.
- This is part of the FOH3D repository. Put the PlatformIO project in `firmware/`, next to this file, and leave the draft untouched.
- `platformio.ini`: platform `espressif32`, board `wemos_d1_mini32`, framework `arduino`, monitor speed 115200. Pin the platform version once it builds.
- Use only libraries that ship with the ESP32 Arduino core. The sensor protocol is simple enough to write directly.
- Keep the Wi-Fi name, Wi-Fi password and update password in `include/secrets.h`. The repository `.gitignore` already excludes it. Also provide `include/secrets.example.h` with placeholders.
- Do not ask me to paste passwords into the chat. I will fill in `secrets.h` myself.

## Sensor

- Default I2C address `0x44`. At startup, and while there is no working sensor, also try `0x45` and `0x46`. Log the address found.
- Take one high-precision reading every 5 seconds: send command `0xFD`, wait 10 ms, read 6 bytes.
- Bytes are: temperature high, temperature low, CRC, humidity high, humidity low, CRC.
- CRC-8: polynomial `0x31`, initial value `0xFF`, no final XOR. Check value: `0xBE 0xEF` gives `0x92`. Reject the whole reading if either CRC is wrong.
- Temperature in °C = `-45 + 175 * raw / 65535`
- Humidity in % = `-6 + 125 * raw / 65535`, limited to 0 to 100.
- Never use the sensor's built-in heater. It would upset the readings.
- Provide `TEMP_OFFSET` (default `0.0`), added to every temperature, for calibration.
- If readings keep failing, restart the I2C bus and try again. Do not reboot just because the sensor is missing.

## Web output

`GET /` on port 80 returns status 200, `application/json`:

```json
{
  "ok": true,
  "temperature": 27.41,
  "humidity": 38.2,
  "every": 5,
  "temperatures": [27.3, 27.4, 27.4],
  "humidities": [38.4, 38.3, 38.2],
  "wifi": -58,
  "uptime": 86400
}
```

| Field | Rule |
|---|---|
| `ok` | `true` only if the last good reading is less than 30 seconds old |
| `temperature`, `humidity` | Numbers, or `null` when `ok` is `false`. Never `NaN` |
| `every` | Seconds between history entries, always 5 |
| `temperatures`, `humidities` | Last 10 minutes (up to 120 entries), oldest first, same length, one decimal place |
| `wifi` | Signal strength in dBm |
| `uptime` | Seconds since start |

- The dashboard treats the last history entry as "now" and counts back 5 seconds per entry. If there is a gap of more than 30 seconds in good readings, clear the history before adding new ones.
- Headers on every response: `Access-Control-Allow-Origin: *` and `Cache-Control: no-store`. The dashboard cannot read the data without the first one.
- Answer `OPTIONS` requests with 204, the same origin header, `Access-Control-Allow-Methods: GET, OPTIONS` and `Access-Control-Allow-Private-Network: true`.
- With no sensor connected, the page must still work and return `"ok": false`.
- Return 404 for any other path.
- The dashboard gives up after 4 seconds, so replies must be quick.

## Network

- Wi-Fi station mode, 2.4 GHz, DHCP. Hostname `printer-tent`.
- Advertise over mDNS so that `http://printer-tent.local/` works.
- Reconnect automatically. If Wi-Fi has been down for 60 seconds, restart the board.
- Make sure mDNS and the web server still work after a reconnection.
- Local network only: no cloud services, no port forwarding, no outgoing connections.

## Running unattended

- Use the ESP32 task watchdog so that a hang causes a restart.
- Avoid memory use that grows over time. It should run for months.
- `uptime` and the 5-second timer must survive `millis()` rolling over at about 49 days.
- Run the processor at 80 MHz and leave Wi-Fi power saving on. The sensor shares a small case with the board, so less heat means better readings.
- Support over-the-air updates (`ArduinoOTA`), protected by the password in `secrets.h`. Keep the watchdog from interrupting an update. Add a second PlatformIO environment for uploading this way.

## Serial output (115200)

- On start: firmware version and reason for the last restart.
- On Wi-Fi connection: IP address and signal strength.
- Each reading, for example `27.41 C  38.2 %`.
- When the sensor fails: a clear message to check the four wires, at most once every 30 seconds.
- Never print passwords.

## Out of scope

No display, buttons, deep sleep, MQTT, Home Assistant or settings page. Do not change the dashboard.

## Done when

**Today, without the sensor**
1. It compiles with no errors and no warnings from our own code.
2. It uploads over USB and joins the Wi-Fi.
3. `http://printer-tent.local/` and the IP address both return valid JSON with `"ok": false`, `null` readings and empty history.
4. The required headers are present (check with `curl -i`).
5. Turning the Wi-Fi router off for 2 minutes and on again brings it back by itself.
6. An over-the-air update works.

**Once the sensor is fitted**
1. `"ok"` is `true` and the values are sensible.
2. Breathing on the sensor makes the humidity rise.
3. Unplugging the sensor gives `"ok": false` within about 35 seconds. Reconnecting it recovers without a restart. Skip this one if the wires are soldered at both ends.
4. The dashboard shows the tent panels by itself.
5. After an hour in the closed case, compare with a separate thermometer and set `TEMP_OFFSET` if needed.

Only close the case after all of these pass.

## How to work

- Get steps 1 to 4 of the first list working before adding over-the-air updates.
- Compile after each change and fix problems before moving on.
- Tell me when you need me to plug something in, press a button or edit `secrets.h`.
- Say plainly what has been tested on the real board and what has not.
- Finish with a short `README.md`: wiring, first upload, later updates and fault finding.
