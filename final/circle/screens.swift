// prints where the displays are, as chrome window bounds (left top right bottom, top-left origin, y down):
//   <mac built-in display> <first other display, i.e. the projector>      ("none none none none" when there is only one)
import AppKit
import CoreGraphics

let screens = NSScreen.screens
let primaryH = screens[0].frame.height   // NSScreen's y goes up from the bottom of the main display; chrome's goes down from its top

func bounds(_ s: NSScreen) -> String {
  let f = s.frame
  let top = primaryH - (f.origin.y + f.size.height)
  return "\(Int(f.origin.x)) \(Int(top)) \(Int(f.origin.x + f.size.width)) \(Int(top + f.size.height))"
}
func isBuiltin(_ s: NSScreen) -> Bool {
  guard let n = s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return false }
  return CGDisplayIsBuiltin(CGDirectDisplayID(n.uint32Value)) != 0
}

let mac = screens.first(where: isBuiltin) ?? screens[0]
let other = screens.first(where: { $0 != mac })
print(bounds(mac) + " " + (other.map(bounds) ?? "none none none none"))
