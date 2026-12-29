# Tent sensor firmware

Runs on a D1 Mini ESP32 with an SHT41 sensor and serves the readings at `http://printer-tent.local/`. The full specification is in [the brief](../BRIEF.md).

## Wiring

| Sensor pin | ESP32 pin | Wire |
|---|---|---|
| VIN | 3V3 (not 5V) | Red |
| GND | GND | Black |
| SDA | IO21 | Blue |
| SCL | IO22 | Yellow |
| 3Vo | not connected | None |

## First upload

1. Install VS Code with the PlatformIO extension and open this folder.
2. Copy `include/secrets.example.h` to `include/secrets.h`. Fill in the Wi-Fi name (2.4 GHz), the Wi-Fi password and an update password of your choice. Git ignores this file.
3. Connect the board with a USB data cable and run `pio run -e usb -t upload` in a PlatformIO terminal.
4. Run `pio device monitor -e usb` to see the IP address. Press the reset button if nothing appears.

## Later updates

With the board on the same network, run `pio run -e ota -t upload`. If the name is not found, add `--upload-port` and the IP address.

A new version is only kept once it has joined the Wi-Fi. If it cannot, the board returns to the previous version after about a minute.

If you change the update password, the next update over Wi-Fi is refused, because the board still has the old one. Upload that change over USB.

## Calibration

After an hour in the closed case, compare with a separate thermometer. Set `TEMP_OFFSET` in `src/main.cpp` to the difference (negative if the sensor reads high) and upload again.

## Tests without a board

`pio test -e native` checks the sensor calculations, history and JSON on the PC. It needs `g++`.

## Fault finding

| Problem | Try |
|---|---|
| `"ok": false` | Check the four wires. The serial output repeats a message while the sensor is missing |
| Restarts every minute | It cannot join the Wi-Fi. Check `secrets.h`, and that the network is 2.4 GHz |
| `printer-tent.local` not found | Use the IP address, and put it in the dashboard's `config.js` |
| No COM port on the PC | Use a USB data cable, not a charge-only one. Then check the USB serial driver (CH9102) |
| Update over Wi-Fi gets no answer | Allow Python through the PC's firewall, because the board connects back to the PC |
| `Access is denied` or `not owned by the current user` from PlatformIO | Security software may be locking new files. Run the command again |
| Restarts for no clear reason | The first serial line gives the reason. `low voltage` means a weak USB supply or cable |
