import Foundation

/// Delete cleanable paths **inside MacctlMenu** so TCC/file prompts attach to the .app once
/// (not to Homebrew `node`, which re-prompts on Apple Silicon).
enum AppCleaner {
  struct Item {
    var path: String
    var size: Int64
    var category: String
  }

  struct Result {
    var ok: Int
    var failed: Int
    var freed: Int64
    var errors: [String]
  }

  static func parseCleanJson(_ stdout: String) -> [Item] {
    guard let data = stdout.data(using: .utf8),
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let raw = json["items"] as? [[String: Any]] else { return [] }
    return raw.compactMap { row in
      guard let path = row["path"] as? String, !path.isEmpty, path != "(docker system)" else { return nil }
      let size = (row["size"] as? NSNumber)?.int64Value ?? 0
      let cat = row["category"] as? String ?? ""
      return Item(path: path, size: size, category: cat)
    }
  }

  static func delete(_ items: [Item]) -> Result {
    var ok = 0
    var failed = 0
    var freed: Int64 = 0
    var errors: [String] = []
    let fm = FileManager.default
    let home = NSHomeDirectory()

    for item in items {
      let path = (item.path as NSString).expandingTildeInPath
      if isProtected(path, home: home) {
        failed += 1
        errors.append("protected: \(path)")
        continue
      }
      let err: String?
      if shouldEmptyOnly(path, home: home) {
        err = emptyDirectory(path, fm: fm)
      } else {
        do {
          try fm.removeItem(atPath: path)
          err = nil
        } catch {
          // Fallback: empty if directory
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

  private static func isProtected(_ path: String, home: String) -> Bool {
    let r = URL(fileURLWithPath: path).resolvingSymlinksInPath().path
    if r == "/" || r == home { return true }
    let prefixes = [
      "/System", "/usr", "/bin", "/sbin", "/etc", "/var", "/private/var/db",
      "/Library/Apple", "/Applications/Utilities",
    ]
    return prefixes.contains { r == $0 || r.hasPrefix($0 + "/") }
  }

  private static func shouldEmptyOnly(_ path: String, home: String) -> Bool {
    let r = URL(fileURLWithPath: path).resolvingSymlinksInPath().path
    let keep = [
      (home as NSString).appendingPathComponent("Library/Logs"),
      (home as NSString).appendingPathComponent("Library/Caches"),
      (home as NSString).appendingPathComponent(".Trash"),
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

  static func summaryText(_ r: Result) -> String {
    let freed = AppDelegate.formatBytes(r.freed)
    if r.failed == 0 {
      return String(format: L("cleanSummaryOk"), r.ok, freed)
    }
    return String(format: L("cleanSummaryPartial"), r.ok, freed, r.failed)
  }
}
