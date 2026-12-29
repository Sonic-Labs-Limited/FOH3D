# FOH3D

Front of house for your 3D printer: a live, unattended screen for Klipper printers, by Sonic Labs.

![The FOH3D screen during a print](docs/screen.png)

*A real print on the Ender-3 S1 Pro. The tent temperature and humidity panels appear once the sensor is connected.*

- Live camera, and a 3D view of the print that builds up as it happens
- Progress, layer, speed, flow, filament, cost and finish time
- Nozzle and bed temperatures, plus an optional tent temperature and humidity sensor
- Alerts for problems, a finished screen, and an idle screen with recent prints
- Runs on a Windows PC, or full screen on a Raspberry Pi

It only reads from the printer. It never sends it commands.

Built for a Creality Ender-3 S1 Pro with a Sonic Pad. It should work with other printers that run Klipper with Moonraker, but that has not been tested.

## What is where

| Folder | What it holds |
|---|---|
| `dashboard/` | The screen itself and the small server that runs it |
| `dashboard/src/` | The source for the page. Edit here, then run `build.py` |
| `dashboard/dev/` | A pretend printer for testing |
| `pi/` | Sets up a Raspberry Pi, or an SD card for one, as a full-screen display |
| `tent-sensor/` | ESP32 temperature and humidity sensor: firmware and 3D-printed case |

## Run it on a PC

You need Python 3 and a browser. There is nothing else to install.

1. In `dashboard/`, copy `config.example.js` to `config.js` and set your printer's address.
2. On Windows, double-click `Start FOH3D.cmd`. On anything else, run `python3 serve.py --open`.
3. If the browser asks to use devices on your local network, choose **Allow**.

Do not make it reachable from the internet. It has no login.

## Run it on a Raspberry Pi

Use Raspberry Pi OS Lite, ideally on a Pi with 2 GB of memory or more. It has been tested on a Pi 4 B.

### A new SD card

The Pi installs everything by itself the first time it starts. Set up `dashboard/config.js` first, as above.

1. Use Raspberry Pi Imager to write **Raspberry Pi OS Lite (64-bit)** to the card, without any custom settings.
2. In `pi/`, run `python prepare-card.py D:`, using the letter of the card's `bootfs` drive. It asks for a login password for the Pi.
3. Put the card in the Pi, connect the screen, and switch it on. It needs the internet, and restarts into FOH3D when it is done.

The Wi-Fi password is stored on the card in readable form, so look after it. The language, keyboard, time zone and Wi-Fi country are set for the UK in `prepare-card.py`.

### A Pi that is already set up

Copy the whole folder over, including your `config.js` (a `git clone` will not bring it), then:

```
cd FOH3D/pi
sudo bash setup.sh
sudo reboot
```

Run `setup.sh` again after any update.

### Try it without a printer

`dashboard/dev/pi-demo.ps1` shows the pretend printer on the Pi's screen. The instructions are at the top of the file.

## Tent sensor

An SHT41 sensor and a D1 Mini ESP32 in a snap-fit case that clips to the printer's 20 mm top bar.

![The sensor case](docs/tent-case.png)

1. Print `TEST-FIRST-bar-fit.stl` from `tent-sensor/case/stl/` and check it snaps onto the bar.
2. Print one matching body and lid: `usb-left` or `usb-right`, depending on which side the cable should come out. Use 0.2 mm layers, 4 walls, 30% infill and no supports.
3. Load the firmware, fit the boards, and check the readings before clicking it shut.

The firmware is still being written: see [the brief](tent-sensor/BRIEF.md).

## Changing the page

Edit the files in `dashboard/src/`, then run `python build.py` there. Do not edit `foh3d.html` directly, as the build overwrites it.

## Licence

You can use, change and share FOH3D for free, but you cannot sell it. The terms are the [MIT License with the Commons Clause](LICENSE).

**The Sonic Labs name, logo and icon are not included.** If you share a changed version, replace `logo.svg` and `icon.svg` in `dashboard/src/` with your own and run `build.py`.

The Inter and Space Grotesk fonts are under the SIL Open Font License: see `dashboard/src/fonts/`.
