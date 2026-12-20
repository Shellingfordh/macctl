import AppKit
import Foundation

/**
 Chrome Memory Limit — MacctlMenu only (default ON).

 Cold-open Chrome with `--renderer-process-limit`. When enabled, also listen for
 Chrome launches via NSWorkspace (no polling): if Chrome starts without the flag,
 quit it once and reopen with limits. No RSS watchdog. No AppleScript.
 */
enum ChromeMemoryLimit {
  private static let enabledKey = "macctl.chromeMemoryLimit.enabled"
  private static let limitGBKey = "macctl.chromeMemoryLimit.limitGB"
  private static let rendererKey = "macctl.chromeMemoryLimit.rendererLimit"
  private static let chromeBundleId = "com.google.Chrome"

  private static var launchObserver: NSObjectProtocol?
  private static var ensureWorkItem: DispatchWorkItem?
  private static var relaunchInProgress = false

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

  static let gbChoices: [Int] = [2, 3, 4, 6, 8]
  static let rendererChoices: [Int] = [2, 3, 4, 6, 8]

  private static var chromeApp: String { "/Applications/Google Chrome.app" }

  /// Menubar start: cleanup + event observer (no polling). One-shot ensure if Chrome already up.
  static func applyOnLaunchIfEnabled() {
    registerDefaults()
    DispatchQueue.global(qos: .utility).async {
      removeStandaloneExtras()
      stopRamLimiter()
      guard isEnabled else {
        stopLaunchObserver()
        return
      }
      startLaunchObserver()
      if isChromeRunning() {
        if chromeHasLimitFlags() {
          applyChromeLocalStateTweaks()
        } else {
          scheduleEnsureLimited(delay: 2.0)
        }
      } else {
        applyChromeLocalStateTweaks()
      }
    }
  }

  static func setEnabled(_ on: Bool) {
    isEnabled = on
    if on {
      applyOnLaunchIfEnabled()
    } else {
      stopLaunchObserver()
      stopRamLimiter()
      removeStandaloneExtras()
    }
  }

  /// Idle: zero cost. Wakes only when an app launches.
  static func startLaunchObserver() {
    guard launchObserver == nil else { return }
    launchObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didLaunchApplicationNotification,
      object: nil,
      queue: nil
    ) { note in
      guard isEnabled, !relaunchInProgress else { return }
      guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
      guard app.bundleIdentifier == chromeBundleId else { return }
      scheduleEnsureLimited(delay: 1.5)
    }
  }

  static func stopLaunchObserver() {
    if let obs = launchObserver {
      NSWorkspace.shared.notificationCenter.removeObserver(obs)
      launchObserver = nil
    }
    ensureWorkItem?.cancel()
    ensureWorkItem = nil
  }

  private static func scheduleEnsureLimited(delay: TimeInterval) {
    ensureWorkItem?.cancel()
    let work = DispatchWorkItem {
      ensureChromeLimitedIfNeeded()
    }
    ensureWorkItem = work
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + delay, execute: work)
  }

  /// If Chrome is running without `--renderer-process-limit`, quit once and cold-open with flags.
  static func ensureChromeLimitedIfNeeded() {
    registerDefaults()
    guard isEnabled, !relaunchInProgress else { return }
    guard isChromeRunning() else { return }
    if chromeHasLimitFlags() { return }
    relaunchInProgress = true
    DispatchQueue.global(qos: .userInitiated).async {
      defer {
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 3) {
          relaunchInProgress = false
        }
      }
      _ = quitChromeSoft()
      // Wait until gone (max ~12s)
      for _ in 0..<24 {
        if !isChromeRunning() { break }
        usleep(500_000)
      }
      if isChromeRunning() {
        _ = forceQuitChrome()
        for _ in 0..<10 {
          if !isChromeRunning() { break }
          usleep(300_000)
        }
      }
      guard !isChromeRunning() else { return }
      applyChromeLocalStateTweaks()
      _ = coldOpenWithLimits()
    }
  }

  @discardableResult
  private static func quitChromeSoft() -> Bool {
    let apps = NSRunningApplication.runningApplications(withBundleIdentifier: chromeBundleId)
    guard !apps.isEmpty else { return true }
    for app in apps {
      _ = app.terminate()
    }
    return true
  }

  @discardableResult
  private static func forceQuitChrome() -> Bool {
    let apps = NSRunningApplication.runningApplications(withBundleIdentifier: chromeBundleId)
    for app in apps {
      _ = app.forceTerminate()
    }
    if isChromeRunning() {
      _ = run("/usr/bin/killall", ["Google Chrome"], timeout: 2)
    }
    return !isChromeRunning()
  }

  @discardableResult
  private static func coldOpenWithLimits() -> Bool {
    guard FileManager.default.fileExists(atPath: chromeApp) else { return false }
    let r = run(
      "/usr/bin/open",
      ["-na", "Google Chrome", "--args", "--renderer-process-limit=\(rendererLimit)"],
      timeout: 5
    )
    return r.status == 0
  }

  /// Delete leftover helper apps/files. Never osascript / System Events (hangs on Automation TCC).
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
    // defaults only — no AppleScript
    _ = run("/usr/bin/defaults", ["write", "local.opera-ram-limiter", "loginEnabled", "-bool", "false"], timeout: 2)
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
    _ = run("/usr/bin/python3", ["-c", py], timeout: 5)
  }

  static func stopRamLimiter() {
    _ = run("/usr/bin/killall", ["RAMLimiter"], timeout: 1)
  }

  static func isChromeRunning() -> Bool {
    run("/usr/bin/pgrep", ["-x", "Google Chrome"], timeout: 1).status == 0
  }

  static func chromeHasLimitFlags() -> Bool {
    let ids = run("/usr/bin/pgrep", ["-x", "Google Chrome"], timeout: 1)
    guard ids.status == 0 else { return false }
    let pids = ids.out.split(whereSeparator: { $0.isNewline || $0.isWhitespace })
      .map(String.init)
      .filter { !$0.isEmpty }
    guard !pids.isEmpty else { return false }
    let r = run("/bin/ps", ["-o", "args=", "-p", pids.joined(separator: ",")], timeout: 1)
    return r.out.contains("renderer-process-limit=")
  }

  /// Menu action: cold-open with limits; if already running without flags, restart once.
  @discardableResult
  static func openChromeLimited() -> String {
    registerDefaults()
    stopRamLimiter()
    startLaunchObserver()
    guard isEnabled else {
      NSWorkspace.shared.open(URL(fileURLWithPath: chromeApp))
      return L("chromeLimit.disabledOpened")
    }
    guard FileManager.default.fileExists(atPath: chromeApp) else {
      return L("chromeLimit.noChrome")
    }
    if isChromeRunning() {
      if chromeHasLimitFlags() {
        return String(format: L("chromeLimit.alreadyLimited"), limitGB, rendererLimit)
      }
      ensureChromeLimitedIfNeeded()
      return L("chromeLimit.relaunching")
    }
    applyChromeLocalStateTweaks()
    if !coldOpenWithLimits() {
      return L("chromeLimit.openFailed")
    }
    return String(format: L("chromeLimit.opened"), limitGB, rendererLimit)
  }

  static func statusSummary() -> String {
    registerDefaults()
    let on = isEnabled ? L("chromeLimit.on") : L("chromeLimit.off")
    let flags = chromeHasLimitFlags() ? "flags ✓" : (isChromeRunning() ? "running (no relaunch)" : "chrome off")
    return "\(on) · ≤\(limitGB)GB · renderers ≤ \(rendererLimit) · \(flags)"
  }

  private struct CmdResult {
    var status: Int32
    var out: String
  }

  /// Hard-bounded process runner — always kills on timeout (no hung osascript leftovers).
  @discardableResult
  private static func run(_ exe: String, _ args: [String], timeout: TimeInterval = 5) -> CmdResult {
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
    DispatchQueue.global(qos: .utility).async {
      p.waitUntilExit()
      group.leave()
    }
    if group.wait(timeout: .now() + timeout) == .timedOut {
      p.terminate()
      usleep(100_000)
      if p.isRunning {
        kill(p.processIdentifier, SIGKILL)
      }
      // Don't block forever on waitUntilExit after kill
      _ = group.wait(timeout: .now() + 0.5)
      return CmdResult(status: -1, out: "timeout")
    }
    let data = out.fileHandleForReading.readDataToEndOfFile()
    let errData = err.fileHandleForReading.readDataToEndOfFile()
    var s = String(data: data, encoding: .utf8) ?? ""
    if s.isEmpty { s = String(data: errData, encoding: .utf8) ?? "" }
    return CmdResult(status: p.terminationStatus, out: s)
  }
}
