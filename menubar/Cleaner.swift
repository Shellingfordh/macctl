import Foundation

/**
 Native scan + delete inside MacctlMenu.app (no Node).
 Quick Clean skips `du` (very slow on Intel) and deletes in parallel.
 */
enum AppCleaner {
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
  }

  private static var home: String { NSHomeDirectory() }

  private static func p(_ parts: String...) -> String {
    ([home] + parts).joined(separator: "/")
  }

  static let menuCategories: [String] = [
    "trash", "temp", "finder", "browser", "user-cache", "user-logs", "homebrew",
  ]

  static func categoryTitle(_ id: String) -> String {
    switch id {
    case "trash": return L("cat.trash")
    case "temp": return L("cat.temp")
    case "finder": return L("cat.finder")
    case "browser": return L("cat.browser")
    case "user-cache": return L("cat.user-cache")
    case "user-logs": return L("cat.user-logs")
    case "homebrew": return L("cat.homebrew")
    default: return id
    }
  }

  /// Fast path for menu Quick Clean: exist-check only, no `du`, parallel delete.
  static func runQuickClean() -> Result {
    let items = collect(ids: menuCategories, measure: false)
    return delete(items, parallel: true)
  }

  /// Picker scan — measure sizes in parallel with a short `du` timeout.
  static func scanCategories(_ ids: [String] = menuCategories) -> [CatRow] {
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
        group: "",
        risk: row.risk,
        count: row.count,
        size: row.size,
        selected: row.risk != "risky"
      )
    }
  }

  static func items(forCategoryIds ids: [String], measure: Bool = true) -> [Item] {
    collect(ids: ids, measure: measure)
  }

  static func delete(_ items: [Item], parallel: Bool = true) -> Result {
    guard !items.isEmpty else {
      return Result(ok: 0, failed: 0, freed: 0, errors: [])
    }
    if !parallel || items.count == 1 {
      return deleteSerial(items)
    }

    var oks = [Int](repeating: 0, count: items.count)
    var fails = [Int](repeating: 0, count: items.count)
    var freeds = [Int64](repeating: 0, count: items.count)
    var errs = [String?](repeating: nil, count: items.count)

    DispatchQueue.concurrentPerform(iterations: items.count) { i in
      let item = items[i]
      let path = (item.path as NSString).expandingTildeInPath
      if isProtected(path) {
        fails[i] = 1
        errs[i] = "protected: \(path)"
        return
      }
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
        freeds[i] = max(item.size, 0)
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
      let path = (item.path as NSString).expandingTildeInPath
      if isProtected(path) {
        failed += 1
        errors.append("protected: \(path)")
        continue
      }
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
        freed += max(item.size, 0)
      }
    }
    return Result(ok: ok, failed: failed, freed: freed, errors: errors)
  }

  static func summaryText(_ r: Result) -> String {
    if r.ok == 0 && r.failed == 0 {
      return L("nothing")
    }
    // Quick clean often has size=0 (skipped du) — don't claim fake bytes
    if r.freed <= 0 {
      if r.failed == 0 {
        return String(format: L("cleanSummaryOkNoSize"), r.ok)
      }
      return String(format: L("cleanSummaryPartialNoSize"), r.ok, r.failed)
    }
    let freed = AppDelegate.formatBytes(r.freed)
    if r.failed == 0 {
      return String(format: L("cleanSummaryOk"), r.ok, freed)
    }
    return String(format: L("cleanSummaryPartial"), r.ok, freed, r.failed)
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
      raw += [
        entry("Chrome Cache", p("Library", "Caches", "Google", "Chrome"), "browser", risk: "safe"),
        entry("Safari Cache", p("Library", "Caches", "com.apple.Safari"), "browser", risk: "safe"),
        entry("Firefox Cache", p("Library", "Caches", "Firefox", "Profiles"), "browser", risk: "safe"),
        entry("Arc Cache", p("Library", "Caches", "company.thebrowser.Browser"), "browser", risk: "safe"),
        entry("Edge Cache", p("Library", "Caches", "com.microsoft.edgemac"), "browser", risk: "safe"),
        entry("Edge Cache (alt)", p("Library", "Caches", "Microsoft Edge"), "browser", risk: "safe"),
        entry("Brave Cache", p("Library", "Caches", "BraveSoftware", "Brave-Browser"), "browser", risk: "safe"),
        entry("Chromium Cache", p("Library", "Caches", "Chromium"), "browser", risk: "safe"),
        entry("Opera Cache", p("Library", "Caches", "com.operasoftware.Opera"), "browser", risk: "safe"),
        entry("Vivaldi Cache", p("Library", "Caches", "Vivaldi"), "browser", risk: "safe"),
        entry("Tor Cache", p("Library", "Caches", "TorBrowser-Data"), "browser", risk: "safe"),
      ]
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
    if set.contains("homebrew") {
      for prefix in ["/opt/homebrew", "/usr/local"] {
        raw.append(entry("Homebrew cache", "\(prefix)/var/homebrew/cache", "homebrew", risk: "moderate"))
      }
      raw.append(entry("Homebrew Caches", p("Library", "Caches", "Homebrew"), "homebrew", risk: "moderate"))
    }

    let existing = raw.filter { FileManager.default.fileExists(atPath: $0.path) }
    guard measure else { return existing }

    // Parallel size — each du capped so Intel doesn't stall for minutes
    var sizedItems = existing
    DispatchQueue.concurrentPerform(iterations: sizedItems.count) { i in
      sizedItems[i].size = directorySize(sizedItems[i].path, timeoutSeconds: 2)
    }
    return sizedItems.filter { $0.size > 0 || $0.emptyOnly }
  }

  private static let reservedCaches: Set<String> = [
    "Google", "com.apple.Safari", "Firefox", "company.thebrowser.Browser",
    "com.microsoft.edgemac", "Microsoft Edge", "BraveSoftware", "Chromium",
    "com.operasoftware.Opera", "Vivaldi", "TorBrowser-Data",
    "Yarn", "CocoaPods", "JetBrains", "Homebrew", "Adobe", "Dropbox", "com.google.drivefs",
    "com.spotify.client", "us.zoom.xos", "com.apple.QuickLook.thumbnailcache", "com.apple.ATS",
  ]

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
