#!/bin/bash
# Installs FOH3D the first time the Pi starts. prepare-card.py puts this on the SD card.
# Keeps trying until it works, then never runs again.
SRC=/boot/firmware/foh3d
DONE=/var/lib/foh3d-installed
KIOSK=foh3d
LOG=/var/log/foh3d-setup.log
say() { echo "$(date '+%F %T') $*" >> "$LOG"; printf '\r\n[FOH3D] %s\r\n' "$*" > /dev/tty1 2>/dev/null || true; }

[ ! -e "$DONE" ] || exit 0
echo 'DPkg::Lock::Timeout "300";' > /etc/apt/apt.conf.d/90foh3d
say "Setting up the printer screen. This takes several minutes. Please leave it switched on."

until id "$KIOSK" >/dev/null 2>&1; do sleep 2; done
n=0
until curl -fsS -m 10 -o /dev/null http://deb.debian.org/debian/dists/trixie/InRelease 2>>"$LOG" \
      && [ "$(timedatectl show -p NTPSynchronized --value)" = yes ]; do
  [ $((n % 12)) -ne 0 ] || say "Waiting for the internet and the correct time..."
  n=$((n + 1)); sleep 5
done

HOME_DIR=$(getent passwd "$KIOSK" | cut -d: -f6)
mkdir -p "$HOME_DIR/FOH3D"
cp -r "$SRC/dashboard" "$SRC/pi" "$HOME_DIR/FOH3D/"
chown -R "$KIOSK:$KIOSK" "$HOME_DIR/FOH3D"

try=1
until (cd "$HOME_DIR/FOH3D/pi" && SUDO_USER="$KIOSK" DEBIAN_FRONTEND=noninteractive bash setup.sh) >> "$LOG" 2>&1 < /dev/null; do
  say "Attempt $try did not finish. Trying again in a minute. Details are in $LOG"
  try=$((try + 1)); sleep 60
done
touch "$DONE"
sync
say "Done. Restarting into the printer screen."
sleep 5
systemctl reboot
