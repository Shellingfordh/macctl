import Foundation

/// Slim Release zip ships `cli.cjs` only. Fetch one arch-matched Node once into
/// Application Support — **never** use Homebrew `/opt/homebrew/bin/node` for the menu bar
/// (that binary gets its own TCC identity and re-prompts on Apple Silicon).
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

  /// Prefer writing Helpers inside the .app when the bundle is user-writable (~/Applications).
  static var bundleHelperNodeURL: URL? {
    guard let helpers = Bundle.main.executableURL?
      .deletingLastPathComponent() // MacOS
      .deletingLastPathComponent() // Contents
      .appendingPathComponent("Helpers", isDirectory: true) else { return nil }
    return helpers.appendingPathComponent("macctl-node")
  }

  static var archSuffix: String {
    #if arch(arm64)
    return "arm64"
    #else
    return "x64"
    #endif
  }

  static func ensureNode() throws -> String {
    if let n = existingNode() { return n }
    try downloadPortableNode()
    guard let n = existingNode() else { throw EngineError.installFailed }
    return n
  }

  /// App-owned Node only — excludes Homebrew /usr/local (avoids per-click TCC on M chips).
  static func existingNode() -> String? {
    let fm = FileManager.default
    if let helper = bundleHelperNodeURL?.path, fm.isExecutableFile(atPath: helper) {
      return helper
    }
    if fm.isExecutableFile(atPath: supportNodeURL.path) {
      return supportNodeURL.path
    }
    // install.sh portable runtime (still app-ish, absolute path)
    let home = NSHomeDirectory()
    let macctlRuntime = "\(home)/.macctl/runtime/bin/node"
    if fm.isExecutableFile(atPath: macctlRuntime) { return macctlRuntime }
    if let pinned = try? String(contentsOfFile: "\(home)/.macctl/node-path", encoding: .utf8) {
      let p = pinned.trimmingCharacters(in: .whitespacesAndNewlines)
      // Skip Homebrew paths even if pinned
      if fm.isExecutableFile(atPath: p), !isHomebrewNode(p) { return p }
    }
    return nil
  }

  private static func isHomebrewNode(_ path: String) -> Bool {
    path.contains("/opt/homebrew/") || path.contains("/usr/local/Cellar/") || path.hasPrefix("/usr/local/bin/node")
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
    let untar = Process()
    untar.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
    untar.arguments = ["-xzf", tgz.path, "-C", extract.path, "--strip-components=1"]
    try untar.run()
    untar.waitUntilExit()
    guard untar.terminationStatus == 0 else { throw EngineError.installFailed }

    let src = extract.appendingPathComponent("bin/node")
    guard fm.isExecutableFile(atPath: src.path) else { throw EngineError.installFailed }

    let dest = supportNodeURL
    if fm.fileExists(atPath: dest.path) { try fm.removeItem(at: dest) }
    try fm.copyItem(at: src, to: dest)
    try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: dest.path)
    strip(dest)
    clearQuarantine(dest)
    clearQuarantine(supportRuntimeDir)

    // Best-effort: also place inside .app Helpers for stronger TCC association
    if let helper = bundleHelperNodeURL {
      let dir = helper.deletingLastPathComponent()
      try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
      try? fm.removeItem(at: helper)
      try? fm.copyItem(at: dest, to: helper)
      try? fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: helper.path)
      strip(helper)
      clearQuarantine(helper)
      clearQuarantine(dir)
    }
  }

  private static func strip(_ url: URL) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/strip")
    p.arguments = ["-x", url.path]
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    try? p.run()
    p.waitUntilExit()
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
