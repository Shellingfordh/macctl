import AppKit
import AVFoundation
import CryptoKit
import Darwin
import Foundation
import ImageIO

/**
 Full Disk Access — the one permission Clean needs for all user folders.
 macOS has no API to grant it; we detect + open System Settings once until enabled.
 */
enum FullDiskAccess {
  static var bundleId: String {
    Bundle.main.bundleIdentifier ?? "com.shellingfordh.macctl.menubar"
  }

  /// Silent live check only — never list Downloads/Desktop/Containers (that spams TCC dialogs).
  /// Ad-hoc re-sign can leave Settings showing ON while these reads still fail.
  static func isGranted() -> Bool {
    let home = NSHomeDirectory()
    // File opens that fail quietly without per-folder permission sheets.
    let files = [
      home + "/Library/Safari/Bookmarks.plist",
      home + "/Library/Safari/CloudTabs.db",
      home + "/Library/Application Support/Knowledge/knowledgeC.db",
      home + "/Library/Application Support/com.apple.TCC/TCC.db",
    ]
    for path in files {
      guard FileManager.default.fileExists(atPath: path) else { continue }
      if (try? Data(contentsOf: URL(fileURLWithPath: path), options: [.mappedIfSafe])) != nil {
        return true
      }
    }
    return false
  }

  /// Optional: clear stale TCC row after ad-hoc re-sign (user must opt in — never auto).
  @discardableResult
  static func resetGrant() -> Bool {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/tccutil")
    p.arguments = ["reset", "SystemPolicyAllFiles", bundleId]
    p.standardOutput = Pipe()
    p.standardError = Pipe()
    do {
      try p.run()
      p.waitUntilExit()
      return p.terminationStatus == 0
    } catch {
      return false
    }
  }

  static func openSystemSettings() {
    let candidates = [
      "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_AllFiles",
      "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
    ]
    for s in candidates {
      if let url = URL(string: s), NSWorkspace.shared.open(url) { return }
    }
  }
}

/// Which duplicate copy to keep (the other copies are listed for deletion).
enum DuplicateKeepPolicy: Int {
  case older = 0 // keep oldest mtime
  case newer = 1 // keep newest mtime
}

/**
 Native scan + delete inside MacctlMenu.app (no Node).
 Quick Clean skips recursive `du`; freed bytes use volume free delta.
 Clean scans Downloads / Desktop / Documents / Movies after Full Disk Access.
 */
private enum ScanLog {
  private static let dir = NSHomeDirectory() + "/Library/Logs/macctl"
  private static let file = dir + "/scan.log"

  static func write(_ msg: String) {
    let line = "\(ISO8601DateFormatter().string(from: Date()))  \(msg)\n"
    let fm = FileManager.default
    try? fm.createDirectory(atPath: dir, withIntermediateDirectories: true)
    if !fm.fileExists(atPath: file) {
      fm.createFile(atPath: file, contents: line.data(using: .utf8))
      return
    }
    guard let handle = FileHandle(forWritingAtPath: file) else { return }
    defer { try? handle.close() }
    _ = try? handle.seekToEnd()
    if let data = line.data(using: .utf8) {
      try? handle.write(contentsOf: data)
    }
  }
}

/// Loads `shared/clean-tiers.json` + `shared/ml-path-roots.json` from the app bundle
/// (same files the CLI uses — single source of truth).
private enum SharedContracts {
  static let tiers: [String: Any] = loadJSON("clean-tiers") ?? [:]
  static let mlRoots: [String: Any] = loadJSON("ml-path-roots") ?? [:]

  static var quick: [String] {
    (tiers["quick"] as? [String]) ?? [
      "trash", "temp", "browser", "user-cache", "home-cache", "user-logs",
      "homebrew", "launch-orphans", "rebuildable", "apps", "purgeable",
    ]
  }

  static var moderate: [String] {
    (tiers["moderate"] as? [String]) ?? [
      "finder", "dev", "mail-backups", "app-support-orphans", "container-orphans",
      "group-container-orphans", "root-orphans",
    ]
  }

  /// Clean… shows these but never pre-checks (user must opt in).
  static var optIn: Set<String> {
    Set((tiers["optIn"] as? [String]) ?? ["finder", "root-orphans"])
  }

  static var risky: [String] {
    (tiers["risky"] as? [String]) ?? [
      "large-files", "duplicates", "installer", "ios-backups",
      "leftovers", "mail-attachments", "document-versions", "ml-models",
    ]
  }

  static var riskyOrder: [String] {
    (tiers["riskyOrder"] as? [String]) ?? [
      "duplicates", "large-files", "installer", "ios-backups", "ml-models",
      "leftovers", "mail-attachments", "document-versions",
    ]
  }

  static var homeCacheMlSkip: Set<String> {
    let arr = (tiers["homeCacheMlSkip"] as? [String]) ?? [
      "huggingface", "torch", "mlx", "llama.cpp", "llama-cpp", "gpt4all",
      "lm-studio", "lmstudio", "whisper", "huggingface_hub", "transformers", "diffusers",
    ]
    return Set(arr.map { $0.lowercased() })
  }

  private static func loadJSON(_ name: String) -> [String: Any]? {
    let fm = FileManager.default
    var urls: [URL] = []
    if let u = Bundle.main.url(forResource: name, withExtension: "json", subdirectory: "shared") {
      urls.append(u)
    }
    if let res = Bundle.main.resourceURL {
      urls.append(res.appendingPathComponent("shared/\(name).json"))
      urls.append(res.appendingPathComponent("macctl/\(name).json"))
    }
    // Dev: run from repo without bundle Resources
    let home = NSHomeDirectory()
    let candidates = [
      "\(home)/Projects/macctl/shared/\(name).json",
      "\(home)/projects/macctl/shared/\(name).json",
    ]
    for c in candidates { urls.append(URL(fileURLWithPath: c)) }
    for url in urls {
      guard fm.fileExists(atPath: url.path),
            let data = try? Data(contentsOf: url),
            let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
      return obj
    }
    ScanLog.write("SharedContracts missing \(name).json — using fallbacks")
    return nil
  }
}

enum AppCleaner {
  private static var cachedUserFiles: [(path: String, name: String, size: Int64, modified: Date, folder: String)]?
  /// Reuse user-folder walk when roots unchanged (avoids redoing Clean scan work).
  private static var scanFingerprint: String?
  private static var scanCachedAt: Date?
  private static var scanRowsByKeep: [Int: [CatRow]] = [:]
  private static let scanTTL: TimeInterval = 180 // 3 minutes

  struct Item {
    var path: String
    var size: Int64
    var category: String
    var name: String
    var emptyOnly: Bool
    var risk: String
  }

  struct Result {
    var ok: Int
    var failed: Int
    var freed: Int64
    var errors: [String]
    var notes: [String] = []
  }

  private static var home: String { NSHomeDirectory() }

  private static func p(_ parts: String...) -> String {
    ([home] + parts).joined(separator: "/")
  }

  /// Quick Clean (one-click): rebuildable junk only — no backups, orphans, or ML weights.
  static var quickCategories: [String] { SharedContracts.quick }

  /// Clean… panel, pre-checked (review once): backups / orphans / dev caches.
  static var cleanModerateCategories: [String] { SharedContracts.moderate }

  /// Clean… panel, default unchecked (from shared contract; path aggregates only below).
  static var riskyCategories: [String] { SharedContracts.risky }

  static var riskyOrder: [String] { SharedContracts.riskyOrder }

  static var optInCategories: Set<String> { SharedContracts.optIn }

  /// Default Clean… checkbox: skip risky + opt-in (e.g. finder / .DS_Store).
  static func isDefaultSelected(id: String, risk: String) -> Bool {
    risk != "risky" && !optInCategories.contains(id)
  }

  /// Risky categories that are path aggregates (LLM models are per-target rows, not here).
  static let riskyCollectCategories: [String] = [
    "leftovers", "mail-attachments", "document-versions",
  ]

  /// ~/.cache names that are LLM weights — listed under ml-models (opt-in), never Quick.
  private static var homeCacheMlSkip: Set<String> { SharedContracts.homeCacheMlSkip }

  static func categoryTitle(_ id: String) -> String {
    switch id {
    case "trash": return L("cat.trash")
    case "temp": return L("cat.temp")
    case "finder": return L("cat.finder")
    case "browser": return L("cat.browser")
    case "user-cache": return L("cat.user-cache")
    case "user-logs": return L("cat.user-logs")
    case "homebrew": return L("cat.homebrew")
    case "dev": return L("cat.dev")
    case "apps": return L("cat.apps")
    case "ml-models": return L("cat.ml-models")
    case "launch-orphans": return L("cat.launch-orphans")
    case "app-support-orphans": return L("cat.app-support-orphans")
    case "container-orphans": return L("cat.container-orphans")
    case "group-container-orphans": return L("cat.group-container-orphans")
    case "root-orphans": return L("cat.root-orphans")
    case "purgeable": return L("purgeable").replacingOccurrences(of: "…", with: "")
    case "home-cache": return L("cat.home-cache")
    case "mail-backups": return L("cat.mail-backups")
    case "rebuildable": return L("cat.rebuildable")
    case "leftovers": return L("cat.leftovers")
    case "mail-attachments": return L("cat.mail-attachments")
    case "document-versions": return L("cat.document-versions")
    case "large-files": return L("cat.large-files")
    case "duplicates": return L("cat.duplicates")
    case "installer": return L("cat.installer")
    case "ios-backups": return L("cat.ios-backups")
    default: return id
    }
  }

  /// Fast path for menu Quick Clean: no recursive `du`; report freed via disk free delta.
  /// After delete, re-pins App Support names from ~/.config/macctl/appsupport-block.txt (if any).
  static func runQuickClean() -> Result {
    let before = volumeFreeBytes()
    let items = collect(ids: quickCategories.filter { $0 != "purgeable" }, measure: false)
    var r = delete(items, parallel: true)
    if quickCategories.contains("purgeable") {
      let reclaim = reclaimDiskAndMemory()
      r.notes.append(reclaim)
      if r.ok == 0 { r.ok = 1 }
    }
    // Re-pin existing config targets only (no full scan — menu Refresh does that).
    let pin = pinAppSupportBlocks(refresh: false)
    if !pin.ok, r.errors.count < 8 {
      r.errors.append(pin.detail)
    }
    let after = volumeFreeBytes()
    if after > before {
      r.freed = Int64(after - before)
    } else if r.freed <= 0, r.ok > 0 {
      // APFS sometimes delays free-space update — sample paths we cleared with a short cap
      r.freed = estimateFreedFallback(items)
    }
    return r
  }

  /// Home folders used for risky Clean file walks (large files / dupes / installers).
  /// Application Support is handled separately as top-level large folders only.
  static func userFolderRoots() -> [String] {
    [
      p("Downloads"),
      p("Desktop"),
      p("Documents"),
      p("Movies"),
      p("Pictures"),
    ].filter { FileManager.default.fileExists(atPath: $0) }
  }

  /// Config path — rewritten by refresh from real oversized folders.
  private static var blockListFile: String {
    p(".config", "macctl", "appsupport-block.txt")
  }

  private static let appSupportSizeThreshold: Int64 = 200 * 1024 * 1024

  private static func isProtectedAppSupport(_ name: String) -> Bool {
    let n = name.lowercased()
    let exact: Set<String> = [
      "google", "chromium", "bravesoftware", "arc", "microsoft edge",
      "cursor", "code", "code - insiders", "antigravity ide",
      "addressbook", "icloud", "knowledge", "callhistorydb",
      "firefox", "safari",
      "com.apple.protectedcloudstorage", "com.apple.wallpaper",
      "com.apple.siri.inference", "com.apple.itunescloud",
      "com.apple.ap.promotedcontentd", "com.apple.sbd",
    ]
    if exact.contains(n) { return true }
    if n.hasPrefix("com.apple.") { return true }
    if n.hasPrefix("com.shellingfordh.") { return true }
    if n.hasPrefix("claude") { return true }
    if n.contains("chrome") { return true }
    return false
  }

  private static func folderBytesApprox(_ path: String) -> Int64 {
    let task = Process()
    task.executableURL = URL(fileURLWithPath: "/usr/bin/du")
    task.arguments = ["-sk", path]
    let out = Pipe()
    task.standardOutput = out
    task.standardError = FileHandle.nullDevice
    do { try task.run() } catch { return 0 }
    task.waitUntilExit()
    let data = out.fileHandleForReading.readDataToEndOfFile()
    let s = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let kb = Int64(s.split(whereSeparator: \.isWhitespace).first.flatMap { Int64($0) } ?? 0)
    return kb * 1024
  }

  private static func formatMB(_ bytes: Int64) -> String {
    "\(bytes / (1024 * 1024))MB"
  }

  /// Parse active names from config file only (no refresh — avoids recursion).
  private static func parseAppSupportBlockFile() -> [String] {
    guard FileManager.default.fileExists(atPath: blockListFile),
          let text = try? String(contentsOfFile: blockListFile, encoding: .utf8) else {
      return []
    }
    var set = Set<String>()
    for line in text.split(separator: "\n") {
      var name = line.trimmingCharacters(in: .whitespaces)
      if name.isEmpty || name.hasPrefix("#") { continue }
      if let hash = name.firstIndex(of: "#") {
        name = String(name[..<hash]).trimmingCharacters(in: .whitespaces)
      }
      if name.isEmpty || name.contains("/") || name.contains("..") || name.hasPrefix(".") { continue }
      if isProtectedAppSupport(name) { continue }
      set.insert(name)
    }
    return set.sorted()
  }

  /// Scan App Support ≥200MB; rewrite config; return active (pinnable) names.
  @discardableResult
  static func refreshAppSupportBlockConfig() -> (active: [String], detail: String) {
    let fm = FileManager.default
    let root = p("Library", "Application Support")
    let dir = (blockListFile as NSString).deletingLastPathComponent
    try? fm.createDirectory(atPath: dir, withIntermediateDirectories: true)

    let previous = Set(parseAppSupportBlockFile())
    var scanned: [(name: String, bytes: Int64, protected: Bool)] = []
    if let names = try? fm.contentsOfDirectory(atPath: root) {
      for name in names where !name.hasPrefix(".") {
        let path = (root as NSString).appendingPathComponent(name)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
        let bytes = folderBytesApprox(path)
        if bytes < appSupportSizeThreshold { continue }
        scanned.append((name, bytes, isProtectedAppSupport(name)))
      }
    }
    scanned.sort { $0.bytes > $1.bytes }

    var active = Set(scanned.filter { !$0.protected }.map(\.name))
    for name in previous {
      if isProtectedAppSupport(name) { continue }
      let path = (root as NSString).appendingPathComponent(name)
      if fm.fileExists(atPath: path) { active.insert(name) }
    }
    let activeSorted = active.sorted()
    let protectedRows = scanned.filter(\.protected)
    let sizeByName = Dictionary(uniqueKeysWithValues: scanned.map { ($0.name, $0.bytes) })

    var lines: [String] = [
      "# macctl App Support pin list — auto-refreshed from oversized folders (≥200MB).",
      "# Updated: \(ISO8601DateFormatter().string(from: Date()))",
      "# Active lines (no #) are emptied + uchg-locked on pin.",
      "# Protected oversized folders are listed below as comments and are never pinned.",
      "",
    ]
    if activeSorted.isEmpty {
      lines.append("# (no eligible heavy folders to pin)")
    } else {
      lines.append("# --- pin targets ---")
      for name in activeSorted {
        if let b = sizeByName[name] {
          lines.append("\(name)  # \(formatMB(b))")
        } else {
          lines.append(name)
        }
      }
    }
    lines.append("")
    if !protectedRows.isEmpty {
      lines.append("# --- skip (protected) ---")
      for row in protectedRows {
        lines.append("# skip (protected): \(row.name) · \(formatMB(row.bytes))")
      }
    }
    lines.append("")
    try? lines.joined(separator: "\n").write(toFile: blockListFile, atomically: true, encoding: .utf8)
    let detail = "active \(activeSorted.count) · protected \(protectedRows.count) → \(blockListFile)"
    return (activeSorted, detail)
  }

  static func loadAppSupportBlockList(refresh: Bool = false) -> [String] {
    if refresh {
      return refreshAppSupportBlockConfig().active
    }
    if !FileManager.default.fileExists(atPath: blockListFile) {
      return refreshAppSupportBlockConfig().active
    }
    return parseAppSupportBlockFile()
  }

  /// Empty + uchg each active name. Menu "Refresh list & pin" uses refresh=true.
  static func pinAppSupportBlocks(refresh: Bool = true) -> (ok: Bool, detail: String) {
    let fm = FileManager.default
    let root = p("Library", "Application Support")
    let names: [String]
    var lines: [String] = []
    if refresh {
      let refreshed = refreshAppSupportBlockConfig()
      names = refreshed.active
      lines.append(refreshed.detail)
      if names.isEmpty {
        return (false, "no eligible heavy folders (≥200MB outside protected list)\n\(refreshed.detail)")
      }
    } else {
      names = parseAppSupportBlockFile()
      if names.isEmpty {
        return (true, "no pin targets in config")
      }
    }
    var allOk = true
    for name in names {
      if name.contains("/") || name.contains("..") || name.hasPrefix(".") {
        lines.append("✗ \(name): invalid")
        allOk = false
        continue
      }
      let path = (root as NSString).appendingPathComponent(name)
      _ = runChflags("nouchg", path)
      if !fm.fileExists(atPath: path) {
        do {
          try fm.createDirectory(atPath: path, withIntermediateDirectories: true)
        } catch {
          lines.append("✗ \(name): \(error.localizedDescription)")
          allOk = false
          continue
        }
      }
      let cleared = clearDirectoryContents(path, seconds: 12)
      let lock = runChflags("uchg", path)
      if lock.ok {
        lines.append("✓ \(name): pinned + uchg (\(cleared))")
      } else {
        lines.append("✗ \(name): uchg failed — \(lock.detail)")
        allOk = false
      }
    }
    return (allOk, lines.joined(separator: "\n"))
  }

  /// Delete children with a hard timebox — never hang the menu on multi‑GB App Support trees.
  @discardableResult
  private static func clearDirectoryContents(_ dir: String, seconds: TimeInterval) -> String {
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: dir) else { return "empty/unreadable" }
    let deadline = Date().addingTimeInterval(seconds)
    var removed = 0
    var skipped = 0
    for name in names {
      if Date() >= deadline {
        skipped += names.count - removed - skipped
        break
      }
      let child = (dir as NSString).appendingPathComponent(name)
      do {
        try fm.removeItem(atPath: child)
        removed += 1
      } catch {
        skipped += 1
      }
    }
    if skipped > 0 {
      return "cleared \(removed), left \(skipped) (timebox)"
    }
    return "cleared \(removed)"
  }

  /// After apps quit: wipe safe disk caches for every known app that is not running,
  /// plus `~/Library/Caches/<bundleId>` for the app that just quit. Keeps logins/cookies.
  @discardableResult
  static func reclaimBrowserDiskCaches(
    seconds: TimeInterval = 25,
    focusBundleId: String? = nil,
    focusBundleIds: [String] = []
  ) -> (freedHint: Int64, detail: String) {
    let before = volumeFreeBytes()
    let deadline = Date().addingTimeInterval(seconds)
    var cleared = 0
    var bytesHint: Int64 = 0
    var targets: [String] = []

    // 1) Apps that just quit → Library/Caches/<bundleId> (+ Containers caches)
    var focus = focusBundleIds
    if let id = focusBundleId { focus.append(id) }
    for id in Set(focus) where !id.isEmpty && !bundleStillRunning(id) {
      targets.append(p("Library", "Caches", id))
      targets.append(p("Library", "Containers", id, "Data", "Library", "Caches"))
      // Don't wipe Logs by default — can be useful for debugging; caches only
    }

    // 2) All known heavy apps that are currently quit
    for group in knownQuitCacheGroups where !group.processNames.contains(where: isProcessRunning) {
      targets.append(contentsOf: group.paths())
    }

    // Dedupe while preserving order
    var seen = Set<String>()
    targets = targets.filter { seen.insert($0).inserted }

    for path in targets {
      if Date() >= deadline { break }
      guard FileManager.default.fileExists(atPath: path) else { continue }
      let sizeBefore = quickSize(path)
      guard sizeBefore > 64 * 1024 else { continue } // skip tiny/empty
      let note = clearDirectoryContents(path, seconds: max(2, deadline.timeIntervalSinceNow))
      if note.contains("cleared"), !note.hasPrefix("empty") {
        cleared += 1
        bytesHint += sizeBefore
      }
    }
    let after = volumeFreeBytes()
    let gained = after > before ? Int64(after - before) : max(0, bytesHint)
    if cleared == 0 {
      return (0, L("appCacheNone"))
    }
    return (
      gained,
      String(format: L("appCacheDone"), cleared, AppDelegate.formatBytes(gained))
    )
  }

  private struct QuitCacheGroup {
    let processNames: [String]
    let paths: () -> [String]
  }

  /// Browsers + common multi‑GB cache apps. Only cleared when process is not running.
  private static var knownQuitCacheGroups: [QuitCacheGroup] {
    [
      QuitCacheGroup(processNames: ["Google Chrome"], paths: chromeDiskCachePaths),
      QuitCacheGroup(processNames: ["Microsoft Edge"], paths: {
        [p("Library", "Caches", "com.microsoft.edgemac"),
         p("Library", "Caches", "Microsoft Edge")]
          + chromiumProfileCachePaths(
            supportRoot: p("Library", "Application Support", "Microsoft Edge")
          )
      }),
      QuitCacheGroup(processNames: ["Brave Browser"], paths: {
        [p("Library", "Caches", "BraveSoftware", "Brave-Browser")]
          + chromiumProfileCachePaths(
            supportRoot: p("Library", "Application Support", "BraveSoftware", "Brave-Browser")
          )
      }),
      QuitCacheGroup(processNames: ["Arc"], paths: {
        [p("Library", "Caches", "company.thebrowser.Browser")]
      }),
      QuitCacheGroup(processNames: ["Firefox"], paths: {
        [p("Library", "Caches", "Firefox", "Profiles")]
          + firefoxDiskCachePaths()
      }),
      QuitCacheGroup(processNames: ["Safari"], paths: {
        [
          p("Library", "Caches", "com.apple.Safari"),
          p("Library", "Caches", "com.apple.WebKit.WebContent"),
          p("Library", "Containers", "com.apple.Safari", "Data", "Library", "Caches"),
        ]
      }),
      QuitCacheGroup(processNames: ["Slack"], paths: {
        [p("Library", "Caches", "com.tinyspeck.slackmacgap"),
         p("Library", "Application Support", "Slack", "Cache"),
         p("Library", "Application Support", "Slack", "Code Cache"),
         p("Library", "Application Support", "Slack", "GPUCache")]
      }),
      QuitCacheGroup(processNames: ["Discord"], paths: {
        [p("Library", "Caches", "com.hnc.Discord"),
         p("Library", "Application Support", "discord", "Cache"),
         p("Library", "Application Support", "discord", "Code Cache"),
         p("Library", "Application Support", "discord", "GPUCache")]
      }),
      QuitCacheGroup(processNames: ["Lark", "Feishu", "LarkShell"], paths: {
        [p("Library", "Caches", "com.electron.lark"),
         p("Library", "Caches", "com.larksuite.lark"),
         p("Library", "Application Support", "LarkShell", "Cache"),
         p("Library", "Application Support", "LarkShell", "Code Cache"),
         p("Library", "Application Support", "LarkShell", "GPUCache")]
      }),
      QuitCacheGroup(processNames: ["WeChat", "微信"], paths: {
        [p("Library", "Containers", "com.tencent.xinWeChat", "Data", "Library", "Caches")]
      }),
      QuitCacheGroup(processNames: ["steam_osx", "Steam"], paths: {
        [p("Library", "Caches", "com.valvesoftware.steam"),
         p("Library", "Application Support", "Steam", "appcache")]
      }),
    ]
  }

  private static func isProcessRunning(_ name: String) -> Bool {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
    p.arguments = ["-x", name]
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    do { try p.run() } catch { return false }
    let g = DispatchGroup()
    g.enter()
    DispatchQueue.global(qos: .utility).async {
      p.waitUntilExit()
      g.leave()
    }
    if g.wait(timeout: .now() + 1) == .timedOut {
      p.terminate()
      return false
    }
    return p.terminationStatus == 0
  }

  private static func bundleStillRunning(_ bundleId: String) -> Bool {
    !NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).isEmpty
  }

  /// Safe-to-wipe Chrome cache dirs (not Cookies / Login Data / Local Storage).
  private static func chromeDiskCachePaths() -> [String] {
    var paths = [
      p("Library", "Caches", "Google", "Chrome"),
      p("Library", "Application Support", "Google", "Chrome", "GrShaderCache"),
      p("Library", "Application Support", "Google", "Chrome", "GraphiteDawnCache"),
      p("Library", "Application Support", "Google", "Chrome", "ShaderCache"),
      p("Library", "Application Support", "Google", "Chrome", "Component Crx Cache"),
      p("Library", "Application Support", "Google", "Chrome", "Crashpad", "completed"),
    ]
    paths += chromiumProfileCachePaths(
      supportRoot: p("Library", "Application Support", "Google", "Chrome")
    )
    return paths
  }

  private static func chromiumProfileCachePaths(supportRoot: String) -> [String] {
    let leaves = [
      "Cache", "Code Cache", "GPUCache", "DawnCache",
      "Service Worker/CacheStorage", "Service Worker/ScriptCache",
    ]
    var paths: [String] = []
    for leaf in ["GrShaderCache", "GraphiteDawnCache", "ShaderCache", "Component Crx Cache"] {
      paths.append((supportRoot as NSString).appendingPathComponent(leaf))
    }
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: supportRoot) else {
      return paths
    }
    for name in names {
      let looks = name == "Default" || name.hasPrefix("Profile") || name.contains("Profile")
      guard looks else { continue }
      let profile = (supportRoot as NSString).appendingPathComponent(name)
      for leaf in leaves {
        paths.append((profile as NSString).appendingPathComponent(leaf))
      }
    }
    return paths
  }

  private static func firefoxDiskCachePaths() -> [String] {
    let root = p("Library", "Application Support", "Firefox", "Profiles")
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: root) else { return [] }
    var paths: [String] = []
    for name in names {
      let profile = (root as NSString).appendingPathComponent(name)
      for leaf in ["cache2", "startupCache", "OfflineCache"] {
        paths.append((profile as NSString).appendingPathComponent(leaf))
      }
    }
    return paths
  }

  static func unpinAppSupportBlocks() -> (ok: Bool, detail: String) {
    let root = p("Library", "Application Support")
    var names = parseAppSupportBlockFile()
    if names.isEmpty {
      names = refreshAppSupportBlockConfig().active
    }
    if names.isEmpty {
      return (false, "no active pin targets — see \(blockListFile)")
    }
    var lines: [String] = []
    var allOk = true
    for name in names {
      let path = (root as NSString).appendingPathComponent(name)
      if !FileManager.default.fileExists(atPath: path) {
        lines.append("✓ \(name): absent")
        continue
      }
      let r = runChflags("nouchg", path)
      if r.ok {
        lines.append("✓ \(name): uchg cleared")
      } else {
        lines.append("✗ \(name): \(r.detail)")
        allOk = false
      }
    }
    return (allOk, lines.joined(separator: "\n"))
  }

  private static func runChflags(_ flag: String, _ path: String) -> (ok: Bool, detail: String) {
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/chflags")
    proc.arguments = [flag, path]
    let err = Pipe()
    proc.standardOutput = FileHandle.nullDevice
    proc.standardError = err
    do {
      try proc.run()
    } catch {
      return (false, error.localizedDescription)
    }
    let group = DispatchGroup()
    group.enter()
    DispatchQueue.global(qos: .utility).async {
      proc.waitUntilExit()
      group.leave()
    }
    if group.wait(timeout: .now() + 3) == .timedOut {
      proc.terminate()
      return (false, "chflags timeout")
    }
    let msg = String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return (proc.terminationStatus == 0, msg)
  }

  /// Former menu action: local Time Machine snapshots + quit-app disk caches + light memory reclaim.
  static func reclaimDiskAndMemory() -> String {
    let disk = freePurgeableSpace()
    let chrome = reclaimBrowserDiskCaches(seconds: 25)
    let ramBefore = MetricsSampler.sample(force: true, heavy: false)
    _ = MetricsSampler.softReclaimCache(seconds: 2)
    Thread.sleep(forTimeInterval: 0.3)
    let ramAfter = MetricsSampler.sample(force: true, heavy: false)
    let ramGained = ramAfter.ramAvailable > ramBefore.ramAvailable
      ? ramAfter.ramAvailable - ramBefore.ramAvailable
      : 0
    let ramLine = String(
      format: L("reclaimMemoryDone"),
      MetricsSampler.formatBytes(ramGained),
      MetricsSampler.formatBytes(ramAfter.ramAvailable)
    )
    return [disk.detail, chrome.detail, ramLine].filter { !$0.isEmpty }.joined(separator: "\n")
  }

  /// Free APFS purgeable / local TM snapshots (same idea as CLI `system --purgeable`).
  static func freePurgeableSpace() -> (ok: Bool, detail: String) {
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/tmutil")
    proc.arguments = ["thinlocalsnapshots", "/", "10000000000", "4"]
    let out = Pipe()
    let err = Pipe()
    proc.standardOutput = out
    proc.standardError = err
    do {
      try proc.run()
      proc.waitUntilExit()
    } catch {
      return (false, error.localizedDescription)
    }
    let stdout = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let stderr = String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let combined = [stdout, stderr].filter { !$0.isEmpty }.joined(separator: "\n")
    if proc.terminationStatus == 0 {
      return (true, combined.isEmpty ? L("purgeableOk") : combined)
    }
    return (false, combined.isEmpty ? L("purgeableFail") : combined)
  }

  private static func formatDay(_ date: Date) -> String {
    let df = DateFormatter()
    df.dateStyle = .medium
    df.timeStyle = .none
    df.locale = Locale.current
    return df.string(from: date)
  }

  private static func folderLabel(_ path: String) -> String {
    (path as NSString).lastPathComponent
  }

  /// Fingerprint of user roots (mtime + entry count) — same → skip re-walk.
  private static func rootsFingerprint(_ roots: [String]) -> String {
    let fm = FileManager.default
    var parts: [String] = []
    for root in roots {
      let mtime = (try? fm.attributesOfItem(atPath: root)[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
      let count = (try? fm.contentsOfDirectory(atPath: root))?.count ?? -1
      parts.append("\(root)|\(Int(mtime))|\(count)")
    }
    return parts.joined(separator: ";")
  }

  private static func cacheFresh(for fingerprint: String) -> Bool {
    guard scanFingerprint == fingerprint,
          let at = scanCachedAt,
          Date().timeIntervalSince(at) < scanTTL,
          cachedUserFiles != nil else { return false }
    return true
  }

  /// Drop scan cache after deletes or forced refresh.
  static func invalidateScanCache(reason: String) {
    cachedUserFiles = nil
    scanFingerprint = nil
    scanCachedAt = nil
    scanRowsByKeep.removeAll()
    ScanLog.write("cache invalidate — \(reason)")
  }

  /// Clean… = safe + risky. Always rewalk user folders so new files are matched
  /// against fingerprints already stored from earlier scans.
  static func scanForCleanPanel(keepDuplicates: DuplicateKeepPolicy = .older) -> [CatRow] {
    let roots = userFolderRoots()
    ScanLog.write("scan walk roots=\(roots.count)")
    let t0 = Date()
    // Recurse user folders including Movies — shallow Movies hid nested libraries from duplicate scan.
    let files = enumerateUserFiles(in: roots, maxDepth: 6)
    cachedUserFiles = files
    scanFingerprint = rootsFingerprint(roots)
    scanCachedAt = Date()
    let rows = buildPanelRows(from: files, keepDuplicates: keepDuplicates)
    ScanLog.write(
      String(format: "scan DONE files=%d rows=%d in %.2fs", files.count, rows.count, Date().timeIntervalSince(t0))
    )
    return rows
  }

  /// Separate Duplicates… scan. Clean itself no longer waits on similar/duplicate matching.
  static func scanDuplicatePanel(keepDuplicates: DuplicateKeepPolicy = .older) -> [CatRow] {
    let files = enumerateUserFiles(in: userFolderRoots(), maxDepth: 6)
    cachedUserFiles = files
    let rows = scanDuplicateRows(from: files, keep: keepDuplicates, limit: 120)
    scanRowsByKeep[keepDuplicates.rawValue] = rows
    return rows
  }

  /// Rebuild from last scan cache when user toggles delete-newer / delete-older.
  static func rebuildPanelRows(keepDuplicates: DuplicateKeepPolicy) -> [CatRow] {
    if scanRowsByKeep[keepDuplicates.rawValue] == nil, let files = cachedUserFiles {
      let rows = scanDuplicateRows(from: files, keep: keepDuplicates, limit: 120)
      scanRowsByKeep[keepDuplicates.rawValue] = rows
      return rows
    }
    if let cached = scanRowsByKeep[keepDuplicates.rawValue], cachedUserFiles != nil {
      ScanLog.write("rebuild HIT keep=\(keepDuplicates.rawValue)")
      return cached
    }
    let files = cachedUserFiles ?? enumerateUserFiles(
      in: userFolderRoots(), maxDepth: 6
    )
    cachedUserFiles = files
    ScanLog.write("rebuild from files keep=\(keepDuplicates.rawValue) n=\(files.count)")
    let rows = buildPanelRows(from: files, keepDuplicates: keepDuplicates)
    scanRowsByKeep[keepDuplicates.rawValue] = rows
    return rows
  }

  private static func buildPanelRows(
    from files: [(path: String, name: String, size: Int64, modified: Date, folder: String)],
    keepDuplicates: DuplicateKeepPolicy
  ) -> [CatRow] {
    var rows: [CatRow] = []
    rows += scanCategories(quickCategories.filter { $0 != "purgeable" })
    if quickCategories.contains("purgeable") || cleanModerateCategories.contains("purgeable") {
      rows.append(CatRow(
        id: "purgeable",
        name: categoryTitle("purgeable"),
        group: "purgeable",
        risk: "safe",
        count: 1,
        size: 0,
        selected: isDefaultSelected(id: "purgeable", risk: "safe"),
        subtitle: L("purgeableHint")
      ))
    }
    rows += scanCategories(cleanModerateCategories)
    rows += scanCategories(riskyCollectCategories)
    rows += mlModelRows() // Ollama/HF/LM Studio/… per-target, default unchecked
    // Duplicate/similar matching stays out of Clean: even a fingerprint reuse still spent minutes comparing images.
    rows += scanLargeFileRows(from: files, minBytes: 500 * 1024 * 1024, limit: 50, excluding: [])
    rows += scanLargeAppSupportFolders(minBytes: 500 * 1024 * 1024, limit: 25)
    rows += scanInstallerRows(from: files, olderThanDays: 30, limit: 40)
    rows += scanIosBackupRows()
    var seen = Set<String>()
    return rows.filter { seen.insert($0.id).inserted }
  }

  /// Top-level Application Support ≥ minBytes for **still-installed** apps only (orphans go elsewhere).
  private static func scanLargeAppSupportFolders(minBytes: Int64, limit: Int) -> [CatRow] {
    let root = p("Library", "Application Support")
    let blocked = Set(loadAppSupportBlockList())
    let installed = installedAppNames()
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root) else { return [] }
    var rows: [CatRow] = []
    for name in names {
      if name.hasPrefix(".") || name == "MobileSync" { continue }
      if blocked.contains(name) { continue }
      // Uninstalled → app-support-orphans (moderate), not risky large-files
      if !appSupportFolderHasApp(name, installed: installed) { continue }
      let path = (root as NSString).appendingPathComponent(name)
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
      let size = directorySize(path, timeoutSeconds: 2)
      guard size >= minBytes else { continue }
      let mtime = (try? fm.attributesOfItem(atPath: path)[.modificationDate] as? Date)
      rows.append(CatRow(
        id: "path:\(path)",
        name: name,
        group: "large-files",
        risk: "risky",
        count: 1,
        size: size,
        selected: false,
        subtitle: mtime.map { "Application Support · \(formatDay($0))" } ?? "Application Support",
        modified: mtime
      ))
    }
    return Array(rows.sorted { $0.size > $1.size }.prefix(limit))
  }

  /// Shallow walk of user folders (depth 0 = root files, 1 = one subfolder, …).
  /// `shallowFolders` (by last path component) stay at depth 0 so huge trees like Movies don't hang Clean.
  private static func enumerateUserFiles(
    in roots: [String],
    maxDepth: Int,
    shallowFolders: Set<String> = []
  ) -> [(path: String, name: String, size: Int64, modified: Date, folder: String)] {
    var out: [(path: String, name: String, size: Int64, modified: Date, folder: String)] = []
    let fm = FileManager.default
    let deadline = Date().addingTimeInterval(60) // hard cap so Clean never spins forever
    func walk(_ dir: String, folder: String, depth: Int, cap: Int) {
      guard Date() < deadline else { return }
      guard let names = try? fm.contentsOfDirectory(atPath: dir) else { return }
      for name in names {
        if Date() >= deadline { return }
        if name.hasPrefix(".") { continue }
        let path = (dir as NSString).appendingPathComponent(name)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: path, isDirectory: &isDir) else { continue }
        if isDir.boolValue {
          if isProjectPath(path) { continue }
          // Photos libraries and MediaAnalysis stores are databases, not user media copies.
          if name.hasSuffix(".photoslibrary") || name == "MediaAnalysis" { continue }
          if depth < cap { walk(path, folder: folder, depth: depth + 1, cap: cap) }
          continue
        }
        if isProjectPath(path) { continue }
        guard let attrs = try? fm.attributesOfItem(atPath: path),
              let size = (attrs[.size] as? NSNumber)?.int64Value else { continue }
        let mtime = (attrs[.modificationDate] as? Date) ?? Date.distantPast
        out.append((path, name, size, mtime, folder))
      }
    }
    for root in roots {
      let base = (root as NSString).lastPathComponent
      let cap = shallowFolders.contains(base) ? 0 : maxDepth
      walk(root, folder: folderLabel(root), depth: 0, cap: cap)
    }
    if Date() >= deadline {
      ScanLog.write("scan walk TIMEBOX hit files=\(out.count)")
    }
    return out
  }

  private static func volumeFreeBytes() -> UInt64 {
    var s = statfs()
    guard statfs(NSHomeDirectory(), &s) == 0 else { return 0 }
    return UInt64(s.f_bavail) * UInt64(s.f_bsize)
  }

  private static func estimateFreedFallback(_ items: [Item]) -> Int64 {
    // Best-effort: leftover size metadata only (usually 0 when measure skipped)
    items.reduce(Int64(0)) { $0 + max($1.size, 0) }
  }

  /// Picker scan — measure sizes in parallel with a short `du` timeout.
  static func scanCategories(_ ids: [String]) -> [CatRow] {
    let items = collect(ids: ids, measure: true)
    var byCat: [String: (size: Int64, count: Int, risk: String)] = [:]
    for i in items {
      var row = byCat[i.category] ?? (0, 0, i.risk)
      row.size += i.size
      row.count += 1
      byCat[i.category] = row
    }
    return ids.compactMap { id in
      guard let row = byCat[id], row.count > 0 else { return nil }
      return CatRow(
        id: id,
        name: categoryTitle(id),
        group: id,
        risk: row.risk,
        count: row.count,
        size: row.size,
        selected: isDefaultSelected(id: id, risk: row.risk),
        subtitle: id == "root-orphans" ? L("root.adminHint") : ""
      )
    }
  }

  static func items(forCategoryIds ids: [String], measure: Bool = true) -> [Item] {
    collect(ids: ids, measure: measure)
  }

  /// Resolve Clean panel selection → delete targets (categories + files + ollama models).
  static func items(forSelection ids: [String], rows: [CatRow]) -> [Item] {
    let catIds = ids.filter { !$0.hasPrefix("path:") && !$0.hasPrefix("ollama:") }
    var out = collect(ids: catIds, measure: false)
    let rowById = Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0) })
    for id in ids where id.hasPrefix("path:") {
      let path = String(id.dropFirst(5))
      let meta = rowById[id]
      out.append(Item(
        path: path,
        size: meta?.size ?? 0,
        category: meta?.group ?? "large-files",
        name: meta?.name ?? (path as NSString).lastPathComponent,
        emptyOnly: false,
        risk: meta?.risk ?? "risky"
      ))
    }
    for id in ids where id.hasPrefix("ollama:") {
      let meta = rowById[id]
      out.append(Item(
        path: id,
        size: meta?.size ?? 0,
        category: "ml-models",
        name: meta?.name ?? id,
        emptyOnly: false,
        risk: "risky"
      ))
    }
    return out
  }

  static func delete(_ items: [Item], parallel: Bool = true) -> Result {
    guard !items.isEmpty else {
      return Result(ok: 0, failed: 0, freed: 0, errors: [])
    }
    // Admin password prompts must stay serial (never concurrent).
    let adminItems = items.filter { $0.category == "root-orphans" }
    let normalItems = items.filter { $0.category != "root-orphans" }
    let normal: Result
    if normalItems.isEmpty {
      normal = Result(ok: 0, failed: 0, freed: 0, errors: [])
    } else if !parallel || normalItems.count == 1 {
      normal = deleteSerial(normalItems)
    } else {
      normal = deleteParallel(normalItems)
    }
    let admin = deleteAdminSerial(adminItems)
    return Result(
      ok: normal.ok + admin.ok,
      failed: normal.failed + admin.failed,
      freed: normal.freed + admin.freed,
      errors: Array((normal.errors + admin.errors).prefix(8))
    )
  }

  private static func deleteParallel(_ items: [Item]) -> Result {
    var oks = [Int](repeating: 0, count: items.count)
    var fails = [Int](repeating: 0, count: items.count)
    var freeds = [Int64](repeating: 0, count: items.count)
    var errs = [String?](repeating: nil, count: items.count)

    DispatchQueue.concurrentPerform(iterations: items.count) { i in
      let item = items[i]
      if item.path.hasPrefix("ollama:") {
        let name = String(item.path.dropFirst("ollama:".count))
        let bytes = item.size
        if let err = removeOllamaModel(name) {
          fails[i] = 1
          errs[i] = "ollama \(name): \(err)"
        } else {
          oks[i] = 1
          freeds[i] = max(bytes, 0)
        }
        return
      }
      let path = (item.path as NSString).expandingTildeInPath
      if isProtected(path) {
        fails[i] = 1
        errs[i] = "protected: \(path)"
        return
      }
      let bytes = item.size > 0 ? item.size : quickSize(path)
      let err: String?
      if item.emptyOnly || shouldEmptyOnly(path) {
        err = emptyDirectory(path)
      } else {
        do {
          try FileManager.default.removeItem(atPath: path)
          err = nil
        } catch {
          var isDir: ObjCBool = false
          if FileManager.default.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue {
            err = emptyDirectory(path)
          } else {
            err = error.localizedDescription
          }
        }
      }
      if let err {
        fails[i] = 1
        errs[i] = "\(path): \(err)"
      } else {
        oks[i] = 1
        freeds[i] = max(bytes, 0)
      }
    }

    var errors: [String] = []
    for e in errs {
      guard let e else { continue }
      if errors.count < 8 { errors.append(e) }
    }
    return Result(
      ok: oks.reduce(0, +),
      failed: fails.reduce(0, +),
      freed: freeds.reduce(0, +),
      errors: errors
    )
  }

  private static func deleteSerial(_ items: [Item]) -> Result {
    var ok = 0
    var failed = 0
    var freed: Int64 = 0
    var errors: [String] = []
    for item in items {
      if item.path.hasPrefix("ollama:") {
        let name = String(item.path.dropFirst("ollama:".count))
        if let err = removeOllamaModel(name) {
          failed += 1
          if errors.count < 8 { errors.append("ollama \(name): \(err)") }
        } else {
          ok += 1
          freed += max(item.size, 0)
        }
        continue
      }
      let path = (item.path as NSString).expandingTildeInPath
      if isProtected(path) {
        failed += 1
        errors.append("protected: \(path)")
        continue
      }
      let bytes = item.size > 0 ? item.size : quickSize(path)
      let err: String?
      if item.emptyOnly || shouldEmptyOnly(path) {
        err = emptyDirectory(path)
      } else {
        do {
          try FileManager.default.removeItem(atPath: path)
          err = nil
        } catch {
          var isDir: ObjCBool = false
          if FileManager.default.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue {
            err = emptyDirectory(path)
          } else {
            err = error.localizedDescription
          }
        }
      }
      if let err {
        failed += 1
        if errors.count < 8 { errors.append("\(path): \(err)") }
      } else {
        ok += 1
        freed += max(bytes, 0)
      }
    }
    return Result(ok: ok, failed: failed, freed: freed, errors: errors)
  }

  /// Root-owned leftovers — **one** admin password for the whole batch (not per path).
  private static func deleteAdminSerial(_ items: [Item]) -> Result {
    var planned: [(path: String, bytes: Int64)] = []
    var failed = 0
    var errors: [String] = []
    for item in items {
      let path = (item.path as NSString).expandingTildeInPath
      if isProtected(path) {
        failed += 1
        if errors.count < 8 { errors.append("protected: \(path)") }
        ScanLog.write("admin-rm protected: \(path)")
        continue
      }
      if path.isEmpty || path == "/" || path == "/Users" || path == "/Library" {
        failed += 1
        if errors.count < 8 { errors.append("invalid: \(path)") }
        continue
      }
      guard FileManager.default.fileExists(atPath: path) else { continue }
      let bytes = item.size > 0 ? item.size : quickSize(path)
      planned.append((path, bytes))
    }
    if planned.isEmpty {
      return Result(ok: 0, failed: failed, freed: 0, errors: errors)
    }

    if let err = adminRemovePaths(planned.map(\.path)) {
      ScanLog.write("admin-rm BATCH FAIL: \(err)")
      return Result(
        ok: 0,
        failed: failed + planned.count,
        freed: 0,
        errors: Array((errors + [err]).prefix(8))
      )
    }

    var ok = 0
    var freed: Int64 = 0
    var stillThere = 0
    for row in planned {
      if FileManager.default.fileExists(atPath: row.path) {
        stillThere += 1
        if errors.count < 8 { errors.append("still exists: \(row.path)") }
        ScanLog.write("admin-rm residual \(row.path)")
      } else {
        ok += 1
        freed += max(row.bytes, 0)
        ScanLog.write("admin-rm OK \(row.path)")
      }
    }
    return Result(ok: ok, failed: failed + stillThere, freed: freed, errors: errors)
  }

  /// Single `osascript` + administrator privileges for the whole list.
  private static func adminRemovePaths(_ paths: [String]) -> String? {
    guard !paths.isEmpty else { return nil }
    let support = p("Library", "Application Support", "com.shellingfordh.macctl.menubar")
    try? FileManager.default.createDirectory(atPath: support, withIntermediateDirectories: true)
    let scriptPath = (support as NSString).appendingPathComponent("admin-rm-batch.sh")
    var lines = ["#!/bin/bash", "set +e"]
    for path in paths {
      let q = path.replacingOccurrences(of: "'", with: "'\\''")
      lines.append("rm -rf -- '\(q)'")
    }
    lines.append("exit 0")
    let body = lines.joined(separator: "\n") + "\n"
    do {
      try body.write(toFile: scriptPath, atomically: true, encoding: .utf8)
      try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: scriptPath)
    } catch {
      return error.localizedDescription
    }

    let escaped = scriptPath
      .replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: "\"", with: "\\\"")
    let apple =
      "do shell script \"/bin/bash \" & quoted form of \"\(escaped)\" with administrator privileges"
    let task = Process()
    task.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
    task.arguments = ["-e", apple]
    let errPipe = Pipe()
    let outPipe = Pipe()
    task.standardError = errPipe
    task.standardOutput = outPipe
    do {
      try task.run()
    } catch {
      return error.localizedDescription
    }
    let group = DispatchGroup()
    group.enter()
    DispatchQueue.global(qos: .userInitiated).async {
      task.waitUntilExit()
      group.leave()
    }
    // Password UI can take a while — don't hang forever
    if group.wait(timeout: .now() + 180) == .timedOut {
      task.terminate()
      return "admin auth timeout"
    }
    if task.terminationStatus == 0 { return nil }
    let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
    let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
    let msg = String(data: errData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
      ?? String(data: outData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
    return (msg?.isEmpty == false ? msg : nil) ?? "admin remove failed"
  }

  /// Shallow / capped size — avoids multi-minute `du` on Intel caches.
  private static func quickSize(_ path: String) -> Int64 {
    var isDir: ObjCBool = false
    guard FileManager.default.fileExists(atPath: path, isDirectory: &isDir) else { return 0 }
    if !isDir.boolValue {
      return (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? NSNumber)?.int64Value ?? 0
    }
    return directorySize(path, timeoutSeconds: 2)
  }

  static func summaryText(_ r: Result) -> String {
    if r.ok == 0 && r.failed == 0 {
      return L("nothing")
    }
    var text: String
    // Quick clean often has size=0 (skipped du) — don't claim fake bytes
    if r.freed <= 0 {
      if r.failed == 0 {
        text = String(format: L("cleanSummaryOkNoSize"), r.ok)
      } else {
        text = String(format: L("cleanSummaryPartialNoSize"), r.ok, r.failed)
      }
    } else {
      let freed = AppDelegate.formatBytes(r.freed)
      if r.failed == 0 {
        text = String(format: L("cleanSummaryOk"), r.ok, freed)
      } else {
        text = String(format: L("cleanSummaryPartial"), r.ok, freed, r.failed)
      }
    }
    if !r.errors.isEmpty {
      text += "\n\n" + r.errors.prefix(6).joined(separator: "\n")
      ScanLog.write("clean errors: " + r.errors.joined(separator: " | "))
    }
    if !r.notes.isEmpty {
      text += "\n\n" + r.notes.joined(separator: "\n")
    }
    return text
  }

  // MARK: - Risky scans (Clean… — system TCC on first access)

  private static func scanLargeFileRows(
    from files: [(path: String, name: String, size: Int64, modified: Date, folder: String)],
    minBytes: Int64,
    limit: Int,
    excluding: Set<String>
  ) -> [CatRow] {
    files
      .filter { $0.size >= minBytes && !excluding.contains($0.path) }
      .sorted { $0.size > $1.size }
      .prefix(limit)
      .map { f in
        CatRow(
          id: "path:\(f.path)",
          name: f.name,
          group: "large-files",
          risk: "risky",
          count: 1,
          size: f.size,
          selected: false,
          subtitle: "\(L("cat.large-files")) · \(f.folder) · \(formatDay(f.modified))",
          modified: f.modified
        )
      }
  }

  private static let previewCache: NSCache<NSString, NSImage> = {
    let c = NSCache<NSString, NSImage>()
    c.countLimit = 400
    return c
  }()

  /// Cheap thumbnail for duplicate list rows. Video posters are decoded only in Compare.
  static func listPreview(path: String) -> NSImage? {
    let ext = (path as NSString).pathExtension.lowercased()
    if videoExts.contains(ext) {
      return NSWorkspace.shared.icon(forFile: path)
    }
    return previewImage(path: path)
  }

  static func previewImage(path: String) -> NSImage? {
    let key = path as NSString
    if let hit = previewCache.object(forKey: key) { return hit }
    let ext = (path as NSString).pathExtension.lowercased()
    var image: NSImage?
    if imageExts.contains(ext) {
      image = imagePreview(path: path, maxPixel: 320)
    } else if videoExts.contains(ext) {
      image = videoPoster(path: path)
    }
    if image == nil {
      image = NSWorkspace.shared.icon(forFile: path)
    }
    if let image {
      previewCache.setObject(image, forKey: key)
    }
    return image
  }

  /// Exact copies (same bytes, any name) and visually similar images / same-content videos.
  /// The on-disk index only skips re-fingerprinting unchanged files. Every scan still
  /// matches the current file list against those stored fingerprints, so a new file is
  /// compared with files that were scanned earlier.
  private static func scanDuplicateRows(
    from files: [(path: String, name: String, size: Int64, modified: Date, folder: String)],
    keep: DuplicateKeepPolicy,
    limit: Int
  ) -> [CatRow] {
    let candidates = files.filter { f in
      if isProjectPath(f.path) || isLibraryMediaStore(f.path) { return false }
      let ext = (f.name as NSString).pathExtension.lowercased()
      if imageExts.contains(ext) { return f.size >= 8 * 1024 }
      // Videos only. Large non-media files such as sqlite stores are not duplicates.
      if videoExts.contains(ext) { return f.size >= 512 * 1024 }
      return false
    }
    var index = loadDupIndex()
    let t0 = Date()
    let livePaths = Set(files.map(\.path))
    let fresh = fingerprintCandidates(candidates, index: &index, livePaths: livePaths)
    saveDupIndex(index, livePaths: livePaths)
    ScanLog.write(String(
      format: "dup fingerprint candidates=%d newOrChanged=%d reused=%d in %.2fs — matching all current files against stored fingerprints",
      candidates.count, fresh, candidates.count - fresh, Date().timeIntervalSince(t0)
    ))

    let byPath = Dictionary(uniqueKeysWithValues: candidates.map { ($0.path, $0) })
    let groupSignature = dupGroupSignature(candidates, index: index)
    let matchT0 = Date()
    var clusters: [[String]]
    if let cachedGroups = loadDupGroups(signature: groupSignature) {
      clusters = cachedGroups
      ScanLog.write("dup groups HIT clusters=\(clusters.count); unchanged fingerprint set")
    } else {
    var uf = DupUnion()
    for f in candidates { uf.add(f.path) }

    // Exact content: same size + head/mid/tail hash, even when the file was renamed.
    var byExact: [String: [String]] = [:]
    for f in candidates {
      guard let rec = index[f.path], !rec.hash.isEmpty, !rec.hash.hasPrefix("unreadable:") else { continue }
      byExact["\(f.size)|\(rec.hash)", default: []].append(f.path)
    }
    for paths in byExact.values where paths.count > 1 {
      for p in paths.dropFirst() { uf.union(paths[0], p) }
    }

    // Images: perceptual hash of every current image, including files fingerprinted on earlier scans.
    let images = candidates.filter { imageExts.contains(($0.name as NSString).pathExtension.lowercased()) }
    unionSimilarImages(images.map(\.path), index: index, uf: &uf)

    // Videos: duration + resolution bucket, then frame hash. Catches re-encodes and renamed copies.
    var videoBuckets: [String: [String]] = [:]
    for f in candidates where videoExts.contains((f.name as NSString).pathExtension.lowercased()) {
      guard let rec = index[f.path], let dur = rec.duration, dur > 0.4 else { continue }
      let bucket = "\(Int(dur.rounded()))|\(rec.width)x\(rec.height)"
      videoBuckets[bucket, default: []].append(f.path)
      // Duration can round across the boundary; also index the neighbor second.
      videoBuckets["\(Int(dur.rounded()) - 1)|\(rec.width)x\(rec.height)", default: []].append(f.path)
    }
    var seenPair = Set<String>()
    for paths in videoBuckets.values {
      let uniq = Array(Set(paths))
      guard uniq.count > 1 else { continue }
      for i in uniq.indices {
        for j in (i + 1)..<uniq.count {
          let a = uniq[i], b = uniq[j]
          let key = a < b ? "\(a)|\(b)" : "\(b)|\(a)"
          guard seenPair.insert(key).inserted else { continue }
          guard let ra = index[a], let rb = index[b],
                let da = ra.duration, let db = rb.duration else { continue }
          let slack = max(1.0, 0.02 * max(da, db))
          guard abs(da - db) <= slack else { continue }
          if ra.width > 0, rb.width > 0, ra.width != rb.width || ra.height != rb.height { continue }
          if let ha = ra.dhash, let hb = rb.dhash {
            if hamming(ha, hb) <= 10 { uf.union(a, b) }
          } else {
            let big = max(byPath[a]?.size ?? 0, byPath[b]?.size ?? 1)
            let small = min(byPath[a]?.size ?? 0, byPath[b]?.size ?? 0)
            if abs(da - db) <= 0.4, big > 0, Double(small) / Double(big) >= 0.92 {
              uf.union(a, b)
            }
          }
        }
      }
    }

    // Fallback for files with no visual fingerprint: catalog code / distinctive title.
    var bySimilar: [String: [String]] = [:]
    for f in candidates {
      let rec = index[f.path]
      let ext = (f.name as NSString).pathExtension.lowercased()
      let hasVisual = rec?.dhash != nil || (videoExts.contains(ext) && (rec?.duration ?? 0) > 0.4)
      if hasVisual { continue }
      for key in similarKeys(for: f.name) {
        bySimilar[key, default: []].append(f.path)
      }
    }
    for paths in bySimilar.values {
      let uniq = Array(Set(paths))
      guard uniq.count > 1 else { continue }
      for p in uniq.dropFirst() { uf.union(uniq[0], p) }
    }

    var groups: [String: [String]] = [:]
    for f in candidates {
      groups[uf.find(f.path), default: []].append(f.path)
    }
    clusters = groups.values
      .map { Array(Set($0)) }
      .flatMap { splitLooseSimilarCluster($0, index: index) }
      .filter { $0.count > 1 }
      .sorted { a, b in
        let sa = a.reduce(Int64(0)) { $0 + (byPath[$1]?.size ?? 0) }
        let sb = b.reduce(Int64(0)) { $0 + (byPath[$1]?.size ?? 0) }
        return sa > sb
      }
    saveDupGroups(clusters, signature: groupSignature)
    ScanLog.write(String(
      format: "dup groups MISS clusters=%d in %.2fs; matched current files against stored fingerprints",
      clusters.count, Date().timeIntervalSince(matchT0)
    ))
    }

    let deleteLabel = keep == .older ? L("dup.deleteNewer") : L("dup.deleteOlder")
    let keepWord = keep == .older ? L("dup.keepOlder") : L("dup.keepNewer")
    var rows: [CatRow] = []
    var clusterNo = 0
    for members in clusters {
      if clusterNo >= limit { break }
      let filesIn = members.compactMap { byPath[$0] }
      guard filesIn.count > 1 else { continue }
      let maxSize = filesIn.map(\.size).max() ?? 0
      // Tiny previews stay delete candidates; date policy only chooses among real copies.
      let substantial = filesIn.filter { maxSize == 0 || $0.size * 2 >= maxSize }
      let pool = substantial.isEmpty ? filesIn : substantial
      let ordered = pool.sorted { $0.modified < $1.modified }
      let keepFile = keep == .older ? ordered[0] : ordered[ordered.count - 1]
      clusterNo += 1
      let title = String(format: L("dup.cluster"), clusterNo) + " · " + keepFile.name
      let rest = filesIn.filter { $0.path != keepFile.path }.sorted { $0.size > $1.size }
      let orderedMembers = [keepFile] + rest
      let peerForKeep = rest.first?.path ?? keepFile.path
      for file in orderedMembers {
        let isKeep = file.path == keepFile.path
        let peer = isKeep ? peerForKeep : keepFile.path
        let prefix = isKeep ? L("dup.keep") : deleteLabel
        rows.append(CatRow(
          id: "path:\(file.path)",
          name: "\(prefix) · \(file.name)",
          group: "duplicates",
          risk: "risky",
          count: 1,
          size: file.size,
          selected: !isKeep,
          subtitle: String(
            format: L("dup.subtitle"),
            file.folder,
            formatDay(file.modified),
            keepWord,
            "\(keepFile.folder)/\(keepFile.name)",
            formatDay(keepFile.modified)
          ),
          modified: file.modified,
          clusterId: title,
          keepCopy: isKeep,
          peerPath: peer
        ))
      }
    }
    ScanLog.write("dup clusters=\(clusterNo) rows=\(rows.count) keep=\(keep.rawValue)")
    return rows
  }

  private static let imageExts: Set<String> = [
    "jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp",
  ]
  private static let videoExts: Set<String> = [
    "mp4", "mov", "m4v", "mkv", "avi", "webm", "wmv", "flv", "mpg", "mpeg", "3gp",
  ]

  private struct DupRec {
    var size: Int64
    var mtime: TimeInterval
    var hash: String
    var dhash: UInt64?
    /// 16×16 grayscale signature. dHash alone grouped unrelated pictures.
    var sig: [UInt8]?
    var duration: Double?
    var width: Int
    var height: Int
  }

  private static var dupIndexPath: String {
    p("Library", "Application Support", "com.shellingfordh.macctl.menubar", "dup-index.json")
  }

  private static func loadDupIndex() -> [String: DupRec] {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: dupIndexPath)),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let files = obj["files"] as? [String: Any] else { return [:] }
    var out: [String: DupRec] = [:]
    out.reserveCapacity(files.count)
    for (path, raw) in files {
      guard let d = raw as? [String: Any] else { continue }
      let size = (d["size"] as? NSNumber)?.int64Value ?? -1
      let mtime = (d["mtime"] as? NSNumber)?.doubleValue ?? 0
      let hash = d["hash"] as? String ?? ""
      var dhash: UInt64?
      if let hex = d["dhash"] as? String { dhash = UInt64(hex, radix: 16) }
      var sig: [UInt8]?
      if let hex = d["sig"] as? String, let bytes = hexBytes(hex), bytes.count == 256 { sig = bytes }
      let duration = (d["duration"] as? NSNumber)?.doubleValue
      let width = (d["width"] as? NSNumber)?.intValue ?? 0
      let height = (d["height"] as? NSNumber)?.intValue ?? 0
      out[path] = DupRec(size: size, mtime: mtime, hash: hash, dhash: dhash, sig: sig, duration: duration, width: width, height: height)
    }
    return out
  }

  private static var dupGroupsPath: String {
    p("Library", "Application Support", "com.shellingfordh.macctl.menubar", "dup-groups.json")
  }

  /// Changes when a file is added, removed, or its fingerprint changes.
  private static func dupGroupSignature(
    _ candidates: [(path: String, name: String, size: Int64, modified: Date, folder: String)],
    index: [String: DupRec]
  ) -> String {
    var hasher = SHA256()
    hasher.update(data: Data("groups-v3\n".utf8))
    for f in candidates.sorted(by: { $0.path < $1.path }) {
      let rec = index[f.path]
      let line = "\(f.path)|\(f.size)|\(Int(f.modified.timeIntervalSince1970))|\(rec?.hash ?? "")|\(rec?.dhash ?? 0)|\(rec?.duration ?? 0)|\(rec?.width ?? 0)x\(rec?.height ?? 0)\n"
      hasher.update(data: Data(line.utf8))
    }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }

  private static func loadDupGroups(signature: String) -> [[String]]? {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: dupGroupsPath)),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          obj["signature"] as? String == signature,
          let groups = obj["groups"] as? [[String]] else { return nil }
    return groups
  }

  private static func saveDupGroups(_ groups: [[String]], signature: String) {
    let obj: [String: Any] = ["signature": signature, "groups": groups]
    guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
    try? data.write(to: URL(fileURLWithPath: dupGroupsPath), options: .atomic)
  }

  private static func saveDupIndex(_ index: [String: DupRec], livePaths: Set<String>) {
    var files: [String: Any] = [:]
    files.reserveCapacity(index.count)
    for (path, rec) in index where livePaths.contains(path) {
      var d: [String: Any] = [
        "size": rec.size,
        "mtime": rec.mtime,
        "hash": rec.hash,
        "width": rec.width,
        "height": rec.height,
      ]
      if let dhash = rec.dhash { d["dhash"] = String(format: "%016llx", dhash) }
      if let sig = rec.sig, sig.count == 256 { d["sig"] = sig.map { String(format: "%02x", $0) }.joined() }
      if let duration = rec.duration { d["duration"] = duration }
      files[path] = d
    }
    let obj: [String: Any] = ["v": 1, "files": files]
    guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
    let dir = (dupIndexPath as NSString).deletingLastPathComponent
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    try? data.write(to: URL(fileURLWithPath: dupIndexPath), options: .atomic)
    ScanLog.write("dup index saved entries=\(files.count)")
  }

  /// Returns how many files were newly fingerprinted. Unchanged files keep their stored fingerprint
  /// and still take part in the later match against new files.
  @discardableResult
  private static func fingerprintCandidates(
    _ candidates: [(path: String, name: String, size: Int64, modified: Date, folder: String)],
    index: inout [String: DupRec],
    livePaths: Set<String>
  ) -> Int {
    var need: [(path: String, name: String, size: Int64, modified: Date, folder: String)] = []
    for f in candidates {
      let ext = (f.name as NSString).pathExtension.lowercased()
      let needsSig = imageExts.contains(ext) && (index[f.path]?.sig?.count != 256)
      if let rec = index[f.path], rec.size == f.size, abs(rec.mtime - f.modified.timeIntervalSince1970) < 1.0, !rec.hash.isEmpty, !needsSig {
        continue
      }
      need.append(f)
    }
    guard !need.isEmpty else {
      ScanLog.write("dup index reuse unchanged=\(candidates.count); still matching current files")
      return 0
    }
    ScanLog.write("dup index recompute=\(need.count) reused=\(candidates.count - need.count)")
    // One file at a time. Parallel video/image decode previously drove memory into a watchdog panic.
    var done = 0
    for f in need {
      autoreleasepool {
        index[f.path] = computeDupRec(f)
      }
      done += 1
      if done % 80 == 0 {
        saveDupIndex(index, livePaths: livePaths)
      }
    }
    return need.count
  }

  /// Band buckets: hashes within Hamming distance 8 share at least one band, so a new image
  /// is compared with previously fingerprinted images without an all-pairs decode.
  /// Pair checks use stored hashes and signatures. Looking the path up in the index on
  /// every pair made a 20k-image library spend minutes in Unicode path comparison.
  private static func unionSimilarImages(_ paths: [String], index: [String: DupRec], uf: inout DupUnion) {
    var hashes = [UInt64](repeating: 0, count: paths.count)
    var hasHash = [Bool](repeating: false, count: paths.count)
    var sigs = [[UInt8]?](repeating: nil, count: paths.count)
    var buckets: [Int: [Int]] = [:]
    buckets.reserveCapacity(1280)
    for (i, path) in paths.enumerated() {
      guard let rec = index[path], let hash = rec.dhash else { continue }
      hashes[i] = hash
      hasHash[i] = true
      if let sig = rec.sig, sig.count == 256 { sigs[i] = sig }
      for band in 0..<9 {
        let shift = UInt64(band * 7)
        let mask: UInt64 = band == 8 ? 0xff : 0x7f
        let key = (band << 8) | Int((hash >> shift) & mask)
        buckets[key, default: []].append(i)
      }
    }
    // Integer pair keys. Storing full path pairs for ~10M band hits exhausted memory and killed the scan.
    var seen = Set<UInt64>()
    seen.reserveCapacity(1 << 20)
    for members in buckets.values where members.count > 1 {
      for a in members.indices {
        let ia = members[a]
        guard hasHash[ia], let sa = sigs[ia] else { continue }
        let ha = hashes[ia]
        for b in (a + 1)..<members.count {
          let ib = members[b]
          let lo = min(ia, ib), hi = max(ia, ib)
          let pair = (UInt64(lo) << 32) | UInt64(hi)
          guard seen.insert(pair).inserted else { continue }
          guard hasHash[ib], hamming(ha, hashes[ib]) <= 8 else { continue }
          guard let sb = sigs[ib] else { continue }
          var sum = 0
          for k in 0..<256 { sum += abs(Int(sa[k]) - Int(sb[k])) }
          if Double(sum) / 256.0 <= 16 { uf.union(paths[ia], paths[ib]) }
        }
      }
    }
  }

  private static let projectDirCacheLock = NSLock()
  private static var projectDirCache: [String: Bool] = [:]

  /// Development project roots and git checkouts are never cleaned or scanned for duplicates.
  /// The home directory itself is not treated as a project even if it contains package.json.
  static func isProjectPath(_ path: String) -> Bool {
    let r = URL(fileURLWithPath: path).resolvingSymlinksInPath().path
    let roots = [p("Projects"), p("projects"), p("Developer")]
    if roots.contains(where: { r == $0 || r.hasPrefix($0 + "/") }) { return true }
    var dir = r
    var isDir: ObjCBool = false
    if FileManager.default.fileExists(atPath: dir, isDirectory: &isDir), !isDir.boolValue {
      dir = (dir as NSString).deletingLastPathComponent
    }
    let home = NSHomeDirectory()
    let markers = [".git", "package.json", "Cargo.toml", "go.mod", "pyproject.toml", "Package.swift"]
    while dir.hasPrefix(home + "/"), dir != home, dir != "/" {
      projectDirCacheLock.lock()
      let cached = projectDirCache[dir]
      projectDirCacheLock.unlock()
      if let cached {
        if cached { return true }
      } else {
        let hit = markers.contains { FileManager.default.fileExists(atPath: (dir as NSString).appendingPathComponent($0)) }
        // Clean delete checks this cache from concurrentPerform workers.
        projectDirCacheLock.lock()
        projectDirCache[dir] = hit
        projectDirCacheLock.unlock()
        if hit { return true }
      }
      let parent = (dir as NSString).deletingLastPathComponent
      if parent == dir { break }
      dir = parent
    }
    return false
  }

  private static func computeDupRec(
    _ f: (path: String, name: String, size: Int64, modified: Date, folder: String)
  ) -> DupRec {
    let ext = (f.name as NSString).pathExtension.lowercased()
    var rec = DupRec(
      size: f.size,
      mtime: f.modified.timeIntervalSince1970,
      hash: partialContentHash(path: f.path, size: f.size) ?? "unreadable:\(f.path)",
      dhash: nil,
      sig: nil,
      duration: nil,
      width: 0,
      height: 0
    )
    if imageExts.contains(ext), let cg = imageThumb(path: f.path) {
      rec.dhash = differenceHash(cg)
      rec.sig = graySignature(cg)
      rec.width = cg.width
      rec.height = cg.height
    } else if videoExts.contains(ext) {
      let probed = videoFingerprint(path: f.path)
      rec.duration = probed.duration
      rec.width = probed.width
      rec.height = probed.height
      rec.dhash = probed.dhash
    }
    return rec
  }

  private static func partialContentHash(path: String, size: Int64) -> String? {
    guard let handle = FileHandle(forReadingAtPath: path) else { return nil }
    defer { try? handle.close() }
    var hasher = SHA256()
    let head = handle.readData(ofLength: 1024 * 1024)
    hasher.update(data: head)
    if size > 4 * 1024 * 1024 {
      let mid = UInt64(max(0, size / 2 - 128 * 1024))
      try? handle.seek(toOffset: mid)
      hasher.update(data: handle.readData(ofLength: 256 * 1024))
    }
    if size > 2 * 1024 * 1024 {
      let tailStart = UInt64(max(0, size - 1024 * 1024))
      try? handle.seek(toOffset: tailStart)
      hasher.update(data: handle.readData(ofLength: 1024 * 1024))
    }
    var le = size.littleEndian
    withUnsafeBytes(of: &le) { hasher.update(data: Data($0)) }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }

  private static func imageThumb(path: String) -> CGImage? {
    imageCG(path: path, maxPixel: 64)
  }

  private static func imagePreview(path: String, maxPixel: Int) -> NSImage? {
    guard let cg = imageCG(path: path, maxPixel: maxPixel) else { return nil }
    return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
  }

  private static func imageCG(path: String, maxPixel: Int) -> CGImage? {
    let url = URL(fileURLWithPath: path) as CFURL
    guard let src = CGImageSourceCreateWithURL(url, nil) else { return nil }
    let opts: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixel,
      kCGImageSourceCreateThumbnailWithTransform: true,
    ]
    return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)
  }

  private static func videoPoster(path: String) -> NSImage? {
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: 160, height: 160)
    let seconds = max(0.1, CMTimeGetSeconds(asset.duration) * 0.2)
    let time = CMTime(seconds: seconds.isFinite ? seconds : 0.1, preferredTimescale: 600)
    guard let cg = try? gen.copyCGImage(at: time, actualTime: nil) else { return nil }
    return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
  }

  private static func videoFingerprint(path: String) -> (duration: Double?, width: Int, height: Int, dhash: UInt64?) {
    let asset = AVURLAsset(url: URL(fileURLWithPath: path))
    let duration = CMTimeGetSeconds(asset.duration)
    var width = 0
    var height = 0
    if let track = asset.tracks(withMediaType: .video).first {
      let size = track.naturalSize.applying(track.preferredTransform)
      width = Int(abs(size.width).rounded())
      height = Int(abs(size.height).rounded())
    }
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: 64, height: 64)
    let at = duration.isFinite && duration > 1 ? duration * 0.35 : 0.1
    let time = CMTime(seconds: at, preferredTimescale: 600)
    let cg = try? gen.copyCGImage(at: time, actualTime: nil)
    let hash = cg.flatMap { differenceHash($0) }
    return (duration.isFinite ? duration : nil, width, height, hash)
  }

  /// 64-bit difference hash of a 9×8 grayscale thumbnail.
  private static func differenceHash(_ image: CGImage) -> UInt64? {
    let w = 9, h = 8
    var pixels = [UInt8](repeating: 0, count: w * h)
    let ok = pixels.withUnsafeMutableBytes { raw -> Bool in
      guard let ctx = CGContext(
        data: raw.baseAddress,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: w,
        space: CGColorSpaceCreateDeviceGray(),
        bitmapInfo: CGImageAlphaInfo.none.rawValue
      ) else { return false }
      ctx.interpolationQuality = .low
      ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
      return true
    }
    guard ok else { return nil }
    var hash: UInt64 = 0
    var bit = 0
    for y in 0..<h {
      for x in 0..<(w - 1) {
        if pixels[y * w + x] > pixels[y * w + x + 1] {
          hash |= 1 << bit
        }
        bit += 1
      }
    }
    return hash
  }

  private static func hamming(_ a: UInt64, _ b: UInt64) -> Int {
    (a ^ b).nonzeroBitCount
  }

  /// Photos library packages and MediaAnalysis databases are not duplicate media.
  private static func isLibraryMediaStore(_ path: String) -> Bool {
    let r = path.lowercased()
    return r.contains(".photoslibrary/") || r.contains("/mediaanalysis/") || r.hasSuffix(".photoslibrary")
  }

  private static func hexBytes(_ hex: String) -> [UInt8]? {
    guard hex.count % 2 == 0 else { return nil }
    var out: [UInt8] = []
    out.reserveCapacity(hex.count / 2)
    var idx = hex.startIndex
    while idx < hex.endIndex {
      let next = hex.index(idx, offsetBy: 2)
      guard let b = UInt8(hex[idx..<next], radix: 16) else { return nil }
      out.append(b)
      idx = next
    }
    return out
  }

  /// Mean pixel gap on the stored 16×16 signature. 16 keeps near-identical shots and drops unrelated pictures that only share a coarse dHash.
  private static func imagesLookSimilar(_ a: String, _ b: String, index: [String: DupRec]) -> Bool {
    guard let ha = index[a]?.dhash, let hb = index[b]?.dhash, hamming(ha, hb) <= 8 else { return false }
    guard let sa = index[a]?.sig, let sb = index[b]?.sig, sa.count == 256, sb.count == 256 else { return false }
    var sum = 0
    for i in 0..<256 { sum += abs(Int(sa[i]) - Int(sb[i])) }
    return Double(sum) / 256.0 <= 16
  }

  /// Union-find chains A~B~C even when A and C are unrelated. Keep only pictures close to one seed.
  private static func splitLooseSimilarCluster(_ members: [String], index: [String: DupRec]) -> [[String]] {
    let visual = members.filter { index[$0]?.sig?.count == 256 }
    if visual.count != members.count { return members.count > 1 ? [members] : [] }
    var left = members
    var out: [[String]] = []
    while let seed = left.first {
      left.removeFirst()
      var group = [seed]
      var rest: [String] = []
      for path in left {
        if signatureGap(seed, path, index: index) <= 16 { group.append(path) }
        else { rest.append(path) }
      }
      left = rest
      if group.count > 1 { out.append(group) }
    }
    return out
  }

  private static func signatureGap(_ a: String, _ b: String, index: [String: DupRec]) -> Double {
    guard let sa = index[a]?.sig, let sb = index[b]?.sig, sa.count == 256, sb.count == 256 else { return 999 }
    var sum = 0
    for i in 0..<256 { sum += abs(Int(sa[i]) - Int(sb[i])) }
    return Double(sum) / 256.0
  }

  private static func graySignature(_ image: CGImage) -> [UInt8]? {
    let side = 16
    var pixels = [UInt8](repeating: 0, count: side * side)
    let ok = pixels.withUnsafeMutableBytes { raw -> Bool in
      guard let ctx = CGContext(
        data: raw.baseAddress,
        width: side,
        height: side,
        bitsPerComponent: 8,
        bytesPerRow: side,
        space: CGColorSpaceCreateDeviceGray(),
        bitmapInfo: CGImageAlphaInfo.none.rawValue
      ) else { return false }
      ctx.interpolationQuality = .low
      ctx.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
      return true
    }
    return ok ? pixels : nil
  }

  private struct DupUnion {
    var parent: [String: String] = [:]
    mutating func add(_ x: String) {
      if parent[x] == nil { parent[x] = x }
    }
    mutating func find(_ x: String) -> String {
      var cur = x
      while let p = parent[cur], p != cur { cur = p }
      var walk = x
      while let p = parent[walk], p != cur {
        parent[walk] = cur
        walk = p
      }
      return cur
    }
    mutating func union(_ a: String, _ b: String) {
      add(a); add(b)
      let ra = find(a), rb = find(b)
      if ra != rb { parent[rb] = ra }
    }
  }

  /// Keys that mark near-duplicates: product codes and cleaned titles. Skips generic camera names.
  private static func similarKeys(for name: String) -> [String] {
    var keys: [String] = []
    let lower = name.lowercased()
    if let regex = try? NSRegularExpression(pattern: #"[a-z]{2,8}-?\d{2,5}"#) {
      let range = NSRange(lower.startIndex..<lower.endIndex, in: lower)
      for match in regex.matches(in: lower, range: range) {
        guard let r = Range(match.range, in: lower) else { continue }
        let code = String(lower[r]).replacingOccurrences(of: "-", with: "")
        if code.count >= 5 { keys.append("code:\(code)") }
      }
    }
    let stem = normalizedStem(name)
    if stem.count >= 10,
       !stem.hasPrefix("vid"),
       !stem.hasPrefix("img"),
       !stem.hasPrefix("download"),
       !stem.hasPrefix("untitled") {
      keys.append("stem:\(stem)")
    }
    return keys
  }

  private static func normalizedStem(_ name: String) -> String {
    var s = (name as NSString).deletingPathExtension.lowercased()
    s = s.replacingOccurrences(of: #"[\(\[]\d+[\)\]]"#, with: " ", options: .regularExpression)
    s = s.replacingOccurrences(
      of: #"\b(copy|副本|拷贝|1080p|720p|480p|360p)\b"#,
      with: " ",
      options: .regularExpression
    )
    let kept = s.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) || (0x4E00...0x9FFF).contains($0.value) }
    return String(String.UnicodeScalarView(kept))
  }

  private static func scanInstallerRows(
    from files: [(path: String, name: String, size: Int64, modified: Date, folder: String)],
    olderThanDays: Int,
    limit: Int
  ) -> [CatRow] {
    let cutoff = Date().addingTimeInterval(-TimeInterval(olderThanDays * 86400))
    let exts: Set<String> = ["dmg", "pkg", "zip", "iso"]
    return files
      .filter {
        exts.contains(($0.name as NSString).pathExtension.lowercased()) && $0.modified < cutoff
      }
      .sorted { $0.size > $1.size }
      .prefix(limit)
      .map { f in
        CatRow(
          id: "path:\(f.path)",
          name: f.name,
          group: "installer",
          risk: "risky",
          count: 1,
          size: f.size,
          selected: false,
          subtitle: "\(L("cat.installer")) · \(f.folder) · \(formatDay(f.modified))",
          modified: f.modified
        )
      }
  }

  private static func scanIosBackupRows() -> [CatRow] {
    let root = p("Library", "Application Support", "MobileSync", "Backup")
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: root) else { return [] }
    var rows: [CatRow] = []
    for name in names {
      let path = (root as NSString).appendingPathComponent(name)
      var isDir: ObjCBool = false
      guard FileManager.default.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
      let size = directorySize(path, timeoutSeconds: 3)
      if size <= 0 { continue }
      let short = name.count > 12 ? String(name.prefix(12)) + "…" : name
      let mtime = (try? FileManager.default.attributesOfItem(atPath: path)[.modificationDate] as? Date) ?? nil
      rows.append(CatRow(
        id: "path:\(path)",
        name: short,
        group: "ios-backups",
        risk: "risky",
        count: 1,
        size: size,
        selected: false,
        subtitle: mtime.map { "\(L("cat.ios-backups")) · \(formatDay($0))" } ?? L("cat.ios-backups"),
        modified: mtime
      ))
    }
    return rows.sorted { $0.size > $1.size }
  }

  // MARK: - Collect

  private static func collect(ids: [String], measure: Bool) -> [Item] {
    var raw: [Item] = []
    let set = Set(ids)
    if set.contains("trash") {
      raw.append(entry("Trash", p(".Trash"), "trash", emptyOnly: true, risk: "safe"))
    }
    if set.contains("temp") {
      raw.append(entry("/tmp", "/tmp", "temp", emptyOnly: true, risk: "safe"))
    }
    if set.contains("user-logs") {
      raw.append(entry("User Logs", p("Library", "Logs"), "user-logs", emptyOnly: true, risk: "moderate"))
    }
    if set.contains("browser") {
      // Library/Caches (common) + Application Support profile caches (often the real bulk)
      raw += [
        entry("Chrome Cache", p("Library", "Caches", "Google", "Chrome"), "browser", emptyOnly: true, risk: "safe"),
        entry("Safari Cache", p("Library", "Caches", "com.apple.Safari"), "browser", emptyOnly: true, risk: "safe"),
        entry("Safari WebKit Cache", p("Library", "Caches", "com.apple.WebKit.WebContent"), "browser", emptyOnly: true, risk: "safe"),
        entry("Safari Container Cache", p("Library", "Containers", "com.apple.Safari", "Data", "Library", "Caches"), "browser", emptyOnly: true, risk: "safe"),
        entry("Firefox Cache", p("Library", "Caches", "Firefox", "Profiles"), "browser", emptyOnly: true, risk: "safe"),
        entry("Arc Cache", p("Library", "Caches", "company.thebrowser.Browser"), "browser", emptyOnly: true, risk: "safe"),
        entry("Edge Cache", p("Library", "Caches", "com.microsoft.edgemac"), "browser", emptyOnly: true, risk: "safe"),
        entry("Edge Cache (alt)", p("Library", "Caches", "Microsoft Edge"), "browser", emptyOnly: true, risk: "safe"),
        entry("Brave Cache", p("Library", "Caches", "BraveSoftware", "Brave-Browser"), "browser", emptyOnly: true, risk: "safe"),
        entry("Chromium Cache", p("Library", "Caches", "Chromium"), "browser", emptyOnly: true, risk: "safe"),
        entry("Opera Cache", p("Library", "Caches", "com.operasoftware.Opera"), "browser", emptyOnly: true, risk: "safe"),
        entry("Vivaldi Cache", p("Library", "Caches", "Vivaldi"), "browser", emptyOnly: true, risk: "safe"),
        entry("Tor Cache", p("Library", "Caches", "TorBrowser-Data"), "browser", emptyOnly: true, risk: "safe"),
      ]
      raw += chromiumProfileCacheItems(
        supportRoot: p("Library", "Application Support", "Google", "Chrome"),
        label: "Chrome"
      )
      raw += chromiumProfileCacheItems(
        supportRoot: p("Library", "Application Support", "Microsoft Edge"),
        label: "Edge"
      )
      raw += chromiumProfileCacheItems(
        supportRoot: p("Library", "Application Support", "BraveSoftware", "Brave-Browser"),
        label: "Brave"
      )
      raw += chromiumProfileCacheItems(
        supportRoot: p("Library", "Application Support", "Arc"),
        label: "Arc"
      )
      raw += chromiumProfileCacheItems(
        supportRoot: p("Library", "Application Support", "Vivaldi"),
        label: "Vivaldi"
      )
      raw += chromiumProfileCacheItems(
        supportRoot: p("Library", "Application Support", "Chromium"),
        label: "Chromium"
      )
      raw += firefoxProfileCacheItems()
    }
    if set.contains("finder") {
      raw += [
        entry("QuickLook", p("Library", "Caches", "com.apple.QuickLook.thumbnailcache"), "finder", risk: "safe"),
        entry("Font caches", p("Library", "Caches", "com.apple.ATS"), "finder", risk: "safe"),
      ]
      let ds = p(".DS_Store")
      if FileManager.default.fileExists(atPath: ds) {
        raw.append(entry(".DS_Store", ds, "finder", risk: "safe"))
      }
    }
    if set.contains("user-cache") {
      raw += listUserCacheTargets()
    }
    if set.contains("dev") {
      raw += developmentCacheItems()
    }
    if set.contains("homebrew") {
      for prefix in ["/opt/homebrew", "/usr/local"] {
        raw.append(entry("Homebrew cache", "\(prefix)/var/homebrew/cache", "homebrew", risk: "moderate"))
      }
      raw.append(entry("Homebrew Caches", p("Library", "Caches", "Homebrew"), "homebrew", risk: "moderate"))
    }
    if set.contains("apps") {
      raw += applicationCacheItems()
    }
    if set.contains("launch-orphans") {
      raw += launchOrphanItems()
    }
    if set.contains("app-support-orphans") {
      raw += appSupportOrphanItems()
    }
    if set.contains("container-orphans") {
      raw += containerOrphanItems()
    }
    if set.contains("group-container-orphans") {
      raw += groupContainerOrphanItems()
    }
    if set.contains("root-orphans") {
      raw += rootOrphanItems()
    }
    if set.contains("home-cache") {
      raw += homeCacheItems()
    }
    if set.contains("mail-backups") {
      raw += mailBackupItems()
    }
    if set.contains("rebuildable") {
      raw += [
        entry(
          "Photos media analysis",
          p("Library", "Containers", "com.apple.mediaanalysisd"),
          "rebuildable", emptyOnly: true, risk: "moderate"
        ),
        entry(
          "Apple Media artwork cache",
          p("Library", "Containers", "com.apple.AMPArtworkAgent"),
          "rebuildable", emptyOnly: true, risk: "moderate"
        ),
      ]
    }
    if set.contains("leftovers") {
      raw += leftoverItems()
    }
    if set.contains("mail-attachments") {
      raw += [
        entry(
          "Mail Downloads",
          p("Library", "Containers", "com.apple.mail", "Data", "Library", "Mail Downloads"),
          "mail-attachments", emptyOnly: true, risk: "risky"
        ),
        entry(
          "Mail Downloads (legacy)",
          p("Library", "Mail Downloads"),
          "mail-attachments", emptyOnly: true, risk: "risky"
        ),
      ]
    }
    if set.contains("document-versions") {
      raw += documentVersionItems()
    }

    let existing = raw.filter { FileManager.default.fileExists(atPath: $0.path) }
    guard measure else { return existing }

    // Parallel size — each du capped so Intel doesn't stall for minutes
    var sizedItems = existing
    DispatchQueue.concurrentPerform(iterations: sizedItems.count) { i in
      sizedItems[i].size = directorySize(sizedItems[i].path, timeoutSeconds: 2)
    }
    var kept = sizedItems.filter { $0.size > 0 || $0.emptyOnly }
    // Cap App Support Cache noise (CLI keeps top 25 by size)
    let support = kept.filter { $0.name.hasPrefix("App Support Cache") }
    if support.count > 25 {
      let top = Set(support.sorted { $0.size > $1.size }.prefix(25).map(\.path))
      kept = kept.filter { !$0.name.hasPrefix("App Support Cache") || top.contains($0.path) }
    }
    // Cap orphan / cache noise (CLI keeps top 40 / 30 by size)
    for cat in ["leftovers", "app-support-orphans", "container-orphans", "group-container-orphans", "root-orphans"] {
      let group = kept.filter { $0.category == cat }
      if group.count > 40 {
        let top = Set(group.sorted { $0.size > $1.size }.prefix(40).map(\.path))
        kept = kept.filter { $0.category != cat || top.contains($0.path) }
      }
    }
    let homeCaches = kept.filter { $0.category == "home-cache" }
    if homeCaches.count > 30 {
      let top = Set(homeCaches.sorted { $0.size > $1.size }.prefix(30).map(\.path))
      kept = kept.filter { $0.category != "home-cache" || top.contains($0.path) }
    }
    return kept
  }

  private static let reservedCaches: Set<String> = [
    "Google", "com.apple.Safari", "Firefox", "company.thebrowser.Browser",
    "com.microsoft.edgemac", "Microsoft Edge", "BraveSoftware", "Chromium",
    "com.operasoftware.Opera", "Vivaldi", "TorBrowser-Data", "com.apple.WebKit.WebContent",
    "Yarn", "CocoaPods", "JetBrains", "Homebrew", "Adobe", "Dropbox", "com.google.drivefs",
    "com.spotify.client", "us.zoom.xos", "com.apple.QuickLook.thumbnailcache", "com.apple.ATS",
    "go-build", "typescript", "node-gyp",
  ]

  /// Known app caches — same set as CLI `apps` (Telegram may include media cache).
  private static func applicationCacheItems() -> [Item] {
    var items: [Item] = [
      entry("Adobe Media Cache", p("Library", "Application Support", "Adobe", "Common", "Media Cache Files"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Adobe Cache", p("Library", "Caches", "Adobe"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Adobe Photoshop Cache", p("Library", "Caches", "Adobe", "Photoshop"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Adobe Premiere Cache", p("Library", "Caches", "Adobe", "Premiere Pro"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Adobe After Effects Cache", p("Library", "Caches", "Adobe", "After Effects"), "apps", emptyOnly: true, risk: "moderate"),
      entry("WeChat Cache", p("Library", "Containers", "com.tencent.xinWeChat", "Data", "Library", "Caches"), "apps", emptyOnly: true, risk: "moderate"),
      entry("WeChat Logs", p("Library", "Containers", "com.tencent.xinWeChat", "Data", "Library", "Logs"), "apps", emptyOnly: true, risk: "moderate"),
      entry("QQ Cache", p("Library", "Containers", "com.tencent.qq", "Data", "Library", "Caches"), "apps", emptyOnly: true, risk: "moderate"),
      entry("WPS Cache", p("Library", "Containers", "com.kingsoft.wpsoffice.mac", "Data", "Library", "Caches"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Office File Cache", p("Library", "Group Containers", "UBF8T346G9.Office", "OfficeFileCache"), "apps", emptyOnly: true, risk: "moderate"),
      entry("CrashReporter", p("Library", "Application Support", "CrashReporter"), "apps", emptyOnly: true, risk: "safe"),
      entry("Steam appcache", p("Library", "Application Support", "Steam", "appcache"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Lark sdk_storage", p("Library", "Application Support", "LarkShell", "sdk_storage"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Lark aha", p("Library", "Application Support", "LarkShell", "aha"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Lark CodeCache", p("Library", "Application Support", "LarkShell", "CodeCache"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Lark sandbox_runtime", p("Library", "Application Support", "LarkShell", "sandbox_runtime"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Discord Cache", p("Library", "Application Support", "discord", "Cache"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Spotify Cache", p("Library", "Caches", "com.spotify.client"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Slack Cache", p("Library", "Containers", "com.tinyspeck.slackmacgap", "Data", "Library", "Caches"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Zoom Cache", p("Library", "Caches", "us.zoom.xos"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Teams Cache", p("Library", "Containers", "com.microsoft.teams2", "Data", "Library", "Caches"), "apps", emptyOnly: true, risk: "moderate"),
      entry("WhatsApp Cache", p("Library", "Containers", "net.whatsapp.WhatsApp", "Data", "Library", "Caches"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Obsidian Cache", p("Library", "Application Support", "obsidian", "Cache"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Dropbox Cache", p("Library", "Caches", "Dropbox"), "apps", emptyOnly: true, risk: "moderate"),
      entry("Google Drive Cache", p("Library", "Caches", "com.google.drivefs"), "apps", emptyOnly: true, risk: "moderate"),
      entry(
        "Telegram data",
        p("Library", "Group Containers", "6N38VWS5BX.ru.keepcoder.Telegram"),
        "apps", emptyOnly: true, risk: "moderate"
      ),
    ]
    items += appSupportCacheItems()
    return items
  }

  /// Local LLM weights from shared/ml-path-roots.json (+ Ollama manifests). Default unchecked.
  private static func mlModelRows() -> [CatRow] {
    var rows: [CatRow] = []
    rows += listOllamaModels().filter { $0.size > 0 }.map { model in
      CatRow(
        id: "ollama:\(model.name)",
        name: "Ollama · \(model.name)",
        group: "ml-models",
        risk: "risky",
        count: 1,
        size: model.size,
        selected: false,
        subtitle: L("ollama.modelHint")
      )
    }
    let cfg = SharedContracts.mlRoots
    let hubRel = (cfg["huggingfaceHub"] as? String) ?? "~/.cache/huggingface/hub"
    rows += huggingFaceHubRows(root: expandMlHome(hubRel))
    let exts = (cfg["exts"] as? [String]) ?? [".gguf", ".bin", ".safetensors", ".mlx"]
    if let groups = cfg["dirChildren"] as? [[String: Any]] {
      for group in groups {
        let prefix = group["prefix"] as? String ?? "Model"
        let roots = (group["roots"] as? [String] ?? []).map(expandMlHome)
        rows += mlDirChildRows(roots: roots, prefix: prefix, exts: exts)
      }
    }
    if let wholes = cfg["wholeDirs"] as? [[String: Any]] {
      for w in wholes {
        guard let label = w["label"] as? String, let pathRel = w["path"] as? String else { continue }
        let minBytes = (w["minBytes"] as? NSNumber)?.int64Value ?? (8 * 1024 * 1024)
        rows += mlWholeDirRows([(expandMlHome(pathRel), label)], minBytes: minBytes)
      }
    }
    var seen = Set<String>()
    return rows.filter { seen.insert($0.id).inserted }.sorted { $0.size > $1.size }
  }

  private static func expandMlHome(_ path: String) -> String {
    if path == "~" { return home }
    if path.hasPrefix("~/") {
      return (home as NSString).appendingPathComponent(String(path.dropFirst(2)))
    }
    return path
  }

  private static func mlRow(id: String, name: String, size: Int64) -> CatRow {
    CatRow(
      id: id,
      name: name,
      group: "ml-models",
      risk: "risky",
      count: 1,
      size: size,
      selected: false,
      subtitle: L("ollama.modelHint")
    )
  }

  private static func huggingFaceHubRows(root hub: String) -> [CatRow] {
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: hub) else { return [] }
    var rows: [CatRow] = []
    for name in names where name.hasPrefix("models--") {
      let path = (hub as NSString).appendingPathComponent(name)
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
      let size = directorySize(path, timeoutSeconds: 2)
      guard size >= 1024 * 1024 else { continue }
      let pretty = name.replacingOccurrences(of: "models--", with: "")
        .replacingOccurrences(of: "--", with: "/")
      rows.append(mlRow(id: "path:\(path)", name: "HuggingFace · \(pretty)", size: size))
    }
    return rows
  }

  private static func mlDirChildRows(roots: [String], prefix: String, exts: [String]) -> [CatRow] {
    let fm = FileManager.default
    var rows: [CatRow] = []
    for root in roots {
      guard let names = try? fm.contentsOfDirectory(atPath: root) else { continue }
      for name in names where !name.hasPrefix(".") {
        let path = (root as NSString).appendingPathComponent(name)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: path, isDirectory: &isDir) else { continue }
        if isDir.boolValue {
          let size = directorySize(path, timeoutSeconds: 2)
          guard size >= 8 * 1024 * 1024 else { continue }
          rows.append(mlRow(id: "path:\(path)", name: "\(prefix) · \(name)", size: size))
        } else {
          let lower = name.lowercased()
          guard exts.contains(where: { lower.hasSuffix($0) }) else { continue }
          let size = (try? fm.attributesOfItem(atPath: path)[.size] as? NSNumber)?.int64Value ?? 0
          guard size >= 8 * 1024 * 1024 else { continue }
          rows.append(mlRow(id: "path:\(path)", name: "\(prefix) · \(name)", size: size))
        }
      }
    }
    return rows
  }

  private static func mlWholeDirRows(_ items: [(String, String)], minBytes: Int64 = 8 * 1024 * 1024) -> [CatRow] {
    items.compactMap { path, label in
      guard FileManager.default.fileExists(atPath: path) else { return nil }
      let size = directorySize(path, timeoutSeconds: 2)
      guard size >= minBytes else { return nil }
      return mlRow(id: "path:\(path)", name: label, size: size)
    }
  }

  private struct OllamaModelInfo {
    var name: String
    var manifestPath: String
    var size: Int64
    var digests: [String]
  }

  private static func listOllamaModels() -> [OllamaModelInfo] {
    let library = p(".ollama", "models", "manifests", "registry.ollama.ai", "library")
    let fm = FileManager.default
    guard let models = try? fm.contentsOfDirectory(atPath: library) else { return [] }
    var out: [OllamaModelInfo] = []
    for model in models {
      let modelRoot = (library as NSString).appendingPathComponent(model)
      guard let tags = try? fm.contentsOfDirectory(atPath: modelRoot) else { continue }
      for tag in tags {
        let manifestPath = (modelRoot as NSString).appendingPathComponent(tag)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: manifestPath, isDirectory: &isDir), !isDir.boolValue else { continue }
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: manifestPath)),
              let json = try? JSONSerialization.jsonObject(with: data) else { continue }
        let digests = ollamaDigests(from: json)
        var size: Int64 = 0
        for d in digests {
          let blob = ollamaBlobPath(d)
          if let attrs = try? fm.attributesOfItem(atPath: blob),
             let n = (attrs[.size] as? NSNumber)?.int64Value {
            size += n
          }
        }
        out.append(OllamaModelInfo(
          name: "\(model):\(tag)",
          manifestPath: manifestPath,
          size: size,
          digests: digests
        ))
      }
    }
    return out.sorted { $0.size > $1.size }
  }

  private static func ollamaDigests(from json: Any) -> [String] {
    var set = Set<String>()
    func walk(_ node: Any) {
      if let arr = node as? [Any] {
        for x in arr { walk(x) }
        return
      }
      guard let dict = node as? [String: Any] else { return }
      if let d = dict["digest"] as? String, d.hasPrefix("sha256:") {
        set.insert(d)
      }
      for v in dict.values { walk(v) }
    }
    walk(json)
    return Array(set)
  }

  private static func ollamaBlobPath(_ digest: String) -> String {
    let id = digest.replacingOccurrences(of: "sha256:", with: "sha256-")
    return p(".ollama", "models", "blobs", id)
  }

  /// Prefer `ollama rm`; if daemon is down, delete manifest + unreferenced blobs.
  private static func removeOllamaModel(_ name: String) -> String? {
    let models = listOllamaModels()
    guard let hit = models.first(where: { $0.name == name }) else {
      return "unknown model"
    }
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    proc.arguments = ["ollama", "rm", name]
    proc.standardOutput = FileHandle.nullDevice
    proc.standardError = FileHandle.nullDevice
    do {
      try proc.run()
      proc.waitUntilExit()
      if proc.terminationStatus == 0 { return nil }
    } catch {
      // fall through to file delete
    }
    let fm = FileManager.default
    let keep = Set(models.filter { $0.manifestPath != hit.manifestPath }.flatMap(\.digests))
    do {
      try fm.removeItem(atPath: hit.manifestPath)
    } catch {
      return error.localizedDescription
    }
    for d in hit.digests where !keep.contains(d) {
      try? fm.removeItem(atPath: ollamaBlobPath(d))
    }
    return nil
  }

  /// Shallow Application Support/*/Cache dirs (CLI keeps top 25 after measure).
  private static func appSupportCacheItems() -> [Item] {
    let root = p("Library", "Application Support")
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root) else { return [] }
    var out: [Item] = []
    for name in names {
      if name.hasPrefix(".") || name == "MobileSync" || name == "CrashReporter" { continue }
      let path = ((root as NSString).appendingPathComponent(name) as NSString).appendingPathComponent("Cache")
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
      out.append(entry("App Support Cache · \(name)", path, "apps", emptyOnly: true, risk: "moderate"))
    }
    return out
  }

  private static func launchOrphanItems() -> [Item] {
    let root = p("Library", "LaunchAgents")
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root) else { return [] }
    var out: [Item] = []
    for name in names {
      guard name.hasSuffix(".plist") else { continue }
      let path = (root as NSString).appendingPathComponent(name)
      guard let xml = try? String(contentsOfFile: path, encoding: .utf8) else { continue }
      guard let target = launchAgentProgram(from: xml) else { continue }
      if fm.fileExists(atPath: target) { continue }
      out.append(entry("Orphan LaunchAgent · \(name)", path, "launch-orphans", risk: "moderate"))
    }
    return out
  }

  private static func launchAgentProgram(from xml: String) -> String? {
    // Prefer ProgramArguments first string, else Program
    if let r = try? NSRegularExpression(
      pattern: #"<key>ProgramArguments</key>\s*<array>\s*<string>([^<]+)</string>"#,
      options: [.dotMatchesLineSeparators]
    ) {
      let range = NSRange(xml.startIndex..<xml.endIndex, in: xml)
      if let m = r.firstMatch(in: xml, options: [], range: range), m.numberOfRanges > 1,
         let rr = Range(m.range(at: 1), in: xml) {
        return String(xml[rr])
      }
    }
    if let r = try? NSRegularExpression(
      pattern: #"<key>Program</key>\s*<string>([^<]+)</string>"#,
      options: []
    ) {
      let range = NSRange(xml.startIndex..<xml.endIndex, in: xml)
      if let m = r.firstMatch(in: xml, options: [], range: range), m.numberOfRanges > 1,
         let rr = Range(m.range(at: 1), in: xml) {
        return String(xml[rr])
      }
    }
    return nil
  }

  private static let protectedAppSupport: Set<String> = [
    "MobileSync", "CallHistoryDB", "CallHistoryTransactions", "Knowledge",
    "AddressBook", "Apple", "iCloud", "CloudDocs", "SyncServices",
    "com.apple.sharedfilelist", "CrashReporter",
  ]

  /// Folder → alternate tokens that mean the app is still installed.
  private static let appSupportAliases: [String: [String]] = [
    "larkshell": ["lark", "feishu", "飞书", "larkshell", "bytedance"],
    "steam": ["steam"],
    "discord": ["discord"],
    "spotify": ["spotify"],
    "telegram": ["telegram"],
    "slack": ["slack"],
    "zoom": ["zoom"],
    "obsidian": ["obsidian"],
    "docker": ["docker"],
  ]

  private static func installedAppNames() -> Set<String> {
    var names = Set<String>()
    let fm = FileManager.default
    for root in ["/Applications", p("Applications")] {
      guard let appNames = try? fm.contentsOfDirectory(atPath: root) else { continue }
      for name in appNames where name.hasSuffix(".app") {
        let base = String(name.dropLast(4)).lowercased()
        names.insert(base)
        let plist = (
          ((root as NSString).appendingPathComponent(name) as NSString)
            .appendingPathComponent("Contents") as NSString
        ).appendingPathComponent("Info.plist")
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: plist)) else { continue }
        if let dict = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any] {
          for key in ["CFBundleName", "CFBundleDisplayName", "CFBundleExecutable"] {
            if let s = dict[key] as? String { names.insert(s.lowercased()) }
          }
        }
      }
    }
    return names
  }

  private static func appSupportFolderHasApp(_ folder: String, installed: Set<String>) -> Bool {
    let n = folder.lowercased()
    if protectedAppSupport.contains(folder) || n.hasPrefix("com.apple.") { return true }
    if installed.contains(n) { return true }
    if let aliases = appSupportAliases[n] {
      for a in aliases {
        if installed.contains(a) { return true }
        guard a.count >= 4 else { continue }
        if installed.contains(where: { $0.count >= 4 && ($0.contains(a) || a.contains($0)) }) {
          return true
        }
      }
    }
    for a in installed where a.count >= 4 {
      if n.contains(a) || a.contains(n) { return true }
    }
    return false
  }

  /// Whole Application Support dirs whose app is gone — moderate (Clean pre-checked).
  /// Skip root-owned / non-deletable paths (e.g. ape-party) so they don’t fail default cleans.
  private static func appSupportOrphanItems() -> [Item] {
    let root = p("Library", "Application Support")
    let installed = installedAppNames()
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root) else { return [] }
    var out: [Item] = []
    for name in names {
      if name.hasPrefix(".") { continue }
      if appSupportFolderHasApp(name, installed: installed) { continue }
      let path = (root as NSString).appendingPathComponent(name)
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
      guard isUserDeletable(path) else { continue }
      out.append(entry("Uninstalled · \(name)", path, "app-support-orphans", risk: "moderate"))
    }
    return out
  }

  /// True if current user owns the path (and typical children aren’t root-only).
  private static func isUserDeletable(_ path: String) -> Bool {
    let fm = FileManager.default
    guard fm.isDeletableFile(atPath: path) else { return false }
    guard let attrs = try? fm.attributesOfItem(atPath: path),
          let owner = attrs[.ownerAccountID] as? NSNumber else { return false }
    return owner.intValue == getuid()
  }

  /// Library/Containers without matching installed bundle (skip com.apple.*).
  private static func containerOrphanItems() -> [Item] {
    let root = p("Library", "Containers")
    let bundles = installedBundleIds()
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root) else { return [] }
    var out: [Item] = []
    for name in names {
      if name.hasPrefix(".") || name.hasPrefix("com.apple.") { continue }
      if bundles.contains(name) { continue }
      if bundles.contains(where: { name == $0 || name.hasPrefix($0 + ".") }) { continue }
      let path = (root as NSString).appendingPathComponent(name)
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
      guard isUserDeletable(path) else { continue }
      out.append(entry("Orphan container · \(name)", path, "container-orphans", risk: "moderate"))
    }
    return out
  }

  /// Library/Group Containers without matching app (skip group.com.apple.*).
  private static func groupContainerOrphanItems() -> [Item] {
    let root = p("Library", "Group Containers")
    let bundles = installedBundleIds()
    let installed = installedAppNames()
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root) else { return [] }
    var out: [Item] = []
    for name in names {
      if name.hasPrefix(".") { continue }
      if name.hasPrefix("group.com.apple.") || name.hasPrefix("com.apple.") { continue }
      let parts = name.split(separator: ".")
      let tail = parts.count >= 2 ? parts.suffix(2).joined(separator: ".") : name
      if bundles.contains(name) || bundles.contains(tail) { continue }
      if bundles.contains(where: { name.hasSuffix($0) || name.contains($0) }) { continue }
      let lower = name.lowercased()
      if installed.contains(where: { $0.count >= 4 && lower.contains($0) }) { continue }
      let path = (root as NSString).appendingPathComponent(name)
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
      guard isUserDeletable(path) else { continue }
      let size = directorySize(path, timeoutSeconds: 2)
      guard size >= 5 * 1024 * 1024 else { continue }
      out.append(entry("Orphan group · \(name)", path, "group-container-orphans", risk: "moderate"))
    }
    return out
  }

  /// Root/other-uid leftovers under Application Support / Containers (admin delete).
  private static func rootOrphanItems() -> [Item] {
    let installed = installedAppNames()
    let bundles = installedBundleIds()
    let fm = FileManager.default
    var out: [Item] = []

    let asRoot = p("Library", "Application Support")
    if let names = try? fm.contentsOfDirectory(atPath: asRoot) {
      for name in names {
        if name.hasPrefix(".") { continue }
        if appSupportFolderHasApp(name, installed: installed) { continue }
        let path = (asRoot as NSString).appendingPathComponent(name)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
        guard isForeignOwner(path) else { continue }
        out.append(Item(
          path: path,
          size: directorySize(path, timeoutSeconds: 2),
          category: "root-orphans",
          name: "Root leftover · \(name)",
          emptyOnly: false,
          risk: "moderate"
        ))
      }
    }

    let cRoot = p("Library", "Containers")
    if let names = try? fm.contentsOfDirectory(atPath: cRoot) {
      for name in names {
        if name.hasPrefix(".") || name.hasPrefix("com.apple.") { continue }
        if bundles.contains(name) { continue }
        if bundles.contains(where: { name == $0 || name.hasPrefix($0 + ".") }) { continue }
        let path = (cRoot as NSString).appendingPathComponent(name)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
        guard isForeignOwner(path) else { continue }
        out.append(Item(
          path: path,
          size: directorySize(path, timeoutSeconds: 2),
          category: "root-orphans",
          name: "Root leftover · \(name)",
          emptyOnly: false,
          risk: "moderate"
        ))
      }
    }
    return out.sorted { $0.size > $1.size }
  }

  private static func isForeignOwner(_ path: String) -> Bool {
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: path),
          let owner = attrs[.ownerAccountID] as? NSNumber else { return false }
    return owner.intValue != Int(getuid())
  }

  /// ~/.cache/* (codex-runtimes, uv, …) — not the same as Library/Caches.
  private static func homeCacheItems() -> [Item] {
    let root = p(".cache")
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root) else { return [] }
    var out: [Item] = []
    for name in names {
      if name.hasPrefix(".") { continue }
      if homeCacheMlSkip.contains(name.lowercased()) { continue }
      let path = (root as NSString).appendingPathComponent(name)
      out.append(entry("~/.cache/\(name)", path, "home-cache", risk: "moderate"))
    }
    return out
  }

  /// ~/Library/Mail.backup* migration leftovers.
  private static func mailBackupItems() -> [Item] {
    let root = p("Library")
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root) else { return [] }
    var out: [Item] = []
    for name in names {
      guard name.lowercased().hasPrefix("mail.backup") else { continue }
      let path = (root as NSString).appendingPathComponent(name)
      out.append(entry("Mail backup · \(name)", path, "mail-backups", risk: "moderate"))
    }
    return out
  }

  /// Uninstall leftovers: orphan prefs + Saved Application State (CLI `leftovers`).
  private static func leftoverItems() -> [Item] {
    let installed = installedBundleIds()
    let fm = FileManager.default
    var out: [Item] = []

    let prefs = p("Library", "Preferences")
    if let names = try? fm.contentsOfDirectory(atPath: prefs) {
      for name in names {
        guard name.hasSuffix(".plist") else { continue }
        if name.hasPrefix("com.apple.") || name.hasPrefix(".Global") { continue }
        let id = String(name.dropLast(6)) // .plist
        guard id.contains(".") else { continue }
        if installed.contains(id) { continue }
        let path = (prefs as NSString).appendingPathComponent(name)
        guard let attrs = try? fm.attributesOfItem(atPath: path),
              let size = (attrs[.size] as? NSNumber)?.int64Value, size >= 64 else { continue }
        out.append(Item(
          path: path, size: size, category: "leftovers",
          name: "Orphan preference · \(id)", emptyOnly: false, risk: "risky"
        ))
      }
    }

    let saved = p("Library", "Saved Application State")
    if let names = try? fm.contentsOfDirectory(atPath: saved) {
      for name in names {
        let id = name.replacingOccurrences(of: ".savedState", with: "")
        if installed.contains(id) || id.hasPrefix("com.apple.") { continue }
        let path = (saved as NSString).appendingPathComponent(name)
        out.append(entry("Saved state · \(id)", path, "leftovers", risk: "risky"))
      }
    }

    // Cap noise: prefer larger items (size 0 until measure — keep all prefs with known size, all states)
    return out
  }

  private static func installedBundleIds() -> Set<String> {
    var ids = Set<String>()
    let roots = ["/Applications", p("Applications")]
    let fm = FileManager.default
    for root in roots {
      guard let names = try? fm.contentsOfDirectory(atPath: root) else { continue }
      for name in names where name.hasSuffix(".app") {
        let plist = (
          ((root as NSString).appendingPathComponent(name) as NSString)
            .appendingPathComponent("Contents") as NSString
        ).appendingPathComponent("Info.plist")
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: plist)) else { continue }
        if let dict = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
           let bid = dict["CFBundleIdentifier"] as? String {
          ids.insert(bid)
          continue
        }
        // Fallback: text plist
        if let xml = String(data: data, encoding: .utf8),
           let r = try? NSRegularExpression(
             pattern: #"<key>CFBundleIdentifier</key>\s*<string>([^<]+)</string>"#, options: []
           ) {
          let range = NSRange(xml.startIndex..<xml.endIndex, in: xml)
          if let m = r.firstMatch(in: xml, options: [], range: range), m.numberOfRanges > 1,
             let rr = Range(m.range(at: 1), in: xml) {
            ids.insert(String(xml[rr]))
          }
        }
      }
    }
    return ids
  }

  private static func documentVersionItems() -> [Item] {
    var items: [Item] = []
    let userRev = p("Library", "DocumentRevisions")
    items.append(entry("Document Revisions", userRev, "document-versions", emptyOnly: true, risk: "risky"))
    // Volume store (often needs FDA / may be unreadable — skip if missing)
    let vol = "/.DocumentRevisions-V100"
    if FileManager.default.isReadableFile(atPath: vol)
      || FileManager.default.fileExists(atPath: vol) {
      items.append(entry("Document Revisions (volume)", vol, "document-versions", emptyOnly: true, risk: "risky"))
    }
    return items
  }

  /// Development Cache (MacCleanCLI-style): npm/yarn/pnpm, pip, Cargo, Go, Xcode, Android, JetBrains…
  /// Skips Xcode Archives (often worth keeping) — those stay CLI `--risky` / manual.
  private static func developmentCacheItems() -> [Item] {
    let targets: [(String, String)] = [
      ("npm cache", p(".npm", "_cacache")),
      ("Yarn cache", p("Library", "Caches", "Yarn")),
      ("pnpm store", p("Library", "pnpm", "store")),
      ("Bun cache", p(".bun", "install", "cache")),
      ("pip cache", p(".cache", "pip")),
      ("Poetry cache", p("Library", "Caches", "pypoetry")),
      ("pipenv cache", p(".cache", "pipenv")),
      ("Cargo registry", p(".cargo", "registry")),
      ("Cargo git", p(".cargo", "git")),
      ("Go build cache", p("Library", "Caches", "go-build")),
      ("Go modules", p("go", "pkg", "mod")),
      ("Gradle caches", p(".gradle", "caches")),
      ("CocoaPods", p("Library", "Caches", "CocoaPods")),
      ("NuGet packages", p(".nuget", "packages")),
      ("Composer cache", p(".composer", "cache")),
      ("Xcode DerivedData", p("Library", "Developer", "Xcode", "DerivedData")),
      ("Xcode Simulator Caches", p("Library", "Developer", "CoreSimulator", "Caches")),
      ("Xcode DeviceSupport", p("Library", "Developer", "Xcode", "iOS DeviceSupport")),
      ("Android cache", p(".android", "cache")),
      ("Android SDK downloads", p("Library", "Android", "sdk", ".downloadIntermediates")),
      ("JetBrains caches", p("Library", "Caches", "JetBrains")),
      ("JetBrains logs", p("Library", "Logs", "JetBrains")),
      ("TypeScript cache", p("Library", "Caches", "typescript")),
      ("node-gyp cache", p("Library", "Caches", "node-gyp")),
    ]
    return targets.map { name, path in
      entry(name, path, "dev", emptyOnly: true, risk: "moderate")
    }
  }

  /// Chromium-family: wipe Cache / Code Cache / GPUCache under each profile (keeps cookies/logins).
  private static func chromiumProfileCacheItems(supportRoot: String, label: String) -> [Item] {
    let fm = FileManager.default
    guard fm.fileExists(atPath: supportRoot) else { return [] }
    let topLeaves = ["GrShaderCache", "GraphiteDawnCache", "ShaderCache", "Component Crx Cache"]
    let profileLeaves = [
      "Cache", "Code Cache", "GPUCache", "DawnCache",
      "Service Worker/CacheStorage", "Service Worker/ScriptCache",
    ]
    var items: [Item] = []
    for leaf in topLeaves {
      let path = (supportRoot as NSString).appendingPathComponent(leaf)
      if fm.fileExists(atPath: path) {
        items.append(entry("\(label) · \(leaf)", path, "browser", emptyOnly: true, risk: "safe"))
      }
    }
    guard let names = try? fm.contentsOfDirectory(atPath: supportRoot) else { return items }
    for name in names {
      if name.hasPrefix(".") { continue }
      let profile = (supportRoot as NSString).appendingPathComponent(name)
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: profile, isDirectory: &isDir), isDir.boolValue else { continue }
      // Profiles look like Default, Profile 1, Guest Profile, System Profile
      let looksLikeProfile = name == "Default" || name.hasPrefix("Profile") || name.contains("Profile")
      guard looksLikeProfile else { continue }
      for leaf in profileLeaves {
        let path = (profile as NSString).appendingPathComponent(leaf)
        if fm.fileExists(atPath: path) {
          items.append(entry("\(label) · \(name)/\(leaf)", path, "browser", emptyOnly: true, risk: "safe"))
        }
      }
    }
    return items
  }

  private static func firefoxProfileCacheItems() -> [Item] {
    let root = p("Library", "Application Support", "Firefox", "Profiles")
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root) else { return [] }
    var items: [Item] = []
    for name in names {
      let profile = (root as NSString).appendingPathComponent(name)
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: profile, isDirectory: &isDir), isDir.boolValue else { continue }
      for leaf in ["cache2", "startupCache", "OfflineCache"] {
        let path = (profile as NSString).appendingPathComponent(leaf)
        if fm.fileExists(atPath: path) {
          items.append(entry("Firefox · \(name)/\(leaf)", path, "browser", emptyOnly: true, risk: "safe"))
        }
      }
    }
    return items
  }

  /// List cache dirs without measuring (Quick Clean) / measured later if needed.
  private static func listUserCacheTargets() -> [Item] {
    let root = p("Library", "Caches")
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: root) else { return [] }
    var items: [Item] = []
    for name in names {
      if name.hasPrefix(".") || reservedCaches.contains(name) { continue }
      let path = (root as NSString).appendingPathComponent(name)
      var isDir: ObjCBool = false
      guard FileManager.default.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue else { continue }
      items.append(Item(
        path: path, size: 0, category: "user-cache",
        name: "Cache · \(name)", emptyOnly: false, risk: "moderate"
      ))
    }
    return items
  }

  private static func entry(
    _ name: String, _ path: String, _ cat: String,
    emptyOnly: Bool = false, risk: String
  ) -> Item {
    Item(path: path, size: 0, category: cat, name: name, emptyOnly: emptyOnly, risk: risk)
  }

  /// `du -sk` with hard timeout — kill hung processes on large Intel disks.
  private static func directorySize(_ path: String, timeoutSeconds: TimeInterval) -> Int64 {
    let fm = FileManager.default
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: path, isDirectory: &isDir) else { return 0 }
    if !isDir.boolValue {
      return (try? fm.attributesOfItem(atPath: path)[.size] as? NSNumber)?.int64Value ?? 0
    }
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/du")
    proc.arguments = ["-sk", path]
    let out = Pipe()
    proc.standardOutput = out
    proc.standardError = FileHandle.nullDevice
    do {
      try proc.run()
    } catch {
      return 0
    }
    let deadline = Date().addingTimeInterval(timeoutSeconds)
    while proc.isRunning, Date() < deadline {
      Thread.sleep(forTimeInterval: 0.05)
    }
    if proc.isRunning {
      proc.terminate()
      // give up on size — still keep emptyOnly targets via filter
      return 0
    }
    let data = out.fileHandleForReading.readDataToEndOfFile()
    let s = String(data: data, encoding: .utf8) ?? ""
    if let kb = Int64(s.split(whereSeparator: { $0.isWhitespace }).first.map(String.init) ?? "") {
      return kb * 1024
    }
    return 0
  }

  private static func isProtected(_ path: String) -> Bool {
    let r = URL(fileURLWithPath: path).resolvingSymlinksInPath().path
    if r == "/" || r == home { return true }
    if isProjectPath(r) || isLibraryMediaStore(r) { return true }
    let prefixes = [
      "/System", "/usr", "/bin", "/sbin", "/etc", "/var", "/private/var/db",
      "/Library/Apple", "/Applications/Utilities",
    ]
    return prefixes.contains { r == $0 || r.hasPrefix($0 + "/") }
  }

  private static func shouldEmptyOnly(_ path: String) -> Bool {
    let r = URL(fileURLWithPath: path).resolvingSymlinksInPath().path
    let keep = [
      p("Library", "Logs"),
      p("Library", "Caches"),
      p(".Trash"),
      "/tmp",
      "/private/tmp",
    ].map { URL(fileURLWithPath: $0).resolvingSymlinksInPath().path }
    return keep.contains(r)
  }

  private static func emptyDirectory(_ dir: String) -> String? {
    let fm = FileManager.default
    let children: [String]
    do {
      children = try fm.contentsOfDirectory(atPath: dir)
    } catch {
      return error.localizedDescription
    }
    if children.isEmpty { return nil }

    var fails = [Int](repeating: 0, count: children.count)
    var lastErr = [String?](repeating: nil, count: children.count)
    DispatchQueue.concurrentPerform(iterations: children.count) { i in
      let full = (dir as NSString).appendingPathComponent(children[i])
      do {
        try fm.removeItem(atPath: full)
      } catch {
        fails[i] = 1
        lastErr[i] = error.localizedDescription
      }
    }
    let failed = fails.reduce(0, +)
    let removed = children.count - failed
    if removed > 0 { return nil }
    return lastErr.compactMap { $0 }.first ?? "EMPTY_FAILED"
  }
}
