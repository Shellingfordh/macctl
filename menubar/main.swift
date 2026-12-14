import AppKit
import Foundation

private let zh: Bool = Locale.preferredLanguages.first?.hasPrefix("zh") == true
private func L(_ en: String, _ chinese: String) -> String { zh ? chinese : en }

final class AppDelegate: NSObject, NSApplicationDelegate {
  private var statusItem: NSStatusItem!
  private var busy = false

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
    menu.addItem(item(L("Clean (select in Terminal)…", "清理（终端勾选）…"), #selector(openInteractive), enabled: !busy))
    menu.addItem(.separator())
    menu.addItem(item(L("Quick clean safe items…", "一键清理安全项…"), #selector(quickCleanSafe), enabled: !busy))
    menu.addItem(item(L("Status", "系统状态"), #selector(runStatus), enabled: !busy))
    menu.addItem(item(L("Doctor", "架构检查"), #selector(runDoctor), enabled: !busy))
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

  @objc private func runScan() {
    setBusy(true)
    DispatchQueue.global(qos: .userInitiated).async {
      let r = Self.runMacctl(["scan", "--json"])
      DispatchQueue.main.async {
        self.setBusy(false)
        if r.ok, let data = r.stdout.data(using: .utf8),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
          let totalNum = json["totalBytes"] as? NSNumber
          let total = totalNum?.int64Value ?? 0
          let items = (json["totalItems"] as? NSNumber)?.intValue ?? 0
          let size = Self.formatBytes(total)
          self.alert(
            L("Scan complete", "扫描完成"),
            L(
              "About \(size) reclaimable · \(items) items\n\nUse “Clean (select in Terminal)” to pick categories.",
              "约 \(size) 可清理 · \(items) 项\n\n可用「清理（终端勾选）」选择分类。"
            )
          )
        } else {
          self.alert(L("Scan failed", "扫描失败"), r.stderr.isEmpty ? r.stdout : r.stderr)
        }
      }
    }
  }

  @objc private func openInteractive() {
    guard let bin = Self.resolveMacctl() else {
      alert(L("macctl not found", "未找到 macctl"), L("Run install.sh first.", "请先运行 install.sh。"))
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

  @objc private func quickCleanSafe() {
    let ok = confirm(
      L("Quick clean", "一键清理"),
      L(
        "Delete Trash, Finder junk, browser caches, and temp files?\nNo further prompts.",
        "将清理废纸篓、Finder 垃圾、浏览器缓存和临时文件？\n不再二次确认。"
      )
    )
    guard ok else { return }
    setBusy(true)
    DispatchQueue.global(qos: .userInitiated).async {
      let r = Self.runMacctl([
        "clean", "-y", "-a",
        "--categories", "trash,finder,browser,temp",
      ])
      DispatchQueue.main.async {
        self.setBusy(false)
        if r.ok {
          let body = r.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
          self.alert(
            L("Done", "完成"),
            body.isEmpty ? L("Safe items cleaned.", "安全项已清理。") : String(body.suffix(500))
          )
        } else {
          self.alert(L("Clean failed", "清理失败"), r.stderr.isEmpty ? r.stdout : r.stderr)
        }
      }
    }
  }

  @objc private func runStatus() {
    setBusy(true)
    DispatchQueue.global(qos: .userInitiated).async {
      let r = Self.runMacctl(["status"])
      DispatchQueue.main.async {
        self.setBusy(false)
        self.alert("Status", r.ok ? String(r.stdout.prefix(1200)) : r.stderr)
      }
    }
  }

  @objc private func runDoctor() {
    let r = Self.runMacctl(["doctor"])
    alert("Doctor", r.ok ? r.stdout : r.stderr)
  }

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

  private func confirm(_ title: String, _ message: String) -> Bool {
    let a = NSAlert()
    a.messageText = title
    a.informativeText = message
    a.alertStyle = .warning
    a.addButton(withTitle: L("Clean", "清理"))
    a.addButton(withTitle: L("Cancel", "取消"))
    NSApp.activate(ignoringOtherApps: true)
    return a.runModal() == .alertFirstButtonReturn
  }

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
