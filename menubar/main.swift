import AppKit
import Foundation
import ServiceManagement

private let launchAgentLabel = "com.shellingfordh.macctl.menubar"
private let launchAgentPath = NSHomeDirectory() + "/Library/LaunchAgents/\(launchAgentLabel).plist"

struct CatRow {
  /// Category id (e.g. `trash`) or `path:/absolute/file` for per-file risky rows.
  let id: String
  let name: String
  let group: String
  let risk: String
  let count: Int
  let size: Int64
  var selected: Bool
  /// Second line: folder · kind · date
  var subtitle: String = ""
  var modified: Date? = nil
  /// Single-file target when id is `path:…`
  var filePath: String? {
    if id.hasPrefix("path:") { return String(id.dropFirst(5)) }
    return nil
  }
}

final class CleanPanelController: NSObject, NSTableViewDataSource, NSTableViewDelegate {
  private var rows: [CatRow]
  private var window: NSWindow!
  private var table: NSTableView!
  private let onConfirm: ([String]) -> Void
  private let onCancel: () -> Void

  init(rows: [CatRow], onConfirm: @escaping ([String]) -> Void, onCancel: @escaping () -> Void) {
    self.rows = rows
    self.onConfirm = onConfirm
    self.onCancel = onCancel
    super.init()
    build()
  }

  func show() {
    NSApp.activate(ignoringOtherApps: true)
    window.makeKeyAndOrderFront(nil)
  }

  private func build() {
    let width: CGFloat = 620
    let height: CGFloat = 520
    let rect = NSRect(x: 0, y: 0, width: width, height: height)
    window = NSWindow(
      contentRect: rect,
      styleMask: [.titled, .closable, .fullSizeContentView],
      backing: .buffered,
      defer: false
    )
    window.title = L("selectTitle")
    window.titlebarAppearsTransparent = true
    window.isMovableByWindowBackground = true
    window.isReleasedWhenClosed = false
    window.backgroundColor = .clear
    window.isOpaque = false
    window.center()

    let root = NSView(frame: rect)
    root.wantsLayer = true
    window.contentView = root

    let content = NSView(frame: NSRect(x: 0, y: 0, width: width, height: height))
    content.autoresizingMask = [.width, .height]

    if #available(macOS 26.0, *) {
      let glass = NSGlassEffectView(frame: root.bounds)
      glass.autoresizingMask = [.width, .height]
      glass.cornerRadius = 0
      glass.style = .regular
      glass.tintColor = NSColor.systemTeal.withAlphaComponent(0.12)
      if #available(macOS 27.0, *) {
        glass.effectIsInteractive = true
      }
      glass.contentView = content
      root.addSubview(glass)
    } else {
      let fx = NSVisualEffectView(frame: root.bounds)
      fx.autoresizingMask = [.width, .height]
      fx.material = .hudWindow
      fx.blendingMode = .behindWindow
      fx.state = .active
      root.addSubview(fx)
      content.frame = fx.bounds
      fx.addSubview(content)
    }

    let subtitle = NSTextField(wrappingLabelWithString: L("selectSubtitle"))
    subtitle.font = .systemFont(ofSize: 12, weight: .regular)
    subtitle.textColor = .secondaryLabelColor
    subtitle.maximumNumberOfLines = 2
    subtitle.frame = NSRect(x: 20, y: height - 88, width: width - 40, height: 40)
    content.addSubview(subtitle)

    let scroll = NSScrollView(frame: NSRect(x: 16, y: 56, width: width - 32, height: height - 156))
    scroll.hasVerticalScroller = true
    scroll.hasHorizontalScroller = false
    scroll.autohidesScrollers = true
    scroll.borderType = .noBorder
    scroll.drawsBackground = false
    scroll.wantsLayer = true
    scroll.layer?.cornerRadius = 10

    table = NSTableView(frame: NSRect(x: 0, y: 0, width: scroll.contentSize.width, height: 0))
    table.headerView = nil
    table.rowHeight = 48
    table.backgroundColor = .clear
    table.usesAlternatingRowBackgroundColors = false
    table.selectionHighlightStyle = .regular
    table.allowsMultipleSelection = false
    table.allowsEmptySelection = true
    table.dataSource = self
    table.delegate = self
    table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
    table.intercellSpacing = NSSize(width: 0, height: 2)
    if #available(macOS 11.0, *) {
      table.style = .plain
    }

    // Single full-width column — no horizontal scroll / empty middle gap
    let col = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("row"))
    col.resizingMask = .autoresizingMask
    col.minWidth = 200
    col.width = scroll.contentSize.width
    table.addTableColumn(col)

    scroll.documentView = table
    content.addSubview(scroll)

    let safeBtn = glassButton(L("selectAll"), #selector(selectSafe))
    safeBtn.frame = NSRect(x: 16, y: 14, width: 100, height: 30)
    content.addSubview(safeBtn)

    let allBtn = glassButton(L("selectAllItems"), #selector(selectAllItems))
    allBtn.frame = NSRect(x: 122, y: 14, width: 72, height: 30)
    content.addSubview(allBtn)

    let noneBtn = glassButton(L("selectNone"), #selector(selectNone))
    noneBtn.frame = NSRect(x: 200, y: 14, width: 72, height: 30)
    content.addSubview(noneBtn)

    let cancel = glassButton(L("cancel"), #selector(cancelTap))
    cancel.frame = NSRect(x: width - 196, y: 14, width: 80, height: 30)
    content.addSubview(cancel)

    let ok = glassButton(L("delete"), #selector(okTap))
    ok.keyEquivalent = "\r"
    ok.frame = NSRect(x: width - 108, y: 14, width: 92, height: 30)
    content.addSubview(ok)

    // Fit column after layout
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      let w = max(scroll.contentSize.width, 400)
      self.table.tableColumns.first?.width = w
      self.table.sizeLastColumnToFit()
    }
  }

  private func glassButton(_ title: String, _ sel: Selector) -> NSButton {
    let b = NSButton(title: title, target: self, action: sel)
    if #available(macOS 26.0, *) {
      b.bezelStyle = .glass
    } else {
      b.bezelStyle = .rounded
    }
    b.font = .systemFont(ofSize: 12, weight: .medium)
    return b
  }

  @objc private func selectSafe() {
    for i in rows.indices { rows[i].selected = rows[i].risk != "risky" }
    table.reloadData()
  }

  @objc private func selectAllItems() {
    for i in rows.indices { rows[i].selected = true }
    table.reloadData()
  }

  @objc private func selectNone() {
    for i in rows.indices { rows[i].selected = false }
    table.reloadData()
  }

  @objc private func cancelTap() {
    window.close()
    onCancel()
  }

  @objc private func okTap() {
    let ids = rows.filter(\.selected).map(\.id)
    window.close()
    onConfirm(ids)
  }

  func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

  func tableView(_ tableView: NSTableView, heightOfRow row: Int) -> CGFloat {
    rows[row].subtitle.isEmpty ? 36 : 48
  }

  func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
    let r = rows[row]
    let width = max(tableView.bounds.width, tableColumn?.width ?? 560)

    let cell = NSTableCellView(frame: NSRect(x: 0, y: 0, width: width, height: 48))
    let check = NSButton(checkboxWithTitle: "", target: self, action: #selector(toggle(_:)))
    check.state = r.selected ? .on : .off
    check.tag = row
    check.frame = NSRect(x: 6, y: 14, width: 22, height: 22)
    cell.addSubview(check)

    let title = NSTextField(labelWithString: r.name)
    title.font = .systemFont(ofSize: 13, weight: .medium)
    title.textColor = r.risk == "risky" ? .systemOrange : .labelColor
    title.lineBreakMode = .byTruncatingMiddle
    title.frame = NSRect(x: 32, y: r.subtitle.isEmpty ? 10 : 24, width: width - 200, height: 18)
    cell.addSubview(title)

    if !r.subtitle.isEmpty {
      let sub = NSTextField(labelWithString: r.subtitle)
      sub.font = .systemFont(ofSize: 11, weight: .regular)
      sub.textColor = .secondaryLabelColor
      sub.lineBreakMode = .byTruncatingMiddle
      sub.frame = NSRect(x: 32, y: 6, width: width - 200, height: 14)
      cell.addSubview(sub)
    }

    let sizeField = NSTextField(labelWithString: AppDelegate.formatBytes(r.size))
    sizeField.font = .monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
    sizeField.alignment = .right
    sizeField.frame = NSRect(x: width - 158, y: r.subtitle.isEmpty ? 10 : 24, width: 90, height: 16)
    cell.addSubview(sizeField)

    if let mod = r.modified {
      let df = DateFormatter()
      df.dateStyle = .medium
      df.timeStyle = .none
      df.locale = Locale.current
      let dateField = NSTextField(labelWithString: df.string(from: mod))
      dateField.font = .systemFont(ofSize: 11, weight: .regular)
      dateField.textColor = .secondaryLabelColor
      dateField.alignment = .right
      dateField.frame = NSRect(x: width - 158, y: 6, width: 90, height: 14)
      cell.addSubview(dateField)
    } else if r.count > 1 {
      let cnt = NSTextField(labelWithString: String(format: L("items"), r.count))
      cnt.font = .systemFont(ofSize: 11, weight: .regular)
      cnt.textColor = .secondaryLabelColor
      cnt.alignment = .right
      cnt.frame = NSRect(x: width - 158, y: 6, width: 90, height: 14)
      cell.addSubview(cnt)
    }

    return cell
  }

  func tableViewSelectionDidChange(_ notification: Notification) {
    let row = table.selectedRow
    guard rows.indices.contains(row) else { return }
    rows[row].selected.toggle()
    table.deselectAll(nil)
    table.reloadData(forRowIndexes: IndexSet(integer: row), columnIndexes: IndexSet(integer: 0))
  }

  @objc private func toggle(_ sender: NSButton) {
    let i = sender.tag
    guard rows.indices.contains(i) else { return }
    rows[i].selected = sender.state == .on
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private var statusItem: NSStatusItem!
  private var busy = false
  private var startAtLoginItem: NSMenuItem!
  private var cleanPanel: CleanPanelController?
  private var metricItems: [NSMenuItem] = []
  private var barTimer: Timer?
  private var metricsBusy = false

  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.accessory)
    statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    if let button = statusItem.button {
      let conf = NSImage.SymbolConfiguration(pointSize: 13, weight: .semibold)
      if let img = NSImage(systemSymbolName: "internaldrive.fill", accessibilityDescription: "macctl")?
        .withSymbolConfiguration(conf) {
        img.isTemplate = true
        button.image = img
        button.imagePosition = .imageLeading
      }
      button.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
      button.toolTip = "macctl"
    }
    rebuildMenu()
    // Warm CPU delta + light bar sample (no Node, no ioreg)
    refreshMetricsAsync(heavy: false, force: true)
    startBarTimer()
    NSWorkspace.shared.notificationCenter.addObserver(
      self,
      selector: #selector(onWake),
      name: NSWorkspace.didWakeNotification,
      object: nil
    )
    // Prefetch portable Node once (if needed) so Quick Clean doesn’t download+prompt together
    DispatchQueue.global(qos: .utility).async {
      _ = Self.ensureEngine()
    }
    // Auto-update from GitHub Releases (silent; relaunches if newer)
    DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
      AutoUpdater.checkInBackground(force: false)
    }
  }

  @objc private func onWake() {
    refreshMetricsAsync(heavy: false, force: true)
    AutoUpdater.checkInBackground(force: false)
  }

  func menuWillOpen(_ menu: NSMenu) {
    applyMetricsToMenu()
    // Menu open: allow heavy GPU/battery once; TTL still avoids spam
    refreshMetricsAsync(heavy: true, force: false)
  }

  /// Slow background refresh for menubar title only — ~2 min, utility QoS.
  private func startBarTimer() {
    barTimer?.invalidate()
    let t = Timer(timeInterval: MetricsSampler.barInterval, repeats: true) { [weak self] _ in
      self?.refreshMetricsAsync(heavy: false, force: false)
    }
    t.tolerance = MetricsSampler.barInterval * 0.25
    RunLoop.main.add(t, forMode: .common)
    barTimer = t
  }

  private func rebuildMenu() {
    let menu = NSMenu()
    menu.delegate = self
    menu.autoenablesItems = false

    // Stats-like live block at top of dropdown
    let header = NSMenuItem(title: L("monHeader"), action: nil, keyEquivalent: "")
    header.isEnabled = false
    menu.addItem(header)

    metricItems = (0..<8).map { _ in
      let mi = NSMenuItem(title: "…", action: nil, keyEquivalent: "")
      mi.isEnabled = false
      menu.addItem(mi)
      return mi
    }
    menu.addItem(.separator())

    // Clean = pick sensitive categories; Quick clean = safe defaults, no confirm
    // Clean… = pick incl. risky (large files / dupes). Quick = safe defaults, no prompt.
    menu.addItem(item(L("clean"), #selector(runCleanFlow), enabled: !busy, symbol: "checklist"))
    menu.addItem(item(L("quickClean"), #selector(runQuickClean), enabled: !busy, symbol: "sparkles"))
    menu.addItem(.separator())
    menu.addItem(item(L("status"), #selector(runStatus), enabled: !busy, symbol: "gauge.with.dots.needle.67percent"))
    menu.addItem(item(L("doctor"), #selector(runDoctor), enabled: !busy, symbol: "stethoscope"))
    menu.addItem(.separator())
    startAtLoginItem = item(L("startAtLogin"), #selector(toggleStartAtLogin), enabled: true, symbol: "power.circle")
    applyStartAtLoginCheckmark()
    menu.addItem(startAtLoginItem)
    menu.addItem(.separator())
    let ver = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
    let verItem = NSMenuItem(title: String(format: L("versionLine"), ver), action: nil, keyEquivalent: "")
    verItem.isEnabled = false
    menu.addItem(verItem)
    menu.addItem(item(L("quit"), #selector(quit), enabled: true, symbol: "xmark.circle"))
    statusItem.menu = menu
    applyMetricsToMenu()
  }

  private func fmt1(_ n: Double) -> String {
    String(format: "%.1f", n)
  }

  private func metricsMenuLines() -> [String] {
    guard let m = MetricsSampler.current else { return ["…"] }
    var lines: [String] = []
    lines.append(String(format: L("monDisk"), MetricsSampler.formatBytes(m.diskFree), fmt1(m.diskUsedPercent)))
    lines.append(String(format: L("monCpu"), fmt1(m.cpuPercent)))
    if let g = m.gpuPercent {
      lines.append(String(format: L("monGpu"), "\(fmt1(g))%"))
    } else {
      lines.append(String(format: L("monGpu"), "n/a"))
    }
    lines.append(String(
      format: L("monRam"),
      fmt1(m.ramPercent),
      "\(MetricsSampler.formatBytes(m.ramUsed)) / \(MetricsSampler.formatBytes(m.ramTotal))"
    ))
    lines.append(String(format: L("monPressure"), L("pressure.\(m.pressure)")))
    lines.append(String(
      format: L("monSwap"),
      "\(MetricsSampler.formatBytes(m.swapUsed)) / \(MetricsSampler.formatBytes(m.swapTotal))"
    ))
    lines.append(String(format: L("monLoad"), "\(fmt1(m.load1))  \(fmt1(m.load5))  \(fmt1(m.load15))"))
    lines.append(String(format: L("monThermal"), m.thermalSummary))
    return lines
  }

  private func applyMetricsToMenu() {
    let lines = metricsMenuLines()
    for (i, mi) in metricItems.enumerated() {
      mi.title = i < lines.count ? lines[i] : " "
      mi.isHidden = i >= max(lines.count, 1)
    }
    // Compact bar: RAM% · disk free (integers — less visual noise, cheaper redraw)
    guard let m = MetricsSampler.current else { return }
    let bar = String(format: " %.0f%% · %@", m.ramPercent, MetricsSampler.formatBytes(m.diskFree))
    statusItem.button?.title = bar
    statusItem.button?.imagePosition = .imageLeading
  }

  /// Native sample only — never spawns Node for monitoring.
  private func refreshMetricsAsync(heavy: Bool, force: Bool) {
    if metricsBusy { return }
    metricsBusy = true
    DispatchQueue.global(qos: .utility).async {
      let first = MetricsSampler.current == nil
      _ = MetricsSampler.sample(force: force, heavy: heavy)
      // One short second tick only on cold start so CPU% has a real delta
      if first {
        Thread.sleep(forTimeInterval: 0.12)
        _ = MetricsSampler.sample(force: true, heavy: false)
      }
      DispatchQueue.main.async {
        self.metricsBusy = false
        self.applyMetricsToMenu()
      }
    }
  }

  private func item(_ title: String, _ sel: Selector, enabled: Bool, symbol: String? = nil) -> NSMenuItem {
    let i = NSMenuItem(title: title, action: sel, keyEquivalent: "")
    i.target = self
    i.isEnabled = enabled
    if let symbol,
       let img = NSImage(systemSymbolName: symbol, accessibilityDescription: title) {
      let conf = NSImage.SymbolConfiguration(pointSize: 13, weight: .medium)
      i.image = img.withSymbolConfiguration(conf) ?? img
      i.image?.isTemplate = true
    }
    return i
  }

  @objc private func quit() { NSApp.terminate(nil) }

  /// Quick clean: native, no `du` (Intel was stalling for minutes), parallel delete.
  @objc private func runQuickClean() {
    setBusy(true)
    // After rebuildMenu — show immediate feedback (setBusy resets the bar title)
    statusItem.button?.title = " " + L("quickRunning")
    statusItem.button?.toolTip = L("quickRunning")
    DispatchQueue.global(qos: .userInitiated).async {
      let r = AppCleaner.runQuickClean()
      let text = AppCleaner.summaryText(r)
      let ok = r.failed == 0 || r.ok > 0 || (r.ok == 0 && r.failed == 0)
      DispatchQueue.main.async {
        self.setBusy(false)
        self.statusItem.button?.toolTip = "macctl"
        if ok {
          self.alert(L("quickDone"), text)
        } else if Self.looksLikePermissionError(text) {
          self.alert(L("cleanFail"), L("fdaHint") + "\n\n" + String(text.suffix(400)))
        } else {
          self.alert(L("cleanFail"), text)
        }
        self.refreshMetricsAsync(heavy: false, force: true)
      }
    }
  }

  // (Clean… is the selective / risky path — see runCleanFlow)

  private static func looksLikePermissionError(_ s: String) -> Bool {
    let t = s.lowercased()
    return t.contains("eacces") || t.contains("eperm") || t.contains("permission")
      || t.contains("operation not permitted") || t.contains("not permitted")
  }

  /// Clean… = safe + risky across user folders. FDA once if folders blocked.
  @objc private func runCleanFlow() {
    setBusy(true)
    statusItem.button?.title = " " + L("scanning")
    // Probe on main so system Files & Folders sheets attach to the app
    let foldersOK = AppCleaner.userFoldersAccessible
    DispatchQueue.global(qos: .userInitiated).async {
      let rows = AppCleaner.scanForCleanPanel()
      DispatchQueue.main.async {
        self.setBusy(false)
        if !foldersOK {
          self.offerFullDiskAccessOnce()
        }
        guard !rows.isEmpty else {
          self.alert(L("scanDone"), L("nothing"))
          return
        }
        self.cleanPanel = CleanPanelController(
          rows: rows,
          onConfirm: { [weak self] ids in self?.confirmAndClean(ids: ids, rows: rows) },
          onCancel: { [weak self] in self?.cleanPanel = nil }
        )
        self.cleanPanel?.show()
      }
    }
  }

  private static let fdaPromptKey = "macctl.fdaPrompted.v1"

  /// One alert ever (UserDefaults — survives relaunch). Opens system Full Disk Access.
  private func offerFullDiskAccessOnce() {
    guard !UserDefaults.standard.bool(forKey: Self.fdaPromptKey) else { return }
    UserDefaults.standard.set(true, forKey: Self.fdaPromptKey)
    let a = NSAlert()
    a.messageText = L("fdaTitle")
    a.informativeText = L("fdaHint")
    a.alertStyle = .informational
    a.addButton(withTitle: L("fdaOpen"))
    a.addButton(withTitle: L("cancel"))
    NSApp.activate(ignoringOtherApps: true)
    if a.runModal() == .alertFirstButtonReturn {
      if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles") {
        NSWorkspace.shared.open(url)
      }
    }
  }

  private func confirmAndClean(ids: [String], rows: [CatRow]) {
    cleanPanel = nil
    guard !ids.isEmpty else { return }
    let selected = rows.filter { ids.contains($0.id) }
    let size = selected.reduce(Int64(0)) { $0 + $1.size }
    let riskyCount = selected.filter { $0.risk == "risky" }.count
    let a = NSAlert()
    a.messageText = L("confirm")
    var detail = String(format: L("confirmDetail"), ids.count, Self.formatBytes(size))
    if riskyCount > 0 {
      detail += "\n\n" + String(format: L("confirmRisky"), riskyCount)
    }
    a.informativeText = detail
    a.alertStyle = .warning
    a.addButton(withTitle: L("delete"))
    a.addButton(withTitle: L("cancel"))
    NSApp.activate(ignoringOtherApps: true)
    guard a.runModal() == .alertFirstButtonReturn else { return }

    setBusy(true)
    DispatchQueue.global(qos: .userInitiated).async {
      let items = AppCleaner.items(forSelection: ids, rows: rows)
      let outcome: (ok: Bool, text: String) = {
        if items.isEmpty { return (true, L("nothing")) }
        let r = AppCleaner.delete(items, parallel: true)
        return (r.failed == 0 || r.ok > 0, AppCleaner.summaryText(r))
      }()
      DispatchQueue.main.async {
        self.setBusy(false)
        if outcome.ok {
          self.alert(L("done"), outcome.text)
        } else if Self.looksLikePermissionError(outcome.text) {
          self.alert(L("cleanFail"), L("fdaHint") + "\n\n" + String(outcome.text.suffix(400)))
        } else {
          self.alert(L("cleanFail"), outcome.text)
        }
        self.refreshMetricsAsync(heavy: false, force: true)
      }
    }
  }

  @objc private func runStatus() {
    setBusy(true)
    DispatchQueue.global(qos: .userInitiated).async {
      let r = Self.runMacctl(["status"])
      DispatchQueue.main.async {
        self.setBusy(false)
        self.alert(L("status"), r.ok ? String(r.stdout.prefix(1200)) : r.stderr)
      }
    }
  }

  @objc private func runDoctor() {
    let r = Self.runMacctl(["doctor"])
    alert(L("doctor"), r.ok ? r.stdout : r.stderr)
  }

  // MARK: - Start at Login (SMAppService → System Settings Login Items)

  @objc private func toggleStartAtLogin() {
    if isStartAtLoginWanted() {
      disableStartAtLogin()
    } else {
      enableStartAtLogin()
    }
    rebuildMenu()
  }

  /// Checked when SMAppService is on/pending, or LaunchAgent fallback is installed.
  private func isStartAtLoginWanted() -> Bool {
    if #available(macOS 13.0, *) {
      let s = SMAppService.mainApp.status
      if s == .enabled || s == .requiresApproval { return true }
    }
    return FileManager.default.fileExists(atPath: launchAgentPath)
  }

  /// True when login launch is actually armed.
  private func isStartAtLoginEnabled() -> Bool {
    if #available(macOS 13.0, *) {
      if SMAppService.mainApp.status == .enabled { return true }
    }
    return FileManager.default.fileExists(atPath: launchAgentPath)
  }

  private func applyStartAtLoginCheckmark() {
    if #available(macOS 13.0, *) {
      switch SMAppService.mainApp.status {
      case .enabled:
        startAtLoginItem.state = .on
        return
      case .requiresApproval:
        startAtLoginItem.state = .mixed
        return
      default:
        break
      }
    }
    startAtLoginItem.state = FileManager.default.fileExists(atPath: launchAgentPath) ? .on : .off
  }

  private func enableStartAtLogin() {
    let appPath = Bundle.main.bundlePath
    guard appPath.hasSuffix(".app") else {
      alert(L("error"), L("appPath"))
      return
    }
    // Warn if not under Applications (either /Applications or ~/Applications)
    if !appPath.contains("/Applications/") {
      alert(L("error"), L("loginMoveToApps") + "\n\n" + appPath)
      return
    }

    // 1) Try official Login Item API (needs proper signing; often .notFound for ad-hoc builds)
    if #available(macOS 13.0, *) {
      do {
        try SMAppService.mainApp.register()
      } catch {
        // fall through — may already be registered or unsupported for this binary
      }
      switch SMAppService.mainApp.status {
      case .enabled:
        removeLegacyLaunchAgent()
        alert(L("loginOk"), L("loginEnabled"))
        return
      case .requiresApproval:
        removeLegacyLaunchAgent()
        SMAppService.openSystemSettingsLoginItems()
        alert(L("loginOk"), L("loginNeedsApproval"))
        return
      case .notFound, .notRegistered:
        // Ad-hoc / Intel unsigned builds hit this even from Applications — use LaunchAgent
        break
      @unknown default:
        break
      }
    }

    // 2) Reliable fallback for universal ad-hoc apps (Intel + Apple Silicon)
    enableLaunchAgent(appPath: appPath)
    alert(L("loginOk"), L("loginLegacy"))
  }

  private func disableStartAtLogin() {
    if #available(macOS 13.0, *) {
      do { try SMAppService.mainApp.unregister() } catch {}
    }
    removeLegacyLaunchAgent()
  }

  private func enableLaunchAgent(appPath: String) {
    writeLaunchAgent(appPath: appPath)
    let uid = getuid()
    _ = Self.run("/bin/launchctl", ["bootout", "gui/\(uid)/\(launchAgentLabel)"])
    // modern load
    let boot = Self.run("/bin/launchctl", ["bootstrap", "gui/\(uid)", launchAgentPath])
    if !boot.ok {
      _ = Self.run("/bin/launchctl", ["load", "-w", launchAgentPath])
    }
  }

  private func removeLegacyLaunchAgent() {
    let uid = getuid()
    _ = Self.run("/bin/launchctl", ["bootout", "gui/\(uid)/\(launchAgentLabel)"])
    _ = Self.run("/bin/launchctl", ["unload", "-w", launchAgentPath])
    try? FileManager.default.removeItem(atPath: launchAgentPath)
  }

  private func writeLaunchAgent(appPath: String) {
    // Use absolute .app path with `open -a` — works for /Applications and ~/Applications
    let plist: [String: Any] = [
      "Label": launchAgentLabel,
      "ProgramArguments": ["/usr/bin/open", "-a", appPath],
      "RunAtLoad": true,
      "LimitLoadToSessionType": "Aqua",
    ]
    let url = URL(fileURLWithPath: launchAgentPath)
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let data = try? PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
    try? data?.write(to: url)
  }

  // MARK: - UI helpers

  private func setBusy(_ on: Bool) {
    busy = on
    statusItem.button?.toolTip = on ? L("working") : "macctl"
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

  // MARK: - macctl process

  private struct ScanSummary {
    var totalBytes: Int64
    var totalItems: Int
    var rows: [CatRow]
  }

  private struct ProcResult {
    var ok: Bool
    var stdout: String
    var stderr: String
  }

  private static func parseScan(_ r: ProcResult) -> ScanSummary? {
    guard r.ok, let data = r.stdout.data(using: .utf8),
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
    let totalBytes = (json["totalBytes"] as? NSNumber)?.int64Value ?? 0
    let totalItems = (json["totalItems"] as? NSNumber)?.intValue ?? 0
    var rows: [CatRow] = []
    if let cats = json["categories"] as? [[String: Any]] {
      for c in cats {
        let id = c["id"] as? String ?? ""
        let risk = c["risk"] as? String ?? "moderate"
        guard !id.isEmpty else { continue }
        rows.append(CatRow(
          id: id,
          name: c["name"] as? String ?? id,
          group: c["group"] as? String ?? "",
          risk: risk,
          count: (c["count"] as? NSNumber)?.intValue ?? 0,
          size: (c["size"] as? NSNumber)?.int64Value ?? 0,
          selected: risk != "risky"
        ))
      }
    }
    return ScanSummary(totalBytes: totalBytes, totalItems: totalItems, rows: rows)
  }

  /// GUI apps get a tiny PATH — never rely on `env node` shebang alone.
  private static func enrichedPath() -> String {
    let home = NSHomeDirectory()
    let extras = [
      "\(home)/.macctl/runtime/bin",
      "\(home)/.macctl/bin",
      "\(home)/.local/bin",
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      "/usr/sbin",
      "/sbin",
    ]
    let existing = ProcessInfo.processInfo.environment["PATH"] ?? ""
    return (extras + [existing]).joined(separator: ":")
  }

  private static func isExec(_ path: String) -> Bool {
    FileManager.default.isExecutableFile(atPath: path)
  }

  private static func fileExists(_ path: String) -> Bool {
    FileManager.default.fileExists(atPath: path)
  }

  /// Slim zip ships `cli.cjs` only; Node is system / Application Support (download once).
  private static func bundledEntry() -> String? {
    guard let res = Bundle.main.resourceURL else { return nil }
    let cjs = res.appendingPathComponent("macctl/cli.cjs").path
    if fileExists(cjs) { return cjs }
    let mjs = res.appendingPathComponent("macctl/dist/index.mjs").path
    return fileExists(mjs) ? mjs : nil
  }

  private static func resolveNode() -> String? {
    EngineBootstrap.existingNode()
  }

  /// Ensures Node exists (may download ~25MB once for this Mac’s arch). Off main thread.
  @discardableResult
  private static func ensureEngine() -> ProcResult? {
    if EngineBootstrap.existingNode() != nil { return nil }
    do {
      _ = try EngineBootstrap.ensureNode()
      return nil
    } catch {
      return ProcResult(ok: false, stdout: "", stderr: L("engineDownloadFail"))
    }
  }

  private static func resolveEntryMjs() -> String? {
    if let e = bundledEntry() { return e }
    let home = NSHomeDirectory()
    if let pinned = try? String(contentsOfFile: "\(home)/.macctl/entry-mjs", encoding: .utf8) {
      let p = pinned.trimmingCharacters(in: .whitespacesAndNewlines)
      if fileExists(p) { return p }
    }
    let candidates = [
      "\(home)/.macctl/app/dist/index.mjs",
      "/opt/homebrew/lib/node_modules/macctl/dist/index.mjs",
      "/usr/local/lib/node_modules/macctl/dist/index.mjs",
      "\(home)/.npm-global/lib/node_modules/macctl/dist/index.mjs",
    ]
    for c in candidates where fileExists(c) { return c }
    let which = runRaw("/bin/zsh", ["-lc", "command -v macctl"], path: enrichedPath())
    var path = which.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
    if which.ok, !path.isEmpty {
      if let real = try? FileManager.default.destinationOfSymbolicLink(atPath: path) {
        path = (real as NSString).isAbsolutePath
          ? real
          : ((path as NSString).deletingLastPathComponent as NSString).appendingPathComponent(real)
      }
      if path.hasSuffix("index.mjs"), fileExists(path) { return path }
      let nearby = (path as NSString).deletingLastPathComponent + "/../lib/node_modules/macctl/dist/index.mjs"
      let normalized = URL(fileURLWithPath: nearby).standardizedFileURL.path
      if fileExists(normalized) { return normalized }
    }
    return nil
  }

  private static func resolveMacctl() -> String? {
    let home = NSHomeDirectory()
    // Prefer install.sh pinned wrapper (absolute node inside)
    let candidates = [
      "\(home)/.macctl/bin/macctl",
      "\(home)/.local/bin/macctl",
      "/opt/homebrew/bin/macctl",
      "/usr/local/bin/macctl",
    ]
    for c in candidates where isExec(c) { return c }
    let r = runRaw("/bin/zsh", ["-lc", "command -v macctl"], path: enrichedPath())
    let path = r.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
    return (r.ok && !path.isEmpty) ? path : nil
  }

  private static func runMacctl(_ args: [String]) -> ProcResult {
    // Slim app: bundled cli.cjs + Node (system or one-time download). No fat dual-arch Node in zip.
    if let fail = ensureEngine() { return fail }
    if let node = resolveNode(), let entry = resolveEntryMjs() {
      let r = runRaw(node, [entry] + args, path: enrichedPath())
      if r.ok || !isNodeEnvError(r) { return r }
    }
    guard let bin = resolveMacctl() else {
      return ProcResult(ok: false, stdout: "", stderr: L("appCorrupt"))
    }
    let r = runRaw(bin, args, path: enrichedPath())
    if !r.ok, isNodeEnvError(r) {
      return ProcResult(ok: false, stdout: r.stdout, stderr: L("cliNodeMissing"))
    }
    return r
  }

  private static func isNodeEnvError(_ r: ProcResult) -> Bool {
    let s = (r.stderr + "\n" + r.stdout).lowercased()
    return s.contains("env: node")
      || s.contains("node: no such file")
      || s.contains("no such file or directory") && s.contains("node")
  }

  private static func run(_ launchPath: String, _ args: [String]) -> ProcResult {
    runRaw(launchPath, args, path: enrichedPath())
  }

  private static func runRaw(_ launchPath: String, _ args: [String], path: String) -> ProcResult {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: launchPath)
    p.arguments = args
    let out = Pipe()
    let err = Pipe()
    p.standardOutput = out
    p.standardError = err
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = path
    env["MACCTL_LANG"] = L10n.code == "zh" ? "zh" : L10n.code
    // Avoid interactive prompts hanging the menu bar helper
    env["CI"] = "1"
    p.environment = env
    do {
      try p.run()
      p.waitUntilExit()
    } catch {
      return ProcResult(ok: false, stdout: "", stderr: error.localizedDescription)
    }
    let stdout = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
    var stderr = String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
    let status = p.terminationStatus
    // 137 = SIGKILL — common when stripped/broken Node signature on Apple Silicon
    if status != 0, stdout.isEmpty, stderr.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      if status == 137 || p.terminationReason == .uncaughtSignal {
        stderr = L("engineKilled")
      } else {
        stderr = String(format: L("engineExit"), status)
      }
    }
    return ProcResult(ok: status == 0, stdout: stdout, stderr: stderr)
  }

  static func formatBytes(_ n: Int64) -> String {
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
