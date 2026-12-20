import Foundation
import AppKit

/// DNS domain block via managed `/etc/hosts` section (AdGuard lists + allowlist).
enum DnsBlock {
  private static let supportName = "com.shellingfordh.macctl"
  private static let beginMark = "# BEGIN macctl-dns-block"
  private static let endMark = "# END macctl-dns-block"

  private static var root: String {
    (NSHomeDirectory() as NSString)
      .appendingPathComponent("Library/Application Support/\(supportName)/dns-block")
  }

  private static var statePath: String { (root as NSString).appendingPathComponent("state.json") }
  private static var mergedPath: String { (root as NSString).appendingPathComponent("merged-hosts.txt") }
  private static var scriptPath: String { (root as NSString).appendingPathComponent("apply-hosts.sh") }

  static func isEnabled() -> Bool {
    if hostsSectionActive() { return true }
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: statePath)),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      return false
    }
    return (obj["enabled"] as? Bool) == true
  }

  static func domainCount() -> Int {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: statePath)),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let n = obj["domainCount"] as? Int else { return 0 }
    return n
  }

  static func hostsSectionActive() -> Bool {
    guard let text = try? String(contentsOfFile: "/etc/hosts", encoding: .utf8) else { return false }
    return text.contains(beginMark)
  }

  /// Ensure lists exist (seed + optional network refresh via CLI if Node available).
  static func prepareLists() -> String? {
    ensureDirs()
    seedFromImportIfNeeded()
    // Prefer CLI sync when engine present; otherwise keep seeded files
    if let err = runCliSync() { return err }
    if !FileManager.default.fileExists(atPath: mergedPath) {
      return mergeLocalCaches()
    }
    return nil
  }

  static func setEnabled(_ on: Bool) -> String? {
    ensureDirs()
    if on {
      if let err = prepareLists() { return err }
      if !FileManager.default.fileExists(atPath: mergedPath) {
        if let err = mergeLocalCaches() { return err }
      }
    }
    return applyHosts(enable: on)
  }

  // MARK: - private

  private static func ensureDirs() {
    let fm = FileManager.default
    try? fm.createDirectory(atPath: (root as NSString).appendingPathComponent("cache"), withIntermediateDirectories: true)
  }

  private static func seedFromImportIfNeeded() {
    let importRoot = (NSHomeDirectory() as NSString)
      .appendingPathComponent("Library/Application Support/\(supportName)/dns-import")
    let cache = (root as NSString).appendingPathComponent("cache")
    let pairs = [
      ("domains-from-dns-filter-1.txt", "import-adguard-dns.txt"),
      ("domains-from-user-rules.txt", "import-user-block.txt"),
    ]
    let fm = FileManager.default
    for (srcName, dstName) in pairs {
      let src = (importRoot as NSString).appendingPathComponent(srcName)
      let dst = (cache as NSString).appendingPathComponent(dstName)
      if fm.fileExists(atPath: src), !fm.fileExists(atPath: dst) {
        try? fm.copyItem(atPath: src, toPath: dst)
      }
    }
    let allowDst = (root as NSString).appendingPathComponent("allow.txt")
    if !fm.fileExists(atPath: allowDst) {
      var allows = Set<String>()
      for name in ["allow-from-user-rules.txt", "allow-from-dns-filter-1.txt"] {
        let p = (importRoot as NSString).appendingPathComponent(name)
        if let text = try? String(contentsOfFile: p, encoding: .utf8) {
          for line in text.split(whereSeparator: \.isNewline) {
            let d = line.trimmingCharacters(in: .whitespaces).lowercased()
            if d.isEmpty || d.hasPrefix("#") { continue }
            allows.insert(d)
          }
        }
      }
      var body = "# macctl DNS allowlist (one domain per line)\n"
      body += allows.sorted().joined(separator: "\n")
      if !allows.isEmpty { body += "\n" }
      try? body.write(toFile: allowDst, atomically: true, encoding: .utf8)
    }
  }

  private static func runCliSync() -> String? {
    // Best-effort: `macctl dns-block --sync` via bundled/system node
    guard let node = EngineBootstrap.existingNode() else { return nil }
    let cliCandidates = [
      Bundle.main.resourceURL?.appendingPathComponent("macctl/cli.cjs").path,
      (Bundle.main.bundlePath as NSString).appendingPathComponent("Contents/Resources/macctl/cli.cjs"),
    ].compactMap { $0 }
    guard let cli = cliCandidates.first(where: { FileManager.default.fileExists(atPath: $0) }) else {
      return nil
    }
    let task = Process()
    task.executableURL = URL(fileURLWithPath: node)
    task.arguments = [cli, "dns-block", "--sync", "--seed"]
    let errPipe = Pipe()
    task.standardError = errPipe
    task.standardOutput = Pipe()
    do {
      try task.run()
    } catch {
      return nil // soft fail — seeded lists still work
    }
    let g = DispatchGroup()
    g.enter()
    DispatchQueue.global().async {
      task.waitUntilExit()
      g.leave()
    }
    _ = g.wait(timeout: .now() + 180)
    return nil
  }

  private static func mergeLocalCaches() -> String? {
    let fm = FileManager.default
    let cache = (root as NSString).appendingPathComponent("cache")
    var block = Set<String>()
    if let names = try? fm.contentsOfDirectory(atPath: cache) {
      for name in names where name.hasSuffix(".txt") {
        if let text = try? String(contentsOfFile: (cache as NSString).appendingPathComponent(name), encoding: .utf8) {
          for line in text.split(whereSeparator: \.isNewline) {
            let d = normalizeDomain(String(line))
            if let d { block.insert(d) }
          }
        }
      }
    }
    var allow = Set<String>()
    if let text = try? String(contentsOfFile: (root as NSString).appendingPathComponent("allow.txt"), encoding: .utf8) {
      for line in text.split(whereSeparator: \.isNewline) {
        let d = normalizeDomain(String(line))
        if let d { allow.insert(d) }
      }
    }
    for a in allow { block.remove(a) }
    let domains = block.sorted()
    var body = beginMark + "\n"
    body += domains.map { "0.0.0.0 \($0)" }.joined(separator: "\n")
    body += "\n" + endMark + "\n"
    do {
      try body.write(toFile: mergedPath, atomically: true, encoding: .utf8)
    } catch {
      return error.localizedDescription
    }
    writeState(enabled: false, count: domains.count)
    return nil
  }

  private static func normalizeDomain(_ raw: String) -> String? {
    var s = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if s.isEmpty || s.hasPrefix("#") || s.hasPrefix("!") { return nil }
    if s.hasPrefix("0.0.0.0 ") || s.hasPrefix("127.0.0.1 ") {
      s = s.split(whereSeparator: \.isWhitespace).dropFirst().first.map(String.init) ?? ""
    }
    s = s.trimmingCharacters(in: CharacterSet(charactersIn: "."))
    guard s.contains("."), !s.contains("/"), s != "localhost" else { return nil }
    return s
  }

  private static func applyHosts(enable: Bool) -> String? {
    let qMerged = mergedPath.replacingOccurrences(of: "'", with: "'\\''")
    let script: String
    if enable {
      script = """
      #!/bin/bash
      set -euo pipefail
      HOSTS=/etc/hosts
      TMP=$(mktemp)
      awk 'BEGIN{skip=0} /^# BEGIN macctl-dns-block$/{skip=1; next} /^# END macctl-dns-block$/{skip=0; next} skip==0{print}' "$HOSTS" > "$TMP"
      [ -s "$TMP" ] && [ "$(tail -c1 "$TMP" | wc -l)" -eq 0 ] || echo >> "$TMP"
      echo >> "$TMP"
      cat '\(qMerged)' >> "$TMP"
      cat "$TMP" > "$HOSTS"
      rm -f "$TMP"
      dscacheutil -flushcache 2>/dev/null || true
      killall -HUP mDNSResponder 2>/dev/null || true
      exit 0
      """
    } else {
      script = """
      #!/bin/bash
      set -euo pipefail
      HOSTS=/etc/hosts
      TMP=$(mktemp)
      awk 'BEGIN{skip=0} /^# BEGIN macctl-dns-block$/{skip=1; next} /^# END macctl-dns-block$/{skip=0; next} skip==0{print}' "$HOSTS" > "$TMP"
      cat "$TMP" > "$HOSTS"
      rm -f "$TMP"
      dscacheutil -flushcache 2>/dev/null || true
      killall -HUP mDNSResponder 2>/dev/null || true
      exit 0
      """
    }
    do {
      try script.write(toFile: scriptPath, atomically: true, encoding: .utf8)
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
    task.standardError = errPipe
    task.standardOutput = Pipe()
    do { try task.run() } catch { return error.localizedDescription }
    let g = DispatchGroup()
    g.enter()
    DispatchQueue.global(qos: .userInitiated).async {
      task.waitUntilExit()
      g.leave()
    }
    if g.wait(timeout: .now() + 180) == .timedOut {
      task.terminate()
      return "admin auth timeout"
    }
    if task.terminationStatus != 0 {
      let err = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
        .trimmingCharacters(in: .whitespacesAndNewlines)
      return (err?.isEmpty == false ? err : nil) ?? "hosts apply failed"
    }
    let count = domainCountFromMerged()
    writeState(enabled: enable, count: count)
    return nil
  }

  private static func domainCountFromMerged() -> Int {
    guard let text = try? String(contentsOfFile: mergedPath, encoding: .utf8) else { return 0 }
    return text.split(whereSeparator: \.isNewline).filter { $0.hasPrefix("0.0.0.0 ") }.count
  }

  private static func writeState(enabled: Bool, count: Int) {
    let obj: [String: Any] = [
      "enabled": enabled,
      "domainCount": count,
      "updatedAt": ISO8601DateFormatter().string(from: Date()),
    ]
    if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .sortedKeys]) {
      try? data.write(to: URL(fileURLWithPath: statePath))
    }
  }
}
