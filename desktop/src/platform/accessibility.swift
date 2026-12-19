import Carbon
import Cocoa

// Resolve points inside the captured application's own accessibility tree.
// A system-wide hit test would target whatever the user has in front.
private func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else {
    return nil
  }
  return value
}

private func frame(_ element: AXUIElement) -> CGRect? {
  guard let position = attribute(element, kAXPositionAttribute),
    let size = attribute(element, kAXSizeAttribute),
    CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID()
  else { return nil }
  var origin = CGPoint.zero
  var extent = CGSize.zero
  guard AXValueGetValue(position as! AXValue, .cgPoint, &origin),
    AXValueGetValue(size as! AXValue, .cgSize, &extent)
  else { return nil }
  return CGRect(origin: origin, size: extent)
}

private func belongs(_ element: AXUIElement, to window: AXUIElement, pid: pid_t) -> Bool {
  var owner: pid_t = 0
  guard AXUIElementGetPid(element, &owner) == .success, owner == pid,
    let parent = attribute(element, kAXWindowAttribute), CFEqual(parent, window)
  else { return false }
  return attribute(element, kAXEnabledAttribute) as? Bool != false
}

private func matchingWindow(_ app: AXUIElement, bounds: CGRect) -> AXUIElement? {
  guard let windows = attribute(app, kAXWindowsAttribute) as? [AXUIElement] else { return nil }
  // AX windows have no public CGWindowID. An ambiguous match must fail closed.
  let matches = windows.filter {
    frame($0) == bounds && attribute($0, kAXMinimizedAttribute) as? Bool != true
  }
  return matches.count == 1 ? matches.first : nil
}

// TextEdit can launch into a file chooser. It disappears when a new document
// opens, so it must never become the capture or input target.
struct TextEditStartup {
  enum Step { case wait, created, ready, failed }
  private var requested = false

  // Find TextEdit's own File > New action by its shortcut metadata. No
  // keystroke is posted, so another app can stay in front.
  private func newDocumentItem(_ app: AXUIElement) -> AXUIElement? {
    guard let bar = attribute(app, kAXMenuBarAttribute),
      CFGetTypeID(bar) == AXUIElementGetTypeID()
    else { return nil }
    func children(_ e: AXUIElement) -> [AXUIElement] {
      attribute(e, kAXChildrenAttribute) as? [AXUIElement] ?? []
    }
    for item in children(bar as! AXUIElement) {
      for menu in children(item) {
        if let new = children(menu).first(where: {
          (attribute($0, kAXMenuItemCmdCharAttribute) as? String)?.uppercased() == "N"
            && attribute($0, kAXMenuItemCmdModifiersAttribute) as? Int == 0
        }) {
          return new
        }
      }
    }
    return nil
  }

  private mutating func create(_ button: AXUIElement, pid: pid_t) -> Step {
    // The panel's New button has no AXWindow attribute. We reached it
    // through the matched panel's descendants. Check its PID here.
    var owner: pid_t = 0
    guard AXUIElementGetPid(button, &owner) == .success, owner == pid,
      attribute(button, kAXEnabledAttribute) as? Bool == true
    else { return .wait }
    guard !requested, !Task.isCancelled else { return .failed }
    requested = true
    return AXUIElementPerformAction(button, kAXPressAction as CFString) == .success
      ? .created : .failed
  }

  mutating func prepare(pid: pid_t, bounds: CGRect) -> Step {
    let app = AXUIElementCreateApplication(pid)
    guard let window = matchingWindow(app, bounds: bounds) else { return .wait }
    let panel = attribute(window, kAXIdentifierAttribute) as? String == "open-panel"
    if panel && requested { return .wait }

    // Inspect only the window's controls. Never enumerate files or read text.
    var pending = [window]
    for _ in 0..<128 {
      guard let element = pending.popLast() else { break }
      let role = attribute(element, kAXRoleAttribute) as? String
      if panel && role == kAXButtonRole
        && attribute(element, kAXIdentifierAttribute) as? String == "NewDocumentButton"
      {
        return create(element, pid: pid)
      }
      if !panel && role == kAXTextAreaRole && belongs(element, to: window, pid: pid) {
        if attribute(element, kAXNumberOfCharactersAttribute) as? Int == 0,
          attribute(window, kAXDocumentAttribute) == nil
        {
          return .ready
        }
        guard !requested, let item = newDocumentItem(app) else { return .wait }
        return create(item, pid: pid)
      }
      if let role,
        [kAXWindowRole, kAXGroupRole, kAXScrollAreaRole, kAXSplitGroupRole].contains(role),
        let children = attribute(element, kAXChildrenAttribute) as? [AXUIElement]
      {
        pending.append(contentsOf: children)
      }
    }
    return .wait
  }
}

// The field belongs to a single task. Do not rely on the system's focused
// element, which may be in an entirely different application.
struct BackgroundInput {
  private var field: AXUIElement?
  private var address: String?

  // AXConfirm works on fields, but a page needs a real keydown/keyup pair.
  // postToPid targets a process, so check Safari's own active window just
  // before posting. Never substitute a system-wide event when this fails.
  private func safariArrow(_ key: String, app: AXUIElement, window: AXUIElement, target: Target)
    -> Bool
  {
    let codes = [
      "left": kVK_LeftArrow, "right": kVK_RightArrow,
      "up": kVK_UpArrow, "down": kVK_DownArrow,
    ]
    guard let code = codes[key], field == nil,
      target.app?.bundleIdentifier == "com.apple.Safari",
      let down = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: true),
      let up = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: false)
    else { return false }

    // Safari can report no focused control while its page is in the background.
    // Do not redirect arrows into a field, popup, or other browser control.
    var control: CFTypeRef?
    let result = AXUIElementCopyAttributeValue(
      app, kAXFocusedUIElementAttribute as CFString, &control)
    if result == .success, let control, CFGetTypeID(control) == AXUIElementGetTypeID() {
      let element = control as! AXUIElement
      guard attribute(element, kAXRoleAttribute) as? String == "AXWebArea",
        let owner = attribute(element, kAXWindowAttribute), CFEqual(owner, window)
      else { return false }
    } else if result != .noValue {
      return false
    }

    guard let main = attribute(app, kAXMainWindowAttribute), CFEqual(main, window),
      let focused = attribute(app, kAXFocusedWindowAttribute), CFEqual(focused, window),
      let (bounds, _, _) = snapshot(target.id, target.pid), bounds == target.bounds,
      target.app?.isTerminated == false
    else { return false }
    for event in [down, up] {
      event.flags = [.maskNumericPad, .maskSecondaryFn]
      event.postToPid(target.pid)
    }
    return true
  }

  private func isAddress(_ element: AXUIElement, _ target: Target) -> Bool {
    target.app?.bundleIdentifier == "com.apple.Safari"
      && attribute(element, kAXIdentifierAttribute) as? String
        == "WEB_BROWSER_ADDRESS_AND_SEARCH_FIELD"
  }

  mutating func send(_ command: [String], to target: Target) -> Bool {
    guard AXIsProcessTrusted(), !target.bounds.isEmpty,
      let (bounds, _, _) = snapshot(target.id, target.pid), bounds == target.bounds
    else { return false }
    let app = AXUIElementCreateApplication(target.pid)
    AXUIElementSetMessagingTimeout(app, 0.5)
    guard let window = matchingWindow(app, bounds: bounds) else { return false }
    if command.count == 1 && command[0] != "enter" {
      return safariArrow(command[0], app: app, window: window, target: target)
    }
    if command.first == "click" {
      field = nil
      address = nil
      guard command.count == 3, let x = Int(command[1]), let y = Int(command[2]) else {
        return false
      }
      let point = CGPoint(x: x, y: y)
      var hit: AXUIElement?
      guard bounds.contains(point),
        AXUIElementCopyElementAtPosition(app, Float(x), Float(y), &hit) == .success,
        var element = hit
      else { return false }
      // A label inside a button may be the deepest object at the given point.
      for _ in 0..<8 {
        guard belongs(element, to: window, pid: target.pid),
          let role = attribute(element, kAXRoleAttribute) as? String
        else { return false }
        let subrole = attribute(element, kAXSubroleAttribute) as? String
        if role == kAXButtonRole || role == kAXCheckBoxRole || role == kAXRadioButtonRole {
          guard
            ![
              kAXCloseButtonSubrole, kAXMinimizeButtonSubrole, kAXZoomButtonSubrole,
              kAXFullScreenButtonSubrole,
            ].contains(subrole ?? ""),
            frame(element)?.contains(point) == true
          else { return false }
          return AXUIElementPerformAction(element, kAXPressAction as CFString) == .success
        }
        if role == kAXTextFieldRole || role == kAXTextAreaRole || role == kAXComboBoxRole {
          guard subrole != kAXSecureTextFieldSubrole, frame(element)?.contains(point) == true else {
            return false
          }
          // Safari otherwise acknowledges AXConfirm but reloads the old URL.
          // Select the address field inside Safari without activating the app.
          if isAddress(element, target) {
            guard
              AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                == .success
            else { return false }
          }
          field = element
          return true
        }
        guard let parent = attribute(element, kAXParentAttribute),
          CFGetTypeID(parent) == AXUIElementGetTypeID(), !CFEqual(parent, window)
        else { return false }
        element = parent as! AXUIElement
        // Safari draws the address as a static label over a sibling text
        // field. Resolve only that group and only a unique field at the hit.
        if role == kAXStaticTextRole, target.app?.bundleIdentifier == "com.apple.Safari",
          attribute(element, kAXRoleAttribute) as? String == kAXGroupRole,
          let children = attribute(element, kAXChildrenAttribute) as? [AXUIElement]
        {
          let fields = children.filter {
            isAddress($0, target) && attribute($0, kAXRoleAttribute) as? String == kAXTextFieldRole
              && frame($0)?.contains(point) == true
          }
          if fields.count == 1 { element = fields[0] }
        }
      }
      return false
    }

    guard let field, belongs(field, to: window, pid: target.pid),
      attribute(field, kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole,
      let rect = frame(field), bounds.intersects(rect)
    else { return false }
    switch command.first {
    case "text":
      let units = command.dropFirst().compactMap { UInt16($0) }
      guard !units.isEmpty, units.count == command.count - 1 else { return false }
      let text = String(decoding: units, as: UTF16.self)
      let role = attribute(field, kAXRoleAttribute) as? String
      // Insert at the editor's existing selection. Single-line fields replace
      // their value so a URL never gets appended to an existing address.
      let key = role == kAXTextAreaRole ? kAXSelectedTextAttribute : kAXValueAttribute
      guard AXUIElementSetAttributeValue(field, key as CFString, text as CFString) == .success
      else { return false }
      if isAddress(field, target) {
        address = text
        return true
      }
      // Web inputs report success but keep their old value, so the page never
      // sees the text. Type it as keystrokes sent to this process only.
      if role == kAXTextFieldRole, attribute(field, kAXValueAttribute) as? String != text {
        guard
          AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
            == .success
        else { return false }
        for unit in units {
          for down in [true, false] {
            guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down)
            else { return false }
            var u = unit
            event.keyboardSetUnicodeString(stringLength: 1, unicodeString: &u)
            event.postToPid(target.pid)
          }
        }
      }
      return true
    case "enter":
      self.field = nil
      if isAddress(field, target) {
        guard let address, attribute(field, kAXValueAttribute) as? String == address else {
          return false
        }
      }
      return AXUIElementPerformAction(field, kAXConfirmAction as CFString) == .success
    default:
      return false
    }
  }
}
