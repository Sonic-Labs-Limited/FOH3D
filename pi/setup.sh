#!/bin/bash
# Turns a Raspberry Pi running Pi OS Lite into a full-screen FOH3D display.
# Copy the whole FOH3D folder to the Pi, including dashboard/config.js, then from this folder:
#   sudo bash setup.sh                         screen on this Pi only
#   sudo bash setup.sh --lan                   other devices on the network can open it too
#   sudo bash setup.sh --printer 192.168.1.99  a different printer address
# Safe to run again, for example after updating the dashboard files.
set -euo pipefail

PRINTER=
LAN=
while [ $# -gt 0 ]; do
  case "$1" in
    --lan) LAN=--lan ;;
    --printer) PRINTER="${2:?--printer needs an address}"; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
  shift
done
HERE="$(cd "$(dirname "$0")/../dashboard" && pwd)" || { echo "Cannot find the dashboard folder next to this one."; exit 1; }
if [ -z "$PRINTER" ] && [ -f "$HERE/config.js" ]; then
  PRINTER=$(sed -nE "s/^[[:space:]]*host[[:space:]]*:[[:space:]]*['\"]([^'\"]+).*/\1/p" "$HERE/config.js" | head -1)
fi
[ -n "$PRINTER" ] || { echo "No printer address. Set host in dashboard/config.js, or add --printer ADDRESS"; exit 1; }
[[ "$PRINTER" =~ ^[A-Za-z0-9.:-]+$ ]] || { echo "That printer address does not look right: $PRINTER"; exit 1; }

[ "$(id -u)" = 0 ] || { echo "Run this with sudo: sudo bash setup.sh"; exit 1; }
KIOSK_USER="${SUDO_USER:-}"
if [ -z "$KIOSK_USER" ] || [ "$KIOSK_USER" = root ]; then
  echo "Log in as your normal user and use sudo, not as root."; exit 1
fi
for f in foh3d.html serve.py; do
  [ -f "$HERE/$f" ] || { echo "Missing $f - copy it into $HERE first."; exit 1; }
done
if grep -qs ' / overlay' /proc/mounts; then
  echo "The overlay file system is on, so changes would be lost at reboot."
  echo "Turn it off in raspi-config, reboot, then run this again."; exit 1
fi
MEM=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)
if [ "$MEM" -lt 900 ]; then
  echo "Note: this Pi has ${MEM} MB of memory. A full browser is likely to be slow or unstable; 2 GB or more is better."
fi

# Remove the version from before it was called FOH3D, if there is one
systemctl disable --now printer-screen.service printer-dashboard.service >/dev/null 2>&1 || true
rm -f /etc/systemd/system/printer-{screen,dashboard}.service /etc/chromium*/policies/managed/printer-dashboard.json

echo "== Installing the browser and display software"
apt-get update
BROWSER=chromium
apt-cache show chromium >/dev/null 2>&1 || BROWSER=chromium-browser
apt-get install -y --no-install-recommends cage "$BROWSER" python3 curl fonts-inter fonts-dejavu-core

echo "== Installing the dashboard"
D=/opt/foh3d
mkdir -p "$D"
install -m 644 "$HERE/foh3d.html" "$HERE/serve.py" "$D/"
[ ! -f "$HERE/config.js" ] || install -m 644 "$HERE/config.js" "$D/"
cat > "$D/browser.sh" <<EOF
#!/bin/sh
# Wait for the local page, then show it full screen with a clean profile each time
until curl -fs -m 3 http://localhost:8074/ping >/dev/null; do sleep 1; done
PROFILE="\${XDG_RUNTIME_DIR:-/tmp}/foh3d"
rm -rf "\$PROFILE"
exec $BROWSER --kiosk --ozone-platform=wayland --user-data-dir="\$PROFILE" \\
  --no-first-run --noerrdialogs --disable-session-crashed-bubble --hide-crash-restore-bubble \\
  --disable-features=Translate --password-store=basic --disk-cache-size=20000000 \\
  'http://localhost:8074/?host=$PRINTER'
EOF
chmod 755 "$D/browser.sh"

# An invisible mouse pointer, so there is no arrow in the middle of the screen
mkdir -p /usr/share/icons/blank/cursors
printf '[Icon Theme]\nName=blank\n' > /usr/share/icons/blank/index.theme
python3 - <<'EOF'
import struct
data = b'Xcur' + struct.pack('<3I', 16, 0x10000, 1) + struct.pack('<3I', 0xfffd0002, 24, 28) \
    + struct.pack('<9I', 36, 0xfffd0002, 24, 1, 1, 1, 0, 0, 0) + struct.pack('<I', 0)
for name in ('default', 'left_ptr'):
    open('/usr/share/icons/blank/cursors/' + name, 'wb').write(data)
EOF

# Let this one page talk to the printer without a permission prompt nobody is there to answer
for p in /etc/chromium/policies/managed /etc/chromium-browser/policies/managed; do
  mkdir -p "$p"
  echo '{"LocalNetworkAccessAllowedForUrls":["http://localhost:8074"]}' > "$p/foh3d.json"
done

cat > /etc/systemd/system/foh3d.service <<EOF
[Unit]
Description=FOH3D page

[Service]
User=$KIOSK_USER
ExecStart=/usr/bin/python3 $D/serve.py --printer $PRINTER $LAN
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/foh3d-screen.service <<EOF
[Unit]
Description=FOH3D full screen
After=systemd-user-sessions.service foh3d.service
Wants=foh3d.service
Conflicts=getty@tty1.service
After=getty@tty1.service
StartLimitIntervalSec=0

[Service]
User=$KIOSK_USER
PAMName=login
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
TTYVTDisallocate=yes
StandardInput=tty-fail
StandardOutput=journal
StandardError=journal
UtmpIdentifier=tty1
UtmpMode=user
Environment=XCURSOR_THEME=blank
ExecStart=/usr/bin/cage -d -- $D/browser.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

echo "== Starting at boot"
systemctl daemon-reload
systemctl set-default multi-user.target >/dev/null
systemctl disable getty@tty1.service >/dev/null 2>&1 || true
systemctl enable foh3d.service foh3d-screen.service

if curl -fs -m 5 "http://$PRINTER/server/info" >/dev/null; then echo "Printer found at $PRINTER"
else echo "Warning: no answer from $PRINTER. Check the Pi is on the same network as the printer."; fi
echo
echo "Done. Reboot to start it:  sudo reboot"
echo "If the screen stays blank:  journalctl -u foh3d-screen -u foh3d -b --no-pager | tail -40"
