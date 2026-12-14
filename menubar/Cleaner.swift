import Foundation

/**
 Native scan + delete inside MacctlMenu.app.
 Menubar Clean/Quick Clean must NOT spawn Node — on Apple Silicon, Homebrew/portable
 `node` gets its own TCC identity and re-prompts for Files & Folders every click.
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

  /// Categories the menu bar exposes (safe / moderate only).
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

  /// Scan known paths in-process → category rows for the picker.
  static func scanCategories(_ ids: [String] = menuCategories) -> [CatRow] {
    let items = collect(ids: ids)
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

  static func items(forCategoryIds ids: [String]) -> [Item] {
    collect(ids: ids)
  }

  static func delete(_ items: [Item]) -> Result {
    var ok = 0
    var failed = 0
    var freed: Int64 = 0
    var errors: [String] = []
    let fm = FileManager.default

    for item in items {
      let path = (item.path as NSString).expandingTildeInPath
      if isProtected(path) {
        failed += 1
        errors.append("protected: \(path)")
        continue
      }
      let err: String?
      if item.emptyOnly || shouldEmptyOnly(path) {
        err = emptyDirectory(path, fm: fm)
      } else {
        do {
          try fm.removeItem(atPath: path)
          err = nil
        } catch {
          var isDir: ObjCBool = false
          if fm.fileExists(atPath: path, isDirectory: &isDir), isDir.boolValue {
            err = emptyDirectory(path, fm: fm)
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
    let freed = AppDelegate.formatBytes(r.freed)
    if r.failed == 0 {
      return String(format: L("cleanSummaryOk"), r.ok, freed)
    }
    return String(format: L("cleanSummaryPartial"), r.ok, freed, r.failed)
  }

  // MARK: - Collect targets (no Desktop/Documents/Downloads — avoids repeat TCC)

  private static func collect(ids: [String]) -> [Item] {
    var out: [Item] = []
    let set = Set(ids)
    if set.contains("trash") {
      out += sized([
        entry("Trash", p(".Trash"), "trash", emptyOnly: true, risk: "safe"),
      ])
    }
    if set.contains("temp") {
      out += sized([
        entry("/tmp", "/tmp", "temp", emptyOnly: true, risk: "safe"),
      ])
    }
    if set.contains("user-logs") {
      out += sized([
        entry("User Logs", p("Library", "Logs"), "user-logs", emptyOnly: true, risk: "moderate"),
      ])
    }
    if set.contains("browser") {
      out += sized([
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
      ])
    }
    if set.contains("finder") {
      out += sized([
        entry("QuickLook", p("Library", "Caches", "com.apple.QuickLook.thumbnailcache"), "finder", risk: "safe"),
        entry("Font caches", p("Library", "Caches", "com.apple.ATS"), "finder", risk: "safe"),
      ])
      // Only ~/.DS_Store — do NOT touch Desktop/Documents/Downloads (TCC spam)
      let ds = p(".DS_Store")
      if FileManager.default.fileExists(atPath: ds) {
        out += sized([entry(".DS_Store", ds, "finder", emptyOnly: false, risk: "safe")])
      }
    }
    if set.contains("user-cache") {
      out += scanUserCaches()
    }
    if set.contains("homebrew") {
      for prefix in ["/opt/homebrew", "/usr/local"] {
        let cache = "\(prefix)/var/homebrew/cache"
        out += sized([
          entry("Homebrew cache", cache, "homebrew", risk: "moderate"),
        ])
      }
      out += sized([
        entry("Homebrew Caches", p("Library", "Caches", "Homebrew"), "homebrew", risk: "moderate"),
      ])
    }
    return out.filter { $0.size > 0 || $0.emptyOnly }
  }

  private static let reservedCaches: Set<String> = [
    "Google", "com.apple.Safari", "Firefox", "company.thebrowser.Browser",
    "com.microsoft.edgemac", "Microsoft Edge", "BraveSoftware", "Chromium",
    "com.operasoftware.Opera", "Vivaldi", "TorBrowser-Data",
    "Yarn", "CocoaPods", "JetBrains", "Homebrew", "Adobe", "Dropbox", "com.google.drivefs",
    "com.spotify.client", "us.zoom.xos", "com.apple.QuickLook.thumbnailcache", "com.apple.ATS",
  ]

  private static func scanUserCaches() -> [Item] {
    let root = p("Library", "Caches")
    guard let names = try? FileManager.default.contentsOfDirectory(atPath: root) else { return [] }
    var items: [Item] = []
    for name in names {
      if name.hasPrefix(".") || reservedCaches.contains(name) { continue }
      let path = (root as NSString).appendingPathComponent(name)
      let size = directorySize(path)
      if size < 1024 * 1024 { continue }
      items.append(Item(
        path: path, size: size, category: "user-cache",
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

  private static func sized(_ items: [Item]) -> [Item] {
    items.compactMap { item in
      guard FileManager.default.fileExists(atPath: item.path) else { return nil }
      var copy = item
      copy.size = directorySize(item.path)
      return copy
    }
  }

  private static func directorySize(_ path: String) -> Int64 {
    let fm = FileManager.default
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: path, isDirectory: &isDir) else { return 0 }
    if !isDir.boolValue {
      return (try? fm.attributesOfItem(atPath: path)[.size] as? NSNumber)?.int64Value ?? 0
    }
    // Fast path: du -sk
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/du")
    p.arguments = ["-sk", path]
    let out = Pipe()
    p.standardOutput = out
    p.standardError = FileHandle.nullDevice
    do {
      try p.run()
      p.waitUntilExit()
      let data = out.fileHandleForReading.readDataToEndOfFile()
      let s = String(data: data, encoding: .utf8) ?? ""
      if let kb = Int64(s.split(whereSeparator: { $0.isWhitespace }).first.map(String.init) ?? "") {
        return kb * 1024
      }
    } catch {}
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

  private static func emptyDirectory(_ dir: String, fm: FileManager) -> String? {
    let children: [String]
    do {
      children = try fm.contentsOfDirectory(atPath: dir)
    } catch {
      return error.localizedDescription
    }
    var removed = 0
    var last: String?
    for name in children {
      let full = (dir as NSString).appendingPathComponent(name)
      do {
        try fm.removeItem(atPath: full)
        removed += 1
      } catch {
        last = error.localizedDescription
      }
    }
    if removed > 0 || children.isEmpty { return nil }
    return last ?? "EMPTY_FAILED"
  }
}
