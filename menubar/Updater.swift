import AppKit
import Foundation

/// Silent update from GitHub Releases — menubar zip + reinstall CLI via install.sh.
enum AutoUpdater {
  static let repo = "Shellingfordh/macctl"
  static let assetName = "MacctlMenu-macos-universal.zip"
  private static let checkKey = "macctl.lastUpdateCheck"
  /// Don't hammer the API while the menu is open all day.
  static let minCheckInterval: TimeInterval = 6 * 60 * 60

  static var currentVersion: String {
    (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "0"
  }

  /// Background entry: rate-limited unless `force`.
  static func checkInBackground(force: Bool = false) {
    DispatchQueue.global(qos: .utility).async {
      if !force {
        let last = UserDefaults.standard.double(forKey: checkKey)
        if last > 0, Date().timeIntervalSince1970 - last < minCheckInterval { return }
      }
      UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: checkKey)
      do {
        try applyIfNeeded()
      } catch {
        // Silent — updates must never nag on network blips
        NSLog("macctl update: %@", error.localizedDescription)
      }
    }
  }

  private static func applyIfNeeded() throws {
    let release = try fetchLatest()
    guard isNewer(release.tag, than: currentVersion) else { return }
    guard let url = release.assetURL else {
      throw UpdateError.noAsset
    }

    let tmp = FileManager.default.temporaryDirectory
      .appendingPathComponent("macctl-update-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmp) }

    let zip = tmp.appendingPathComponent(assetName)
    try download(url, to: zip)
    try unzip(zip, into: tmp)

    guard let appURL = findApp(in: tmp) else { throw UpdateError.noAppInZip }
    let dest = installDestination()
    try FileManager.default.createDirectory(
      at: dest.deletingLastPathComponent(),
      withIntermediateDirectories: true
    )
    let fm = FileManager.default
    if fm.fileExists(atPath: dest.path) {
      try fm.removeItem(at: dest)
    }
    try fm.copyItem(at: appURL, to: dest)

    // Refresh CLI (install.sh pulls latest main + dist); ignore failure — app zip is enough
    let install = Process()
    install.executableURL = URL(fileURLWithPath: "/bin/bash")
    install.arguments = [
      "-c",
      "curl -fsSL https://raw.githubusercontent.com/\(repo)/main/install.sh | bash >/dev/null 2>&1",
    ]
    install.standardOutput = FileHandle.nullDevice
    install.standardError = FileHandle.nullDevice
    try? install.run()
    install.waitUntilExit()

    DispatchQueue.main.async {
      relaunch(from: dest)
    }
  }

  // MARK: - GitHub

  private struct ReleaseInfo {
    var tag: String
    var assetURL: URL?
  }

  private static func fetchLatest() throws -> ReleaseInfo {
    let api = URL(string: "https://api.github.com/repos/\(repo)/releases/latest")!
    var req = URLRequest(url: api, timeoutInterval: 20)
    req.setValue("macctl-menubar", forHTTPHeaderField: "User-Agent")
    req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
    let sem = DispatchSemaphore(value: 0)
    var data: Data?
    var err: Error?
    URLSession.shared.dataTask(with: req) { d, _, e in
      data = d
      err = e
      sem.signal()
    }.resume()
    _ = sem.wait(timeout: .now() + 25)
    if let err { throw err }
    guard let data,
          let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw UpdateError.badJson
    }
    var tag = (json["tag_name"] as? String) ?? ""
    if tag.hasPrefix("v") || tag.hasPrefix("V") { tag = String(tag.dropFirst()) }
    var assetURL: URL?
    if let assets = json["assets"] as? [[String: Any]] {
      for a in assets {
        if (a["name"] as? String) == assetName,
           let s = a["browser_download_url"] as? String {
          assetURL = URL(string: s)
          break
        }
      }
    }
    return ReleaseInfo(tag: tag, assetURL: assetURL)
  }

  private static func download(_ url: URL, to dest: URL) throws {
    var req = URLRequest(url: url, timeoutInterval: 120)
    req.setValue("macctl-menubar", forHTTPHeaderField: "User-Agent")
    let sem = DispatchSemaphore(value: 0)
    var data: Data?
    var err: Error?
    URLSession.shared.dataTask(with: req) { d, _, e in
      data = d
      err = e
      sem.signal()
    }.resume()
    _ = sem.wait(timeout: .now() + 130)
    if let err { throw err }
    guard let data, !data.isEmpty else { throw UpdateError.downloadFailed }
    try data.write(to: dest, options: .atomic)
  }

  private static func unzip(_ zip: URL, into dir: URL) throws {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
    p.arguments = ["-qo", zip.path, "-d", dir.path]
    try p.run()
    p.waitUntilExit()
    guard p.terminationStatus == 0 else { throw UpdateError.unzipFailed }
  }

  private static func findApp(in dir: URL) -> URL? {
    let fm = FileManager.default
    guard let en = fm.enumerator(at: dir, includingPropertiesForKeys: nil) else { return nil }
    for case let url as URL in en {
      if url.pathExtension == "app", url.lastPathComponent == "MacctlMenu.app" {
        return url
      }
    }
    return nil
  }

  /// Prefer replacing the running bundle if it lives under Applications; else ~/Applications.
  private static func installDestination() -> URL {
    let running = Bundle.main.bundleURL
    let path = running.path
    if path.contains("/Applications/") {
      return running
    }
    return URL(fileURLWithPath: NSHomeDirectory() + "/Applications/MacctlMenu.app")
  }

  private static func relaunch(from app: URL) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    p.arguments = ["-n", "-a", app.path]
    try? p.run()
    // Give open a moment, then quit this (old) instance
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
      NSApp.terminate(nil)
    }
  }

  /// Semver-ish: 0.1.7 > 0.1.6 > 0.1.6-beta
  static func isNewer(_ remote: String, than local: String) -> Bool {
    let r = parse(remote)
    let l = parse(local)
    for i in 0..<max(r.count, l.count) {
      let a = i < r.count ? r[i] : 0
      let b = i < l.count ? l[i] : 0
      if a != b { return a > b }
    }
    return false
  }

  private static func parse(_ v: String) -> [Int] {
    var s = v.trimmingCharacters(in: .whitespaces)
    if s.hasPrefix("v") || s.hasPrefix("V") { s = String(s.dropFirst()) }
    return s.split(separator: ".").prefix(4).map { Int($0.filter(\.isNumber)) ?? 0 }
  }

  enum UpdateError: LocalizedError {
    case badJson, noAsset, downloadFailed, unzipFailed, noAppInZip
    var errorDescription: String? {
      switch self {
      case .badJson: return "bad release json"
      case .noAsset: return "missing menubar zip"
      case .downloadFailed: return "download failed"
      case .unzipFailed: return "unzip failed"
      case .noAppInZip: return "no MacctlMenu.app in zip"
      }
    }
  }
}
