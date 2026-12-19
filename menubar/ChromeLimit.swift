import AppKit
import Foundation

/**
 Chrome Memory Limit — owned by MacctlMenu only (default ON).

 No third-party menu-bar icon. Caps Chrome via:
 1. `--renderer-process-limit` on cold start
 2. Chrome Memory Saver (Local State) at Maximum
 3. Watchdog: Dock launches without flags get relaunched with the cap
 */
enum ChromeMemoryLimit {
  private static let enabledKey = "macctl.chromeMemoryLimit.enabled"
  private static let limitGBKey = "macctl.chromeMemoryLimit.limitGB"
  private static let rendererKey = "macctl.chromeMemoryLimit.rendererLimit"

  private static var watchdog: Timer?
  private static var lastEnforceAt: Date?
  private static let enforceCooldown: TimeInterval = 45

  static func registerDefaults() {
    UserDefaults.standard.register(defaults: [
      enabledKey: true,
      limitGBKey: 3,
      rendererKey: 3,
    ])
  }

  static var isEnabled: Bool {
    get {
      if UserDefaults.standard.object(forKey: enabledKey) == nil { return true }
      return UserDefaults.standard.bool(forKey: enabledKey)
    }
    set { UserDefaults.standard.set(newValue, forKey: enabledKey) }
  }

  static var limitGB: Int {
    get {
      let v = UserDefaults.standard.integer(forKey: limitGBKey)
      return v > 0 ? v : 3
    }
    set { UserDefaults.standard.set(max(2, min(12, newValue)), forKey: limitGBKey) }
  }

  static var rendererLimit: Int {
    get {
      let v = UserDefaults.standard.integer(forKey: rendererKey)
      return v > 0 ? v : 3
    }
    set { UserDefaults.standard.set(max(1, min(8, newValue)), forKey: rendererKey) }
  }

  /// Presets shown in the menubar submenu (lower = less RAM, tighter).
  static let rendererChoices: [Int] = [2, 3, 4, 6, 8]

  private static var chromeApp: String { "/Applications/Google Chrome.app" }

  /// Call on menubar launch when feature is enabled (default).
  static func applyOnLaunchIfEnabled() {
    registerDefaults()
    removeStandaloneExtras()
    stopRamLimiter() // never keep the purple helper icon
    guard isEnabled else {
      stopWatchdog()
      return
    }
    DispatchQueue.global(qos: .utility).async {
      DispatchQueue.main.async { startWatchdog() }
      if isChromeRunning() && !chromeHasLimitFlags() {
        _ = openChromeLimited()
      }
    }
  }

  static func setEnabled(_ on: Bool) {
    isEnabled = on
    if on {
      applyOnLaunchIfEnabled()
    } else {
      stopWatchdog()
      stopRamLimiter()
      removeStandaloneExtras()
    }
  }

  /// Remove legacy RAM Limiter / Dock helper / login item / purple icon process.
  static func removeStandaloneExtras() {
    let fm = FileManager.default
    let home = NSHomeDirectory()
    for path in [
      home + "/Applications/Google Chrome (Memory Limit).app",
      home + "/.local/bin/chrome-limited",
      home + "/.local/share/ram-limiter/README-macctl.txt",
      home + "/Applications/RAM Limiter.app",
      "/Applications/RAM Limiter.app",
      home + "/Library/Application Support/com.shellingfordh.macctl.menubar/ram-limiter/RAM Limiter.app",
    ] {
      try? fm.removeItem(atPath: path)
    }
    _ = run("/usr/bin/defaults", ["write", "local.opera-ram-limiter", "loginEnabled", "-bool", "false"], timeout: 5)
    _ = run("/usr/bin/osascript", [
      "-e",
      "tell application \"System Events\" to delete (every login item whose name is \"RAM Limiter\")",
    ], timeout: 8)
    stopRamLimiter()
  }

  static func applyChromeLocalStateTweaks() {
    let py = """
    import json
    from pathlib import Path
    p = Path.home() / 'Library/Application Support/Google/Chrome/Local State'
    if not p.exists(): raise SystemExit
    d = json.loads(p.read_text(encoding='utf-8'))
    he = d.setdefault('performance_tuning', {}).setdefault('high_efficiency_mode', {})
    if he.get('state', 0) == 0: he['state'] = 1
    he['aggressiveness'] = 2
    d.setdefault('browser', {}).setdefault('hovercard', {})['memory_usage_enabled'] = True
    p.write_text(json.dumps(d, separators=(',', ':'), ensure_ascii=False), encoding='utf-8')
    """
    if !isChromeRunning() {
      _ = run("/usr/bin/python3", ["-c", py], timeout: 10)
    }
  }

  static func stopRamLimiter() {
    _ = run("/usr/bin/killall", ["RAMLimiter"], timeout: 3)
  }

  static func isChromeRunning() -> Bool {
    run("/usr/bin/pgrep", ["-x", "Google Chrome"], timeout: 3).status == 0
  }

  static func chromeHasLimitFlags() -> Bool {
    let r = run("/bin/ps", ["-axo", "args="], timeout: 5)
    for line in r.out.split(separator: "\n") {
      let s = String(line)
      if s.contains("Google Chrome.app/Contents/MacOS/Google Chrome"),
         s.contains("renderer-process-limit=") {
        return true
      }
    }
    return false
  }

  private static func startWatchdog() {
    stopWatchdog()
    let t = Timer(timeInterval: 20, repeats: true) { _ in
      tickWatchdog()
    }
    t.tolerance = 5
    RunLoop.main.add(t, forMode: .common)
    watchdog = t
    tickWatchdog()
  }

  private static func stopWatchdog() {
    watchdog?.invalidate()
    watchdog = nil
  }

  private static func tickWatchdog() {
    guard isEnabled else { return }
    // Ensure purple helper never comes back
    if run("/usr/bin/pgrep", ["-x", "RAMLimiter"], timeout: 2).status == 0 {
      stopRamLimiter()
    }
    guard isChromeRunning() else { return }
    guard !chromeHasLimitFlags() else { return }
    if let last = lastEnforceAt, Date().timeIntervalSince(last) < enforceCooldown { return }
    lastEnforceAt = Date()
    DispatchQueue.global(qos: .userInitiated).async {
      _ = openChromeLimited()
    }
  }

  /// Quit Chrome (if needed) and open with renderer cap. No AppleScript, no extra icons.
  @discardableResult
  static func openChromeLimited() -> String {
    registerDefaults()
    lastEnforceAt = Date()
    stopRamLimiter()
    guard isEnabled else {
      NSWorkspace.shared.open(URL(fileURLWithPath: chromeApp))
      return L("chromeLimit.disabledOpened")
    }
    guard FileManager.default.fileExists(atPath: chromeApp) else {
      return L("chromeLimit.noChrome")
    }

    if isChromeRunning() {
      _ = run("/usr/bin/killall", ["Google Chrome"], timeout: 5)
      for _ in 0..<20 {
        if !isChromeRunning() { break }
        Thread.sleep(forTimeInterval: 0.25)
      }
      if isChromeRunning() {
        _ = run("/usr/bin/killall", ["-9", "Google Chrome"], timeout: 3)
        Thread.sleep(forTimeInterval: 0.3)
      }
    }
    applyChromeLocalStateTweaks()
    let r = run(
      "/usr/bin/open",
      [
        "-na", "Google Chrome",
        "--args",
        "--renderer-process-limit=\(rendererLimit)",
      ],
      timeout: 8
    )
    if r.status != 0 {
      return r.out.isEmpty ? L("chromeLimit.openFailed") : r.out
    }
    return String(format: L("chromeLimit.opened"), rendererLimit)
  }

  static func statusSummary() -> String {
    registerDefaults()
    let on = isEnabled ? L("chromeLimit.on") : L("chromeLimit.off")
    let flags = chromeHasLimitFlags() ? "flags ✓" : (isChromeRunning() ? "flags ✗" : "chrome off")
    return "\(on) · renderers ≤ \(rendererLimit) · \(flags)"
  }

  private struct CmdResult {
    var status: Int32
    var out: String
  }

  @discardableResult
  private static func run(_ exe: String, _ args: [String], timeout: TimeInterval = 20) -> CmdResult {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: exe)
    p.arguments = args
    let out = Pipe()
    let err = Pipe()
    p.standardOutput = out
    p.standardError = err
    do {
      try p.run()
    } catch {
      return CmdResult(status: -1, out: error.localizedDescription)
    }
    let group = DispatchGroup()
    group.enter()
    DispatchQueue.global(qos: .userInitiated).async {
      p.waitUntilExit()
      group.leave()
    }
    if group.wait(timeout: .now() + timeout) == .timedOut {
      p.terminate()
      return CmdResult(status: -1, out: "timeout")
    }
    let data = out.fileHandleForReading.readDataToEndOfFile()
    let errData = err.fileHandleForReading.readDataToEndOfFile()
    var s = String(data: data, encoding: .utf8) ?? ""
    if s.isEmpty { s = String(data: errData, encoding: .utf8) ?? "" }
    return CmdResult(status: p.terminationStatus, out: s)
  }
}
