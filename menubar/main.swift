import AppKit
import Foundation

/// UI language follows macOS preferred languages (not Terminal LANG).
private let zh: Bool = Locale.preferredLanguages.first?.lowercased().hasPrefix("zh") == true
private func L(_ en: String, _ chinese: String) -> String { zh ? chinese : en }

private let launchAgentLabel = "com.shellingfordh.macctl.menubar"
private let launchAgentPath: String = {
  NSHomeDirectory() + "/Library/LaunchAgents/\(launchAgentLabel).plist"
}()

final class AppDelegate: NSObject, NSApplicationDelegate {
  private var statusItem: NSStatusItem!
  private var busy = false
  private var startAtLoginItem: NSMenuItem!

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.accessory)
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let button = statusItem.button {
      if let img = NSImage(systemSymbolName: "internaldrive", accessibilityDescription: "macctl") {
        img.isTemplate = true
        button.image = img
      } else {
        button.title = "macctl"
      }
      button.toolTip = "macctl"
    }
    rebuildMenu()
  }

  private func rebuildMenu() {
    let menu = NSMenu()
    menu.autoenablesItems = false

    menu.addItem(item(L("Scan", "扫描"), #selector(runScan), enabled: !busy))
    // Same safe flow as CLI: scan → checkbox select → confirm (in Terminal)
    menu.addItem(item(L("Clean…", "清理…"), #selector(openInteractiveClean), enabled: !busy))
    menu.addItem(item(L("Quick clean…", "快速清理…"), #selector(openInteractiveClean), enabled: !busy))
    menu.addItem(.separator())
    menu.addItem(item(L("Status", "系统状态"), #selector(runStatus), enabled: !busy))
    menu.addItem(item(L("Doctor", "架构检查"), #selector(runDoctor), enabled: !busy))
    menu.addItem(.separator())

    startAtLoginItem = item(L("Start at Login", "登录时启动"), #selector(toggleStartAtLogin), enabled: true)
    startAtLoginItem.state = isStartAtLoginEnabled() ? .on : .off
    menu.addItem(startAtLoginItem)

    menu.addItem(.separator())
    menu.addItem(item(L("Quit macctl", "退出"), #selector(quit), enabled: true))
    statusItem.menu = menu
  }

  private func item(_ title: String, _ sel: Selector, enabled: Bool) -> NSMenuItem {
    let i = NSMenuItem(title: title, action: sel, keyEquivalent: "")
    i.target = self
    i.isEnabled = enabled
    return i
  }

  @objc private func quit() { NSApp.terminate(nil) }

  // MARK: - Scan / Clean (safe: never sudo, never wipe /System)

  @objc private func runScan() {
    setBusy(true)
    DispatchQueue.global(qos: .userInitiated).async {
      let r = Self.runMacctl(["scan", "--json"])
      DispatchQueue.main.async {
        self.setBusy(false)
        if r.ok, let data = r.stdout.data(using: .utf8),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
          let total = (json["totalBytes"] as? NSNumber)?.int64Value ?? 0
          let items = (json["totalItems"] as? NSNumber)?.intValue ?? 0
          let size = Self.formatBytes(total)
          self.alert(
            L("Scan complete", "扫描完成"),
            L(
              "About \(size) reclaimable · \(items) items\n\nChoose “Clean…” to select categories (same as CLI).",
              "约 \(size) 可清理 · \(items) 项\n\n点「清理…」勾选分类（与命令行相同，不会动系统目录）。"
            )
          )
        } else {
          self.alert(L("Scan failed", "扫描失败"), r.stderr.isEmpty ? r.stdout : r.stderr)
        }
      }
    }
  }

  /// Interactive clean — identical to CLI `macctl`: scan → select → confirm.
  /// No `-y`, no system paths, no silent wipe.
  @objc private func openInteractiveClean() {
    guard let bin = Self.resolveMacctl() else {
      alert(L("macctl not found", "未找到 macctl"), L("Install the CLI first (install.sh).", "请先安装 CLI（install.sh）。"))
      return
    }
    let escaped = bin
      .replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: "\"", with: "\\\"")
    let script = """
    tell application "Terminal"
      activate
      do script "\(escaped)"
    end tell
    """
    var err: NSDictionary?
    NSAppleScript(source: script)?.executeAndReturnError(&err)
    if let err {
      alert("Terminal", "\(err)")
    }
  }

  @objc private func runStatus() {
    setBusy(true)
    DispatchQueue.global(qos: .userInitiated).async {
      let r = Self.runMacctl(["status"])
      DispatchQueue.main.async {
        self.setBusy(false)
        self.alert(L("Status", "系统状态"), r.ok ? String(r.stdout.prefix(1200)) : r.stderr)
      }
    }
  }

  @objc private func runDoctor() {
    let r = Self.runMacctl(["doctor"])
    alert(L("Doctor", "架构检查"), r.ok ? r.stdout : r.stderr)
  }

  // MARK: - Start at Login

  @objc private func toggleStartAtLogin() {
    if isStartAtLoginEnabled() {
      disableStartAtLogin()
    } else {
      enableStartAtLogin()
    }
    rebuildMenu()
  }

  private func isStartAtLoginEnabled() -> Bool {
    FileManager.default.fileExists(atPath: launchAgentPath)
  }

  private func enableStartAtLogin() {
    let appPath = Bundle.main.bundlePath
    guard !appPath.isEmpty, appPath.hasSuffix(".app") else {
      alert(L("Error", "错误"), L("Cannot resolve app path. Open MacctlMenu.app (not a raw binary).", "无法解析 App 路径，请打开 MacctlMenu.app。"))
      return
    }
    // LaunchAgent works even when the app is not in /Applications
    writeLaunchAgent(appPath: appPath)
    _ = Self.run("/bin/launchctl", ["unload", "-w", launchAgentPath])
    let r = Self.run("/bin/launchctl", ["load", "-w", launchAgentPath])
    if !r.ok {
      alert(L("Start at Login", "登录时启动"), r.stderr.isEmpty ? r.stdout : r.stderr)
    }
  }

  private func disableStartAtLogin() {
    _ = Self.run("/bin/launchctl", ["unload", "-w", launchAgentPath])
    try? FileManager.default.removeItem(atPath: launchAgentPath)
  }

  private func writeLaunchAgent(appPath: String) {
    let plist: [String: Any] = [
      "Label": launchAgentLabel,
      "ProgramArguments": ["/usr/bin/open", "-a", appPath],
      "RunAtLoad": true,
      "LimitLoadToSessionType": "Aqua",
    ]
    let url = URL(fileURLWithPath: launchAgentPath)
    try? FileManager.default.createDirectory(
      at: url.deletingLastPathComponent(),
      withIntermediateDirectories: true
    )
    let data = try? PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
    try? data?.write(to: url)
  }

  // MARK: - UI

  private func setBusy(_ on: Bool) {
    busy = on
    statusItem.button?.toolTip = on ? L("Working…", "处理中…") : "macctl"
    rebuildMenu()
  }

  private func alert(_ title: String, _ message: String) {
    let a = NSAlert()
    a.messageText = title
    a.informativeText = message.isEmpty ? "(empty)" : message
    a.alertStyle = .informational
    a.addButton(withTitle: "OK")
    NSApp.activate(ignoringOtherApps: true)
    a.runModal()
  }

  // MARK: - Process helpers

  private struct ProcResult {
    var ok: Bool
    var stdout: String
    var stderr: String
  }

  private static func resolveMacctl() -> String? {
    let home = NSHomeDirectory()
    let candidates = [
      "\(home)/.local/bin/macctl",
      "\(home)/.macctl/bin/macctl",
      "/opt/homebrew/bin/macctl",
      "/usr/local/bin/macctl",
    ]
    for c in candidates where FileManager.default.isExecutableFile(atPath: c) {
      return c
    }
    let r = run("/bin/zsh", ["-lc", "command -v macctl"])
    let path = r.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
    if r.ok, !path.isEmpty { return path }
    return nil
  }

  private static func runMacctl(_ args: [String]) -> ProcResult {
    guard let bin = resolveMacctl() else {
      return ProcResult(ok: false, stdout: "", stderr: "macctl binary not found")
    }
    return run(bin, args)
  }

  private static func run(_ launchPath: String, _ args: [String]) -> ProcResult {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: launchPath)
    p.arguments = args
    let out = Pipe()
    let err = Pipe()
    p.standardOutput = out
    p.standardError = err
    do {
      try p.run()
      p.waitUntilExit()
    } catch {
      return ProcResult(ok: false, stdout: "", stderr: error.localizedDescription)
    }
    let stdout = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
    let stderr = String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
    return ProcResult(ok: p.terminationStatus == 0, stdout: stdout, stderr: stderr)
  }

  private static func formatBytes(_ n: Int64) -> String {
    let units = ["B", "KB", "MB", "GB", "TB"]
    var v = Double(max(n, 0))
    var i = 0
    while v >= 1024 && i < units.count - 1 {
      v /= 1024
      i += 1
    }
    if i == 0 { return "\(Int(v)) \(units[i])" }
    return String(format: "%.1f %@", v, units[i])
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
