import AppKit
import Foundation

/**
 Chrome Memory Limit — owned by MacctlMenu, default ON.

 - Renderer process cap on cold start
 - RAM Limiter helper lives under Macctl Application Support (not a login item)
 - Watchdog: if Chrome is opened from Dock without flags, relaunch with limits

 Third-party extension: https://github.com/rekanator/ram-limiter
 */
enum ChromeMemoryLimit {
  private static let enabledKey = "macctl.chromeMemoryLimit.enabled"
  private static let limitGBKey = "macctl.chromeMemoryLimit.limitGB"
  private static let rendererKey = "macctl.chromeMemoryLimit.rendererLimit"
  private static let ramLimiterBundleId = "local.opera-ram-limiter"
  private static let ramLimiterRelease =
    "https://github.com/rekanator/ram-limiter/releases/download/v2.2/RAM-Limiter-2.2.zip"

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

  private static var supportRoot: String {
    NSHomeDirectory() + "/Library/Application Support/com.shellingfordh.macctl.menubar/ram-limiter"
  }

  static var extensionPath: String { supportRoot + "/extension" }

  private static var bundledRamLimiterApp: String { supportRoot + "/RAM Limiter.app" }

  private static var chromeApp: String { "/Applications/Google Chrome.app" }

  static var ramLimiterPath: String? {
    let fm = FileManager.default
    if fm.fileExists(atPath: bundledRamLimiterApp) { return bundledRamLimiterApp }
    // Legacy locations (migrated away from login-item installs)
    let legacy = [
      NSHomeDirectory() + "/Applications/RAM Limiter.app",
      "/Applications/RAM Limiter.app",
    ]
    return legacy.first { fm.fileExists(atPath: $0) }
  }

  /// Call on menubar launch when feature is enabled (default).
  static func applyOnLaunchIfEnabled() {
    registerDefaults()
    removeStandaloneExtras()
    guard isEnabled else {
      stopWatchdog()
      stopRamLimiter()
      return
    }
    DispatchQueue.global(qos: .utility).async {
      _ = ensureInstalled()
      applyRamLimiterPrefs(loginAtStartup: false)
      startRamLimiter()
      DispatchQueue.main.async {
        startWatchdog()
      }
      // If Chrome already up without flags, pull it under the cap once.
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

  /// Delete Dock helper / CLI shim / login item — MacctlMenu owns this now.
  static func removeStandaloneExtras() {
    let fm = FileManager.default
    let home = NSHomeDirectory()
    for path in [
      home + "/Applications/Google Chrome (Memory Limit).app",
      home + "/.local/bin/chrome-limited",
      home + "/.local/share/ram-limiter/README-macctl.txt",
    ] {
      try? fm.removeItem(atPath: path)
    }
    // Prefer helper under Application Support; drop login-item copies in ~/Applications
    if fm.fileExists(atPath: bundledRamLimiterApp),
       fm.fileExists(atPath: home + "/Applications/RAM Limiter.app") {
      try? fm.removeItem(atPath: home + "/Applications/RAM Limiter.app")
    }
    _ = run("/usr/bin/defaults", ["write", ramLimiterBundleId, "loginEnabled", "-bool", "false"])
    _ = run("/usr/bin/osascript", [
      "-e",
      "tell application \"System Events\" to delete (every login item whose name is \"RAM Limiter\")",
    ])
  }

  @discardableResult
  static func ensureInstalled() -> String? {
    let fm = FileManager.default
    try? fm.createDirectory(atPath: supportRoot, withIntermediateDirectories: true)

    let dest = extensionPath
    if let bundled = Bundle.main.resourceURL?
      .appendingPathComponent("ram-limiter-extension").path,
      fm.fileExists(atPath: bundled) {
      try? fm.removeItem(atPath: dest)
      try? fm.copyItem(atPath: bundled, toPath: dest)
    } else if !fm.fileExists(atPath: dest) {
      for legacy in [
        NSHomeDirectory() + "/.local/share/ram-limiter/extension",
        Bundle.main.bundlePath + "/Contents/Resources/ram-limiter-extension",
      ] where fm.fileExists(atPath: legacy) {
        try? fm.copyItem(atPath: legacy, toPath: dest)
        break
      }
    }

    // Migrate or download helper app into Application Support
    if !fm.fileExists(atPath: bundledRamLimiterApp) {
      let legacyHome = NSHomeDirectory() + "/Applications/RAM Limiter.app"
      if fm.fileExists(atPath: legacyHome) {
        try? fm.copyItem(atPath: legacyHome, toPath: bundledRamLimiterApp)
      } else {
        _ = downloadRamLimiterApp(to: bundledRamLimiterApp)
      }
    }
    _ = run("/usr/bin/xattr", ["-cr", bundledRamLimiterApp])
    return fm.fileExists(atPath: dest) ? dest : nil
  }

  private static func downloadRamLimiterApp(to dest: String) -> Bool {
    let fm = FileManager.default
    let tmp = NSTemporaryDirectory() + "macctl-ram-limiter-\(UUID().uuidString)"
    defer { try? fm.removeItem(atPath: tmp) }
    try? fm.createDirectory(atPath: tmp, withIntermediateDirectories: true)
    let zip = tmp + "/RAM-Limiter.zip"
    let task = Process()
    task.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
    task.arguments = ["-fsSL", "-o", zip, ramLimiterRelease]
    do {
      try task.run()
      task.waitUntilExit()
    } catch {
      return false
    }
    guard task.terminationStatus == 0 else { return false }
    let unzip = Process()
    unzip.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
    unzip.arguments = ["-qo", zip, "-d", tmp]
    do {
      try unzip.run()
      unzip.waitUntilExit()
    } catch {
      return false
    }
    let found = (try? fm.subpathsOfDirectory(atPath: tmp))?
      .first { $0.hasSuffix("RAM Limiter.app") }
    let appSrc: String
    if let found {
      appSrc = (tmp as NSString).appendingPathComponent(found)
    } else {
      let guess = tmp + "/RAM Limiter/RAM Limiter.app"
      guard fm.fileExists(atPath: guess) else { return false }
      appSrc = guess
    }
    try? fm.removeItem(atPath: dest)
    do {
      try fm.copyItem(atPath: appSrc, toPath: dest)
    } catch {
      return false
    }
    return fm.fileExists(atPath: dest)
  }

  static func applyRamLimiterPrefs(loginAtStartup: Bool) {
    let gb = limitGB
    _ = run("/usr/bin/defaults", ["write", ramLimiterBundleId, "selected", "-string", "chrome"])
    _ = run("/usr/bin/defaults", ["write", ramLimiterBundleId, "limitGB", "-int", "\(gb)"])
    _ = run("/usr/bin/defaults", ["write", ramLimiterBundleId, "chrome.limitGB", "-int", "\(gb)"])
    _ = run("/usr/bin/defaults", [
      "write", ramLimiterBundleId, "loginEnabled", "-bool", loginAtStartup ? "true" : "false",
    ])
    let py = """
    import plistlib,subprocess,pathlib
    subprocess.run(['defaults','export','\(ramLimiterBundleId)','/tmp/macctl-ramlim.plist'],check=False)
    p=pathlib.Path('/tmp/macctl-ramlim.plist')
    d={}
    if p.exists():
      try: d=plistlib.load(open(p,'rb'))
      except Exception: d={}
    b=list(d.get('browsers') or [])
    if 'chrome' not in b: b.append('chrome')
    d['browsers']=b
    d['selected']='chrome'
    d['limitGB']=\(gb)
    d['chrome.limitGB']=\(gb)
    d['loginEnabled']=\(loginAtStartup ? "True" : "False")
    d['loginConfigured']=True
    plistlib.dump(d, open(p,'wb'))
    subprocess.run(['defaults','import','\(ramLimiterBundleId)',str(p)],check=False)
    """
    _ = run("/usr/bin/python3", ["-c", py])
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
      _ = run("/usr/bin/python3", ["-c", py])
    }
  }

  static func startRamLimiter() {
    guard let path = ramLimiterPath else { return }
    if isRamLimiterRunning() { return }
    NSWorkspace.shared.open(URL(fileURLWithPath: path))
  }

  static func stopRamLimiter() {
    _ = run("/usr/bin/killall", ["RAMLimiter"])
  }

  static func isRamLimiterRunning() -> Bool {
    run("/usr/bin/pgrep", ["-x", "RAMLimiter"]).status == 0
  }

  static func isChromeRunning() -> Bool {
    run("/usr/bin/pgrep", ["-x", "Google Chrome"]).status == 0
  }

  /// True if the main Chrome process was started with our flags.
  static func chromeHasLimitFlags() -> Bool {
    let r = run("/bin/ps", ["-axo", "args="])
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
    if !isRamLimiterRunning() {
      DispatchQueue.global(qos: .utility).async { startRamLimiter() }
    }
    guard isChromeRunning() else { return }
    guard !chromeHasLimitFlags() else { return }
    if let last = lastEnforceAt, Date().timeIntervalSince(last) < enforceCooldown { return }
    lastEnforceAt = Date()
    DispatchQueue.global(qos: .userInitiated).async {
      _ = openChromeLimited()
    }
  }

  /// Quit Chrome (if needed) and open with limit flags + extension.
  @discardableResult
  static func openChromeLimited() -> String {
    registerDefaults()
    guard isEnabled else {
      NSWorkspace.shared.open(URL(fileURLWithPath: chromeApp))
      return L("chromeLimit.disabledOpened")
    }
    guard FileManager.default.fileExists(atPath: chromeApp) else {
      return L("chromeLimit.noChrome")
    }
    _ = ensureInstalled()
    applyRamLimiterPrefs(loginAtStartup: false)
    startRamLimiter()

    // Capture open tab URLs so Dock relaunch doesn't lose the session
    var urls: [String] = []
    if isChromeRunning() {
      urls = chromeTabURLs()
      let quit = Process()
      quit.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
      quit.arguments = ["-e", "tell application \"Google Chrome\" to quit"]
      try? quit.run()
      quit.waitUntilExit()
      for _ in 0..<30 {
        if !isChromeRunning() { break }
        Thread.sleep(forTimeInterval: 0.4)
      }
      Thread.sleep(forTimeInterval: 0.4)
    }
    applyChromeLocalStateTweaks()
    let ext = extensionPath
    guard FileManager.default.fileExists(atPath: ext) else {
      return L("chromeLimit.noExtension")
    }
    let open = Process()
    open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    open.arguments = [
      "-na", "Google Chrome",
      "--args",
      "--renderer-process-limit=\(rendererLimit)",
      "--load-extension=\(ext)",
    ]
    do {
      try open.run()
      open.waitUntilExit()
    } catch {
      return error.localizedDescription
    }
    if !urls.isEmpty {
      Thread.sleep(forTimeInterval: 1.2)
      reopenChromeURLs(urls)
    }
    return String(format: L("chromeLimit.opened"), limitGB, rendererLimit)
  }

  private static func chromeTabURLs() -> [String] {
    let script = """
    set out to {}
    try
      tell application "Google Chrome"
        repeat with w in windows
          repeat with t in tabs of w
            set end of out to (URL of t as text)
          end repeat
        end repeat
      end tell
    end try
    set AppleScript's text item delimiters to linefeed
    return out as text
    """
    let r = run("/usr/bin/osascript", ["-e", script])
    guard r.status == 0 else { return [] }
    return r.out
      .split(separator: "\n")
      .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { $0.hasPrefix("http") || $0.hasPrefix("chrome") || $0.hasPrefix("file") }
  }

  private static func reopenChromeURLs(_ urls: [String]) {
    let unique = Array(NSOrderedSet(array: urls)) as? [String] ?? urls
    let capped = Array(unique.prefix(40))
    guard !capped.isEmpty else { return }
    var lines = ["tell application \"Google Chrome\""]
    lines.append("  activate")
    if let first = capped.first {
      lines.append("  if (count of windows) = 0 then make new window")
      lines.append("  set URL of active tab of front window to \"\(escapeAS(first))\"")
    }
    for u in capped.dropFirst() {
      lines.append("  tell front window to make new tab with properties {URL:\"\(escapeAS(u))\"}")
    }
    lines.append("end tell")
    _ = run("/usr/bin/osascript", ["-e", lines.joined(separator: "\n")])
  }

  private static func escapeAS(_ s: String) -> String {
    s.replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: "\"", with: "\\\"")
  }

  static func statusSummary() -> String {
    registerDefaults()
    let on = isEnabled ? L("chromeLimit.on") : L("chromeLimit.off")
    let lim = ramLimiterPath != nil ? "helper ✓" : "helper ✗"
    let ext = FileManager.default.fileExists(atPath: extensionPath) ? "ext ✓" : "ext ✗"
    let flags = chromeHasLimitFlags() ? "flags ✓" : (isChromeRunning() ? "flags ✗" : "chrome off")
    return "\(on) · \(limitGB)GB · \(lim) · \(ext) · \(flags)"
  }

  private struct CmdResult {
    var status: Int32
    var out: String
  }

  @discardableResult
  private static func run(_ exe: String, _ args: [String]) -> CmdResult {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: exe)
    p.arguments = args
    let out = Pipe()
    let err = Pipe()
    p.standardOutput = out
    p.standardError = err
    do {
      try p.run()
      p.waitUntilExit()
    } catch {
      return CmdResult(status: -1, out: error.localizedDescription)
    }
    let data = out.fileHandleForReading.readDataToEndOfFile()
    let s = String(data: data, encoding: .utf8) ?? ""
    return CmdResult(status: p.terminationStatus, out: s)
  }
}
