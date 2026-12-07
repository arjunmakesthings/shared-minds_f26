#!/bin/bash
# opens the two pages in chrome, each on its own display, no dragging:
#   index.html (camera + debug)  on the mac's built-in display
#   floor.html (the circle)      on the projector  (then click it and press f for fullscreen)
# start the server yourself first:  node server.js   (inside this folder)
# the first time, macOS asks whether Terminal may control Google Chrome: say yes.

cd "$(dirname "$0")"
URL="http://localhost:8000"

if ! curl -s -o /dev/null "$URL/"; then
  echo "nothing is serving $URL yet. in another terminal:  cd $(pwd) && node server.js"
  exit 1
fi

read -r ml mt mr mb pl pt pr pb < <(swift screens.swift)
echo "mac display:       $ml $mt $mr $mb"
echo "projector display: $pl $pt $pr $pb"

if [ "$pl" = "none" ]; then
  echo "only one display found: opening the debug page only"
  osascript -e "tell application \"Google Chrome\"
    activate
    set w to make new window
    set URL of active tab of w to \"$URL/\"
    set bounds of w to {$ml, $mt, $mr, $mb}
  end tell"
  exit 0
fi

osascript -e "tell application \"Google Chrome\"
  activate
  set w1 to make new window
  set URL of active tab of w1 to \"$URL/\"
  set bounds of w1 to {$ml, $mt, $mr, $mb}
  set w2 to make new window
  set URL of active tab of w2 to \"$URL/floor.html\"
  set bounds of w2 to {$pl, $pt, $pr, $pb}
end tell"
echo "now click the page on the projector and press f"
