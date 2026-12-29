#!/bin/bash
# Shows the pretend printer on a Pi's FOH3D screen until Enter is pressed. Started by pi-demo.ps1.
# Everything it changes is in /run, so restarting the Pi also undoes it.
A=/run/systemd/system/foh3d.service.d; B=/run/systemd/system/foh3d-screen.service.d; R=/run/foh3d-demo-browser.sh
stop() { trap - EXIT HUP INT TERM; echo "Putting the normal screen back..."; rm -rf "$A" "$B" "$R"; systemctl daemon-reload; systemctl restart foh3d foh3d-screen; rm -f /tmp/foh3d-demo.sh; echo "Done."; exit 0; }
[ "$(id -u)" = 0 ] || { echo "Needs sudo"; exit 1; }
curl -fs -m 5 -o /dev/null http://127.0.0.1:8899/tent || { echo "The pretend printer is not answering. Nothing was changed."; exit 1; }
trap stop EXIT HUP INT TERM
mkdir -p "$A" "$B"
sed "s#?host=[^']*'#?host=127.0.0.1:8899\&tent=http://127.0.0.1:8899/tent'#" /opt/foh3d/browser.sh > "$R"
grep -q 'host=127.0.0.1:8899&tent=' "$R" || { echo "Could not prepare the demo page."; exit 1; }
chmod 644 "$R"
printf '[Service]\nExecStart=\nExecStart=/usr/bin/python3 /opt/foh3d/serve.py --printer 127.0.0.1:8899\n' > "$A/demo.conf"
printf '[Service]\nExecStart=\nExecStart=/usr/bin/cage -d -- /bin/sh %s\n' "$R" > "$B/demo.conf"
systemctl daemon-reload; systemctl restart foh3d foh3d-screen; sleep 8
echo "Page server: $(systemctl is-active foh3d)   Screen: $(systemctl is-active foh3d-screen)"
echo "The demo is on the Pi's screen. Press Enter here to stop it."
read -r _
