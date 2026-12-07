#!/bin/bash
# ONE command that runs everything, on the mac mini that is plugged into the projector:
#
#     ./open.sh          start (or restart) everything
#     ./open.sh stop     stop everything
#
# it starts the server, then ONE chrome with both pages in it: the camera/debug page, and the floor page fullscreen on the
# projector. chrome is started so that the camera is allowed without asking and hidden pages are not slowed down (that is what
# stopped calibration before: the camera page sat behind the fullscreen floor page and chrome paused it).
# you can close the terminal afterwards, everything keeps running. works over ssh too (the mini must be logged in).
#
# to look at the debug page on the mini: ctrl + left/right arrow switches between the two pages (they are fullscreen / windowed
# spaces). or look from your own mac. to recalibrate press c on the debug page.
#
# first time: macOS asks if Terminal may control Google Chrome and System Events (it presses "f" for fullscreen): say yes
# (System Settings > Privacy & Security > Accessibility / Automation if it does not ask). if the floor page is not fullscreen,
# click it and press f.
# (the old launcher for two displays, with the server started by hand, is open-two-displays.sh)

cd "$(dirname "$0")" || exit 1
PORT=8000
URL="http://localhost:$PORT"
STATE="$HOME/.circle"
PROFILE="$STATE/chrome"
mkdir -p "$STATE"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

stop_all() {
  pkill -f "user-data-dir=$PROFILE" 2>/dev/null
  pkill -f "user-data-dir=$HOME/.circle-install" 2>/dev/null   # (left over from install.sh)
  pkill -f "node server.js" 2>/dev/null
  pkill -x caffeinate 2>/dev/null
}

# install.sh's launch agent would keep bringing its own (broken) chrome windows back: remove it
launchctl bootout "gui/$(id -u)/edu.nyu.itp.circle-install" 2>/dev/null
rm -f "$HOME/Library/LaunchAgents/edu.nyu.itp.circle-install.plist"

if [ "$1" = "stop" ]; then stop_all; echo "stopped."; exit 0; fi

[ -d "/Applications/Google Chrome.app" ] || { echo "google chrome is not installed in /Applications"; exit 1; }
command -v node >/dev/null || { echo "node is not installed: brew install node   (or nodejs.org)"; exit 1; }

# --- clean start -------------------------------------------------------------------------------------------------------
stop_all
sleep 1

# --- the server -----------------------------------------------------------------------------------------------------------
nohup node server.js >> "$STATE/server.log" 2>&1 &
for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s -m 2 -o /dev/null "$URL/" && break; sleep 1; done
if ! curl -s -m 2 -o /dev/null "$URL/"; then
  echo "the server did not start. what it said:"; tail -n 15 "$STATE/server.log"
  echo "(port $PORT busy? try: lsof -i :$PORT)"; exit 1
fi
nohup caffeinate -dis >/dev/null 2>&1 &     # the mac never sleeps

# --- where the displays are ---------------------------------------------------------------------------------------------
read -r ml mt mr mb pl pt pr pb < <(swift screens.swift 2>/dev/null)
if [ -z "$ml" ]; then   # (no window server for swift, e.g. over ssh): ask the desktop instead
  read -r ml mt mr mb < <(osascript -e 'tell application "Finder" to get bounds of window of desktop' 2>/dev/null | tr -d ',')
  pl=none
fi
[ -n "$ml" ] || { ml=0; mt=0; mr=1920; mb=1080; pl=none; }
if [ -n "$FLOOR_BOUNDS" ]; then read -r pl pt pr pb <<< "$FLOOR_BOUNDS"; fi   # to force it:  FLOOR_BOUNDS="1920 0 3840 1080" ./open.sh
if [ "$pl" = "none" ] || [ -z "$pl" ]; then pl=$ml; pt=$mt; pr=$mr; pb=$mb; echo "one display: the floor page goes fullscreen on it, the debug page runs behind it"; fi
echo "debug page: $ml $mt $mr $mb    floor: $pl $pt $pr $pb"

# --- chrome: ONE instance (one profile), because the two pages talk to each other inside it ----------------------------
FLAGS=(--user-data-dir="$PROFILE" --no-first-run --no-default-browser-check --noerrdialogs --disable-infobars
       --disable-session-crashed-bubble --use-fake-ui-for-media-stream --autoplay-policy=no-user-gesture-required
       --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows)

open -na "Google Chrome" --args "${FLAGS[@]}" --window-position="$ml,$mt" --window-size=$((mr - ml)),$((mb - mt)) "$URL/"
sleep 5   # the debug page comes up first: the floor page tells it its size
open -na "Google Chrome" --args "${FLAGS[@]}" --window-position="$pl,$pt" --window-size=$((pr - pl)),$((pb - pt)) --app="$URL/floor.html"
sleep 3

# put the floor window exactly on the projector, bring it to the front and press f (fullscreen)
osascript <<EOF 2>/dev/null
tell application "Google Chrome"
  repeat with w in windows
    if (title of active tab of w) contains "floor" then
      set bounds of w to {$pl, $pt, $pr, $pb}
      set index of w to 1
    end if
  end repeat
  activate
end tell
delay 1
tell application "System Events" to keystroke "f"
EOF
[ $? -eq 0 ] || echo "could not press f for you: click the floor page and press f"

echo "running. the floor page calibrates by itself (about a minute: do not stand in front of the camera)."
echo "stop everything:  ./open.sh stop        what the server said: $STATE/server.log"
