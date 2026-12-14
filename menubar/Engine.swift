import Foundation

/// Keeps the Release zip small: ship `cli.cjs` only, fetch one arch-matched Node once.
enum EngineBootstrap {
  static let defaultNodeVersion = "v22.12.0"
  private static let supportDirName = "com.shellingfordh.macctl.menubar"

  static var nodeVersion: String {
    if let res = Bundle.main.resourceURL?
      .appendingPathComponent("macctl/RUNTIME_VERSION").path,
       let v = try? String(contentsOfFile: res, encoding: .utf8) {
      let t = v.trimmingCharacters(in: .whitespacesAndNewlines)
      if !t.isEmpty { return t.hasPrefix("v") ? t : "v\(t)" }
    }
    return defaultNodeVersion
  }

  static var supportRuntimeDir: URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
    return base.appendingPathComponent(supportDirName, isDirectory: true)
      .appendingPathComponent("runtime", isDirectory: true)
  }

  static var supportNodeURL: URL {
    supportRuntimeDir.appendingPathComponent("node")
  }

  static var archSuffix: String {
    #if arch(arm64)
    return "arm64"
    #else
    return "x64"
    #endif
  }

  /// Resolve a runnable Node, downloading once if needed. Call off the main thread.
  static func ensureNode() throws -> String {
    if let n = existingNode() { return n }
    try downloadPortableNode()
    let path = supportNodeURL.path
    guard FileManager.default.isExecutableFile(atPath: path) else {
      throw EngineError.installFailed
    }
    return path
  }

  static func existingNode() -> String? {
    let fm = FileManager.default
    // 1) Cached portable Node for this app
    if fm.isExecutableFile(atPath: supportNodeURL.path) {
      return supportNodeURL.path
    }
    // 2) Legacy in-bundle Node (old fat builds)
    if let res = Bundle.main.resourceURL {
      let bundled = res.appendingPathComponent("runtime/node-darwin-\(archSuffix)").path
      if fm.isExecutableFile(atPath: bundled) { return bundled }
    }
    // 3) install.sh / Homebrew / system
    let home = NSHomeDirectory()
    if let pinned = try? String(contentsOfFile: "\(home)/.macctl/node-path", encoding: .utf8) {
      let p = pinned.trimmingCharacters(in: .whitespacesAndNewlines)
      if fm.isExecutableFile(atPath: p) { return p }
    }
    for c in [
      "\(home)/.macctl/runtime/bin/node",
      "/opt/homebrew/bin/node",
      "/usr/local/bin/node",
      "/usr/bin/node",
    ] where fm.isExecutableFile(atPath: c) {
      return c
    }
    return nil
  }

  private static func downloadPortableNode() throws {
    let ver = nodeVersion
    let arch = archSuffix
    let tgzName = "node-\(ver)-darwin-\(arch).tar.gz"
    let url = URL(string: "https://nodejs.org/dist/\(ver)/\(tgzName)")!
    let fm = FileManager.default
    try fm.createDirectory(at: supportRuntimeDir, withIntermediateDirectories: true)

    let tmp = supportRuntimeDir.appendingPathComponent("download-\(UUID().uuidString)", isDirectory: true)
    try fm.createDirectory(at: tmp, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: tmp) }

    let tgz = tmp.appendingPathComponent(tgzName)
    try download(url, to: tgz)

    let extract = tmp.appendingPathComponent("extract", isDirectory: true)
    try fm.createDirectory(at: extract, withIntermediateDirectories: true)
    let unzip = Process()
    unzip.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
    unzip.arguments = ["-xzf", tgz.path, "-C", extract.path, "--strip-components=1"]
    try unzip.run()
    unzip.waitUntilExit()
    guard unzip.terminationStatus == 0 else { throw EngineError.installFailed }

    let src = extract.appendingPathComponent("bin/node")
    guard fm.isExecutableFile(atPath: src.path) else { throw EngineError.installFailed }
    let dest = supportNodeURL
    if fm.fileExists(atPath: dest.path) { try fm.removeItem(at: dest) }
    try fm.copyItem(at: src, to: dest)
    try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: dest.path)
    let strip = Process()
    strip.executableURL = URL(fileURLWithPath: "/usr/bin/strip")
    strip.arguments = ["-x", dest.path]
    try? strip.run()
    strip.waitUntilExit()
    // Critical: quarantine on a freshly downloaded Node makes macOS re-prompt every launch
    clearQuarantine(dest)
    clearQuarantine(supportRuntimeDir)
  }

  private static func clearQuarantine(_ url: URL) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/xattr")
    p.arguments = ["-cr", url.path]
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    try? p.run()
    p.waitUntilExit()
  }

  private static func download(_ url: URL, to dest: URL) throws {
    var req = URLRequest(url: url, timeoutInterval: 180)
    req.setValue("macctl-menubar", forHTTPHeaderField: "User-Agent")
    let sem = DispatchSemaphore(value: 0)
    var data: Data?
    var err: Error?
    URLSession.shared.dataTask(with: req) { d, _, e in
      data = d
      err = e
      sem.signal()
    }.resume()
    _ = sem.wait(timeout: .now() + 200)
    if let err { throw err }
    guard let data, !data.isEmpty else { throw EngineError.downloadFailed }
    try data.write(to: dest, options: .atomic)
  }

  enum EngineError: LocalizedError {
    case downloadFailed, installFailed
    var errorDescription: String? {
      switch self {
      case .downloadFailed: return "engine download failed"
      case .installFailed: return "engine install failed"
      }
    }
  }
}
