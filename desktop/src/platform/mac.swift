import Carbon
import Cocoa
import ScreenCaptureKit

// The child owns all event injection. Terminating it is an unconditional
// local stop, even if the network or a screenshot request is stalled.
func fail(_ reason: String) -> Never {
  FileHandle.standardError.write(Data((reason + "\n").utf8))
  exit(1)
}
func installStop() -> Bool {
  var spec = EventTypeSpec(
    eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
  guard
    InstallEventHandler(
      GetApplicationEventTarget(),
      { _, event, _ in
        var token = EventHotKeyID()
        guard
          GetEventParameter(
            event, EventParamName(kEventParamDirectObject),
            EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &token)
            == noErr,
          token.signature == 1234
        else { return OSStatus(eventNotHandledErr) }
        if token.id == 1 { fail("Local stop. Window disconnected.") }
        return noErr
      }, 1, &spec, nil, nil) == noErr
  else { return false }
  var key: EventHotKeyRef?
  return RegisterEventHotKey(
    UInt32(kVK_ANSI_X), UInt32(controlKey | optionKey),
    EventHotKeyID(signature: 1234, id: 1), GetApplicationEventTarget(), 0, &key) == noErr
}
func reply(_ message: String) {
  FileHandle.standardOutput.write(Data((message + "\n").utf8))
}
func windows() async throws -> [SCWindow] {
  try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true).windows
}
// Returns nil while the window is absent from the on-screen list. The caller decides how long to tolerate that.
func snapshot(_ id: CGWindowID, _ pid: pid_t) -> (CGRect, Bool, [[String: Any]])? {
  guard
    let list = CGWindowListCopyWindowInfo(
      [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
  else { fail("Window server did not return a list.") }
  guard let entry = list.first(where: { $0["kCGWindowNumber"] as? UInt32 == id }) else {
    return nil
  }
  guard entry["kCGWindowOwnerPID"] as? Int32 == pid else { fail("Owner changed.") }
  guard let box = entry["kCGWindowBounds"] as? NSDictionary,
    let frame = CGRect(dictionaryRepresentation: box)
  else { fail("Unavailable window bounds.") }
  guard frame.integral == frame else { fail("Non-integral window bounds.") }
  // Auxiliary windows of the same process may sit above the target, such as the
  // address bar suggestions in a browser. Any other process above it is an overlay.
  let above = list.prefix { $0["kCGWindowNumber"] as? UInt32 != id }
    .filter { $0["kCGWindowLayer"] as? Int == 0 }
  let focus =
    NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
    && above.allSatisfy { $0["kCGWindowOwnerPID"] as? Int32 == pid }
  return (frame, focus, list)
}

func refuse(_ why: String) -> Bool {
  FileHandle.standardError.write(Data("Input refused: \(why)\n".utf8))
  return false
}

func inject(_ command: [String], _ id: CGWindowID, _ pid: pid_t, _ bounds: CGRect) -> Bool {
  guard let (now, focused, list) = snapshot(id, pid) else { return refuse("window not on screen") }
  guard focused else { return refuse("target not frontmost or covered by another process") }
  guard now == bounds else { return refuse("window moved") }
  guard AXIsProcessTrusted() else { return refuse("accessibility not trusted") }
  guard
    CGEventSource.flagsState(.combinedSessionState).intersection([
      .maskCommand, .maskControl, .maskAlternate, .maskShift,
    ]).isEmpty
  else { return refuse("modifier key held") }
  guard !CGEventSource.buttonState(.combinedSessionState, button: .left) else {
    return refuse("mouse button held")
  }
  if command[0] == "click" || command[0] == "scroll" {
    let p = CGPoint(x: Int(command[1])!, y: Int(command[2])!)
    // Reject even floating panels belonging to the selected process.
    guard bounds.contains(p) else { return refuse("point outside window") }
    let top = list.first(where: { item in
      guard let box = item["kCGWindowBounds"] as? NSDictionary,
        let rect = CGRect(dictionaryRepresentation: box)
      else { return true }
      return rect.contains(p)
    })
    guard top?["kCGWindowNumber"] as? UInt32 == id else {
      return refuse(
        "another window covers the point: \(top?["kCGWindowOwnerName"] as? String ?? "?") layer \(top?["kCGWindowLayer"] ?? "?")"
      )
    }
    var hit: AXUIElement?
    var owner: pid_t = 0
    let found = AXUIElementCopyElementAtPosition(
      AXUIElementCreateSystemWide(), Float(p.x), Float(p.y), &hit)
    if let hit { AXUIElementGetPid(hit, &owner) }
    guard found == .success, owner == pid else {
      let role = hit.flatMap { h -> String? in
        var v: CFTypeRef?
        AXUIElementCopyAttributeValue(h, kAXRoleAttribute as CFString, &v)
        return v as? String
      }
      return refuse(
        "accessibility hit test at \(Int(p.x)),\(Int(p.y)) code \(found.rawValue) owner \(owner) expected \(pid) role \(role ?? "none")"
      )
    }
    if command[0] == "scroll" {
      guard
        let event = CGEvent(
          scrollWheelEvent2Source: nil, units: .line, wheelCount: 1,
          wheel1: Int32(command[3])!, wheel2: 0, wheel3: 0)
      else { return false }
      event.location = p
      event.post(tap: .cghidEventTap)
    } else {
      guard
        let down = CGEvent(
          mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: p,
          mouseButton: .left),
        let up = CGEvent(
          mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: p, mouseButton: .left
        )
      else { return false }
      down.post(tap: .cghidEventTap)
      up.post(tap: .cghidEventTap)
    }
  } else {
    var focusedElement: CFTypeRef?
    guard
      AXUIElementCopyAttributeValue(
        AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute as CFString, &focusedElement
      ) == .success
    else { return false }
    let keys: [String: CGKeyCode] = [
      "left": 123, "right": 124, "up": 126, "down": 125, "backspace": 51, "delete": 117,
      "enter": 36,
    ]
    let code = keys[command[0]] ?? 0
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
      let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)
    else { return false }
    if command[0] == "text" {
      let units = command.dropFirst().map { UInt16($0)! }
      units.withUnsafeBufferPointer {
        down.keyboardSetUnicodeString(stringLength: $0.count, unicodeString: $0.baseAddress!)
        up.keyboardSetUnicodeString(stringLength: $0.count, unicodeString: $0.baseAddress!)
      }
    } else if code == 0 {
      return false
    }
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
  }
  return true
}

// ScreenCaptureKit can invalidate a previously enumerated filter. Never reuse
// pixels after a failed sample or look up a replacement window by title.
struct WindowCapture {
  let id: CGWindowID
  let pid: pid_t
  private var filter: SCContentFilter?
  private var failures = 0

  init(id: CGWindowID, pid: pid_t) {
    self.id = id
    self.pid = pid
  }

  // The window left the on-screen list. Forget the filter and its failures.
  mutating func reset() {
    filter = nil
    failures = 0
  }

  mutating func sample(_ rect: CGRect) async -> CGImage? {
    do {
      // Pairing can take arbitrarily long. Resolve the same identity again
      // when the first frame is requested, then cache the filter.
      if filter == nil {
        guard
          let current = try await windows().first(where: {
            $0.windowID == id && $0.owningApplication?.processID == pid
              && $0.isOnScreen && $0.windowLayer == 0
          })
        else { fail("Selected window unavailable. Keep it on this desktop and reselect it.") }
        filter = SCContentFilter(desktopIndependentWindow: current)
      }
      guard let filter else { fail("No window filter available.") }
      let config = SCStreamConfiguration()
      let scale = CGFloat(filter.pointPixelScale)
      let w = Int(rect.width * scale)
      let h = Int(rect.height * scale)
      guard w > 0 && h > 0 && w * h <= 16_777_216 else { fail("Unsupported dimensions.") }
      config.width = w
      config.height = h
      config.showsCursor = false
      config.ignoreShadowsSingleWindow = true
      config.includeChildWindows = false
      let image = try await SCScreenshotManager.captureImage(
        contentFilter: filter, configuration: config)
      guard image.width == w, image.height == h else {
        return await retry("Unexpected capture dimensions.")
      }
      failures = 0
      return image
    } catch {
      let e = error as NSError
      let message = captureError(e, stage: filter == nil ? "refresh" : "snapshot")
      guard CGPreflightScreenCaptureAccess(), isTransient(e) else { fail(message) }
      return await retry(message)
    }
  }

  private mutating func retry(_ reason: String) async -> CGImage? {
    guard failures < 3 else { fail("\(reason) Capture retries exhausted. Reselect the window.") }
    filter = nil
    failures += 1
    FileHandle.standardError.write(Data("\(reason) Retrying capture (\(failures)/3).\n".utf8))
    try? await Task.sleep(for: .milliseconds(100 * failures))
    return nil
  }
}

func isTransient(_ error: NSError) -> Bool {
  guard error.domain == SCStreamErrorDomain else { return false }
  switch SCStreamError.Code(rawValue: error.code) {
  case .failedToStart, .failedApplicationConnectionInvalid, .failedApplicationConnectionInterrupted,
    .internalError, .noWindowList, .noDisplayList, .noCaptureSource:
    return true
  default: return false
  }
}

// Do not log localized error descriptions or userInfo, which may contain titles.
func captureError(_ error: NSError, stage: String) -> String {
  let prefix = "ScreenCaptureKit \(stage) failed (\(error.domain) \(error.code))."
  guard error.domain == SCStreamErrorDomain else { return prefix }
  switch SCStreamError.Code(rawValue: error.code) {
  case .userDeclined:
    return prefix + " Enable Screen Recording for the terminal or IDE and relaunch it."
  case .userStopped, .systemStoppedStream:
    return prefix + " Capture was stopped. Start a new session when ready."
  case .missingEntitlements:
    return prefix + " The host lacks the required capture entitlement."
  case .invalidParameter:
    return prefix + " Unsupported capture configuration. Check the window size and scaling."
  default: return prefix
  }
}

struct Target {
  let id: CGWindowID
  let pid: pid_t
  let app: NSRunningApplication?
  var capture: WindowCapture
  var bounds = CGRect.zero
  var missingSince: Date?
}

// The backend allows 25 s for the entire open, including stable captures.
// An individual system call may outlive the polling loop's time budget.
func openApp(_ name: String, background: Bool) async -> Target? {
  let (result, writer) = AsyncStream<Target>.makeStream()
  let launch = Task {
    defer { writer.finish() }
    if let target = await findTarget(name, background: background) {
      writer.yield(target)
    }
  }
  let timer = Task {
    do { try await Task.sleep(for: .seconds(13)) } catch { return }
    launch.cancel()
    writer.finish()
  }
  defer { timer.cancel() }
  return await result.first(where: { _ in true })
}

// Only applications named by the local client are opened, and only from the system
// application folders. The agent never supplies a path.
private func findTarget(_ name: String, background: Bool) async -> Target? {
  guard !name.isEmpty, !name.contains("/"), !name.contains("..") else { return nil }
  guard
    let url = ["/System/Applications", "/Applications", "/System/Applications/Utilities"]
      .map({ URL(fileURLWithPath: "\($0)/\(name).app") })
      .first(where: { FileManager.default.fileExists(atPath: $0.path) })
  else { return nil }
  let configuration = NSWorkspace.OpenConfiguration()
  configuration.activates = !background
  guard
    let app = try? await NSWorkspace.shared.openApplication(at: url, configuration: configuration)
  else { return nil }
  let pid = app.processIdentifier
  var editor = TextEditStartup()
  var excluded = Set<CGWindowID>()
  for _ in 0..<100 {
    do { try await Task.sleep(for: .milliseconds(100)) } catch { return nil }
    guard
      let candidates = try? await windows().filter({
        $0.owningApplication?.processID == pid && $0.windowLayer == 0 && $0.isOnScreen
          && $0.frame.width > 64 && $0.frame.height > 64
      }), let w = candidates.first(where: { !excluded.contains($0.windowID) })
    else { continue }
    guard !Task.isCancelled else { return nil }
    if app.bundleIdentifier == "com.apple.TextEdit" {
      switch editor.prepare(pid: pid, bounds: w.frame) {
      case .created:
        // Only a new window can replace the panel, never an old document.
        excluded.formUnion(candidates.map(\.windowID))
        continue
      case .wait: continue
      case .failed: return nil
      case .ready: break
      }
    }
    guard !Task.isCancelled else { return nil }
    if !background {
      // Accessibility is already required for input. Unlike NSRunningApplication.activate
      // or `open`, it is not refused when another app (browser, IDE) is in front.
      AXUIElementSetAttributeValue(
        AXUIElementCreateApplication(pid), kAXFrontmostAttribute as CFString, kCFBooleanTrue)
      app.activate()
    }
    return Target(
      id: w.windowID, pid: pid, app: app, capture: WindowCapture(id: w.windowID, pid: pid))
  }
  return nil
}

func run(_ stop: Bool) async throws {
  let accessible = AXIsProcessTrusted()
  if !accessible {
    FileHandle.standardError.write(
      Data(
        "Enable Accessibility for the host terminal, then relaunch. Use --permissions to request access.\n"
          .utf8))
  }
  if !stop {
    FileHandle.standardError.write(
      Data("Ctrl+Option+X is unavailable. Check shortcut conflicts.\n".utf8))
  }
  let canControl = stop && accessible
  var target: Target?
  var backgroundInput = BackgroundInput()
  reply(canControl ? "ready" : "view")
  while let raw = readLine() {
    let background = raw.hasPrefix("bg ")
    let line = background ? String(raw.dropFirst(3)) : raw
    if background && line == "reset" {
      backgroundInput = BackgroundInput()
      reply(canControl ? "ok" : "denied")
      continue
    }
    if line.hasPrefix("open ") {
      guard canControl,
        let opened = await openApp(String(line.dropFirst(5)), background: background)
      else {
        reply("failed")
        continue
      }
      backgroundInput = BackgroundInput()
      target = opened
      reply("ok")
      continue
    }
    if background {
      guard canControl, let t = target, t.app?.isTerminated == false else {
        reply("denied")
        continue
      }
      let ok = backgroundInput.send(line.components(separatedBy: " "), to: t)
      reply(ok ? "ok" : "denied")
      continue
    }
    if line == "activate" {
      if canControl, let t = target {
        AXUIElementSetAttributeValue(
          AXUIElementCreateApplication(t.pid), kAXFrontmostAttribute as CFString, kCFBooleanTrue)
        t.app?.activate()
        reply("ok")
      } else {
        reply("denied")
      }
      continue
    }
    // No window has been opened yet. Input and frames have nothing to act on.
    guard var t = target else {
      reply(line == "frame" ? "none" : "denied")
      continue
    }
    // A closed app or vanished window leaves the client without a target. Stay connected.
    guard t.app?.isTerminated == false else {
      target = nil
      reply(line == "frame" ? "none" : "denied")
      continue
    }
    defer { if target != nil { target = t } }
    if line != "frame" {
      reply(
        canControl && inject(line.components(separatedBy: " "), t.id, t.pid, t.bounds)
          ? "ok" : "denied")
      continue
    }
    guard let (rect, _, _) = snapshot(t.id, t.pid) else {
      let since = t.missingSince ?? Date()
      t.missingSince = since
      if Date().timeIntervalSince(since) > 20 {
        target = nil
        reply(line == "frame" ? "none" : "denied")
        continue
      }
      t.capture.reset()
      t.bounds = .zero
      reply("retry")
      continue
    }
    t.missingSince = nil
    guard let image = await t.capture.sample(rect) else {
      t.bounds = .zero
      reply("retry")
      continue
    }
    guard let (after, focus, _) = snapshot(t.id, t.pid), rect == after else {
      t.bounds = .zero
      reply("retry")
      continue
    }
    let w = image.width
    let h = image.height
    t.bounds = rect
    var data = Data(count: w * h * 4)
    data.withUnsafeMutableBytes { raw in
      guard
        let ctx = CGContext(
          data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
      else { fail("Cannot decode frame.") }
      ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    }
    reply(
      [Int(rect.minX), Int(rect.minY), Int(rect.width), Int(rect.height), w, h, focus ? 1 : 0].map(
        String.init
      ).joined(separator: " "))
    FileHandle.standardOutput.write(data)
  }
  exit(0)
}

@main struct WindowHelper {
  @MainActor static func main() {
    if CommandLine.arguments.contains("--permissions") {
      let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true]
      let ax = AXIsProcessTrustedWithOptions(options as CFDictionary)
      let capture = CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess()
      print(
        "Screen Recording \(capture), Accessibility \(ax). Restart the terminal after changing permissions."
      )
      exit(ax && capture ? 0 : 1)
    }

    guard CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() else {
      fail("Enable Screen Recording for the terminal in Privacy & Security, then relaunch.")
    }
    NSApplication.shared.setActivationPolicy(.prohibited)
    let stop = installStop()
    Task.detached {
      do { try await run(stop) } catch {
        fail(captureError(error as NSError, stage: "window list"))
      }
    }
    NSApplication.shared.run()

  }
}
