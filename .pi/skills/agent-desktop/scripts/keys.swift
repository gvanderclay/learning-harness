import CoreGraphics
import Foundation
// keys <step>...  steps: "sr" Shift-Return, "r" Return, "t:<lowercase letters/spaces>" typed text.
// Posts to the HID tap like a physical keyboard: lands in the frontmost app's focused control.
let codes: [Character: CGKeyCode] = ["a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,"b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,"o":31,"u":32,"i":34,"p":35,"l":37,"j":38,"k":40,"n":45,"m":46," ":49]
let src = CGEventSource(stateID: .hidSystemState)
func key(_ code: CGKeyCode, _ down: Bool, _ flags: CGEventFlags = []) {
  let e = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: down)!
  e.flags = flags
  e.post(tap: .cghidEventTap)
  usleep(25_000)
}
for step in CommandLine.arguments.dropFirst() {
  if step == "sr" { key(56, true, .maskShift); key(36, true, .maskShift); key(36, false, .maskShift); key(56, false) }
  else if step == "r" { key(36, true); key(36, false) }
  else if step.hasPrefix("t:") { for ch in step.dropFirst(2) { if let c = codes[ch] { key(c, true); key(c, false) } } }
}
