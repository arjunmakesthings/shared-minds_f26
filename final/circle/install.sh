#!/bin/bash
# the installation: run this one script on the mac mini that is plugged into the projector, and everything runs.
# (open.sh stays the debugging launcher: it opens the pages in normal windows and you start the server yourself.)
#
#   ./install.sh start        start everything and keep it alive. it runs in the mac's desktop session as a launch agent, so
#                             it works the same from ssh or from a terminal on the mac, survives closing the terminal, starts
#                             again at login, and restarts if it ever crashes. (a plain ./install.sh over ssh does this too.)
#   ./install.sh status       is the server up? are both chrome windows up? what did it last do?
#   ./install.sh stop         stop everything, and stop it starting at login
#   ./install.sh autostart off   (same as stop for the login part)
#   CIRCLE_FOREGROUND=1 ./install.sh   run in this terminal instead (ctrl-c stops it all); only from a terminal ON the mac
#
# from your laptop:   ssh you@mini.local 'cd /path/to/final/circle && ./install.sh start'   (the mac mini must be logged in, screen on)
#
# what it does:
#   - starts the server (node server.js) and restarts it if it dies
#   - opens the camera page (index.html) in its own chrome, on the mac's own display (or under the floor if there is only one)
#   - opens the floor page (floor.html) in kiosk mode (fullscreen, no browser chrome) on the projector
#   - chrome is started so that it may use the camera without asking, does not slow down hidden windows, and forgets crashes
#   - the mac never sleeps while this runs
#   - every 10 s it checks that the server and both windows are alive, and brings back whatever died
#   - the page itself blanks the projector on errors and calibrates again by itself (see controller.js)
#
# first time only: macOS asks whether Terminal may control displays / use the camera: say yes. set the mac mini to
# "start up automatically after a power failure" (System Settings > Energy) and turn off its screen saver / lock.
#
# if the floor lands on the wrong display, say which one:   FLOOR_BOUNDS="1920 0 3840 1080" ./install.sh
#   (left top right bottom, in the numbers screens.swift prints; open.sh prints them too)

cd "$(dirname "$0")" || exit 1
HERE="$(pwd)"
PORT=8000
URL="http://localhost:$PORT"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
STATE="$HOME/.circle-install"          # chrome profiles and logs of this script (nothing else of yours is touched)
LABEL="edu.nyu.itp.circle-install"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"   # (launchd starts us with almost no PATH)

# --- stop --------------------------------------------------------------------------------------------------------

stop_all() {
  pkill -f "user-data-dir=$STATE/floor" 2>/dev/null
  pkill -f "user-data-dir=$STATE/camera" 2>/dev/null
  pkill -f "node server.js" 2>/dev/null
  pkill -x caffeinate 2>/dev/null
}

# chrome, the displays and the camera only exist inside the mac's logged-in desktop session, which an ssh shell is not part of.
# so the real work always runs as a launch agent in that session (gui/<uid>); from ssh we only load it and report.
GUI="gui/$(id -u)"
agent_on() {
  mkdir -p "$HOME/Library/LaunchAgents" "$STATE"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$HERE/install.sh</string></array>
  <key>EnvironmentVariables</key><dict><key>CIRCLE_FOREGROUND</key><string>1</string><key>FLOOR_BOUNDS</key><string>$FLOOR_BOUNDS</string></dict>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$STATE/launchd.log</string>
  <key>StandardErrorPath</key><string>$STATE/launchd.log</string>
</dict></plist>
EOF
  launchctl bootout "$GUI/$LABEL" 2>/dev/null
  launchctl bootstrap "$GUI" "$PLIST" || { echo "could not load it into the desktop session: is somebody logged in on the mac mini (and not at the login window)?"; return 1; }
  launchctl kickstart -k "$GUI/$LABEL" 2>/dev/null
}
agent_off() { launchctl bootout "$GUI/$LABEL" 2>/dev/null; rm -f "$PLIST"; }

case "$1" in
  stop)
    agent_off
    stop_all
    rm -f "$STATE/pid"
    echo "stopped, and it will not start at login any more (./install.sh start brings it back)."
    exit 0 ;;
  start|autostart)   # (autostart on / off are kept from before)
    if [ "$1" = "autostart" ] && [ "$2" = "off" ]; then agent_off; echo "autostart off."; exit 0; fi
    agent_on || exit 1
    echo "started in the desktop session. it starts again by itself at login and if it ever crashes."
    echo "  watch:  ./install.sh status      stop:  ./install.sh stop"
    exit 0 ;;
  status)
    launchctl print "$GUI/$LABEL" 2>/dev/null | grep -E "state =|pid =|last exit" || echo "not loaded (./install.sh start)"
    curl -s -m 3 -o /dev/null "$URL/" && echo "server: answering" || echo "server: NOT answering"
    pgrep -f "user-data-dir=$STATE/camera" >/dev/null && echo "camera page: running" || echo "camera page: NOT running"
    pgrep -f "user-data-dir=$STATE/floor" >/dev/null && echo "floor page: running" || echo "floor page: NOT running"
    echo "--- last lines of $STATE/install.log"; tail -n 8 "$STATE/install.log" 2>/dev/null
    exit 0 ;;
  "") ;;
  *) echo "usage: ./install.sh [start | stop | status]"; exit 1 ;;
esac

# plain "./install.sh" from an ssh shell (or anywhere that is not the desktop session): hand over to the launch agent
if [ -z "$CIRCLE_FOREGROUND" ] && [ -n "$SSH_CONNECTION" ]; then
  agent_on || exit 1
  echo "started in the desktop session of the mac. ./install.sh status to look, ./install.sh stop to stop."
  sleep 8; "$0" status
  exit 0
fi

# --- checks ------------------------------------------------------------------------------------------------------

[ -x "$CHROME" ] || { echo "google chrome not found at $CHROME"; exit 1; }
command -v node >/dev/null || { echo "node not found (brew install node)"; exit 1; }
mkdir -p "$STATE/camera" "$STATE/floor"
log() { echo "$(date '+%H:%M:%S') $*" | tee -a "$STATE/install.log"; }
[ "$(stat -f %z "$STATE/install.log" 2>/dev/null || echo 0)" -gt 5000000 ] && : > "$STATE/install.log"

# a second copy of this script would fight the first
if [ -f "$STATE/pid" ] && kill -0 "$(cat "$STATE/pid")" 2>/dev/null && [ "$(cat "$STATE/pid")" != "$$" ]; then
  echo "already running (pid $(cat "$STATE/pid")). ./install.sh stop first."; exit 1
fi
echo $$ > "$STATE/pid"

# --- where the displays are ---------------------------------------------------------------------------------------

read -r ml mt mr mb pl pt pr pb < <(swift screens.swift)
if [ -n "$FLOOR_BOUNDS" ]; then read -r pl pt pr pb <<< "$FLOOR_BOUNDS"; fi
if [ "$pl" = "none" ] || [ -z "$pl" ]; then   # one display only: the floor takes it, the camera page runs underneath
  pl=$ml; pt=$mt; pr=$mr; pb=$mb
  log "one display found: the floor page is fullscreen on it, the camera page runs underneath"
fi
log "camera page on $ml $mt $mr $mb, floor on $pl $pt $pr $pb"

# --- the pieces ----------------------------------------------------------------------------------------------------

COMMON=(--no-first-run --no-default-browser-check --noerrdialogs --disable-infobars --disable-session-crashed-bubble
        --disable-features=Translate --autoplay-policy=no-user-gesture-required
        --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows)

start_server() {
  log "starting the server"
  nohup node server.js >> "$STATE/server.log" 2>&1 &
}
start_camera() {
  log "opening the camera page"
  # (--use-fake-ui-for-media-stream: the camera is allowed without the question)
  "$CHROME" --user-data-dir="$STATE/camera" "${COMMON[@]}" --use-fake-ui-for-media-stream \
    --window-position="$ml,$mt" --window-size=$((mr - ml)),$((mb - mt)) --app="$URL/" >> "$STATE/chrome-camera.log" 2>&1 &
}
start_floor() {
  log "opening the floor page"
  "$CHROME" --user-data-dir="$STATE/floor" "${COMMON[@]}" --kiosk \
    --window-position="$pl,$pt" --window-size=$((pr - pl)),$((pb - pt)) "$URL/floor.html" >> "$STATE/chrome-floor.log" 2>&1 &
}
alive() { pgrep -f "$1" >/dev/null 2>&1; }
serving() { curl -s -m 3 -o /dev/null "$URL/"; }

cleanup() { log "stopping"; stop_all; rm -f "$STATE/pid"; exit 0; }
trap cleanup INT TERM

# --- go ------------------------------------------------------------------------------------------------------------

stop_all                    # anything left from an earlier run
sleep 1
caffeinate -dis &           # no sleep (display, idle, system) while we run
start_server
for _ in 1 2 3 4 5 6 7 8 9 10; do serving && break; sleep 1; done
serving || { log "the server did not start: see $STATE/server.log"; cleanup; }
start_camera
sleep 4                     # let the camera page come up first: the floor page tells it its size
start_floor
log "running. ctrl-c stops everything."

# --- keep it alive ---------------------------------------------------------------------------------------------------

while true; do
  sleep 10
  serving || { log "server not answering"; pkill -f "node server.js" 2>/dev/null; sleep 1; start_server; sleep 3; }
  alive "user-data-dir=$STATE/camera" || { log "camera page died"; start_camera; }
  alive "user-data-dir=$STATE/floor" || { log "floor page died"; start_floor; }
  pgrep -x caffeinate >/dev/null || { caffeinate -dis & }
done
