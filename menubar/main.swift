import AppKit
import Darwin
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
  /// Duplicate cluster; members of one cluster are listed together.
  var clusterId: String = ""
  /// Kept copy in a duplicate cluster — shown for comparison, never deleted.
  var keepCopy: Bool = false
  /// Other file in the cluster to compare against.
  var peerPath: String = ""
  /// Single-file target when id is `path:…`
  var filePath: String? {
    if id.hasPrefix("path:") { return String(id.dropFirst(5)) }
    return nil
  }
}

final class CleanPanelController: NSObject, NSTableViewDataSource, NSTableViewDelegate {
  private var rows: [CatRow]
  /// Risky groups start collapsed — click header to expand and pick files.
  private var expanded: Set<String> = ["safe"]
  private var keepDuplicates: DuplicateKeepPolicy = .older
  private var window: NSWindow!
  private var table: NSTableView!
  private var cachedLines: [Line]?
  private let onConfirm: ([String]) -> Void
  private let onCancel: () -> Void
  private static let dayFormatter: DateFormatter = {
    let df = DateFormatter()
    df.dateStyle = .medium
    df.timeStyle = .none
    df.locale = Locale.current
    return df
  }()

  var snapshotRows: [CatRow] { rows }

  private enum Line {
    case header(group: String, title: String, count: Int, size: Int64, risky: Bool)
    case cluster(title: String, count: Int, size: Int64)
    case item(rowIndex: Int)
  }

  /// Preferred order for risky groups; any other risky `group` is appended automatically.
  private static var riskyOrder: [String] { AppCleaner.riskyOrder }

  init(rows: [CatRow], onConfirm: @escaping ([String]) -> Void, onCancel: @escaping () -> Void) {
    self.rows = rows
    self.onConfirm = onConfirm
    self.onCancel = onCancel
    super.init()
    // Ollama / other opt-in groups start expanded so they’re visible
    if rows.contains(where: { $0.group == "ml-models" }) {
      expanded.insert("ml-models")
    }
    // Duplicate results are the whole point of that scan — open the groups immediately.
    if rows.contains(where: { $0.group == "duplicates" }) {
      expanded.insert("duplicates")
    }
    build()
  }

  func show() {
    NSApp.activate(ignoringOtherApps: true)
    window.makeKeyAndOrderFront(nil)
  }

  func dismiss() {
    window.orderOut(nil)
    window.close()
  }

  private func riskyGroupsInOrder() -> [String] {
    var seen = Set<String>()
    var out: [String] = []
    for g in Self.riskyOrder {
      if rows.contains(where: { $0.group == g && $0.risk == "risky" }) {
        out.append(g)
        seen.insert(g)
      }
    }
    let extras = Set(rows.filter { $0.risk == "risky" }.map(\.group))
      .subtracting(seen)
      .subtracting(["safe"])
      .sorted()
    return out + extras
  }

  private func invalidateLines() {
    cachedLines = nil
  }

  private func lines() -> [Line] {
    if let cachedLines { return cachedLines }
    var out: [Line] = []
    let safeIdx = rows.indices.filter { rows[$0].risk != "risky" }
    if !safeIdx.isEmpty {
      let size = safeIdx.reduce(Int64(0)) { $0 + rows[$1].size }
      out.append(.header(group: "safe", title: L("group.safe"), count: safeIdx.count, size: size, risky: false))
      if expanded.contains("safe") {
        for i in safeIdx { out.append(.item(rowIndex: i)) }
      }
    }
    for group in riskyGroupsInOrder() {
      let idx = rows.indices.filter { rows[$0].group == group }
      guard !idx.isEmpty else { continue }
      let size = idx.reduce(Int64(0)) { $0 + rows[$1].size }
      let title = AppCleaner.categoryTitle(group)
      out.append(.header(group: group, title: title, count: idx.count, size: size, risky: true))
      if expanded.contains(group) {
        if group == "duplicates" {
          var lastCluster = ""
          for i in idx {
            let cid = rows[i].clusterId
            if !cid.isEmpty, cid != lastCluster {
              let members = idx.filter { rows[$0].clusterId == cid }
              let csize = members.reduce(Int64(0)) { $0 + rows[$1].size }
              let title = rows[i].clusterId
              out.append(.cluster(title: title, count: members.count, size: csize))
              lastCluster = cid
            }
            out.append(.item(rowIndex: i))
          }
        } else {
          for i in idx { out.append(.item(rowIndex: i)) }
        }
      }
    }
    cachedLines = out
    return out
  }

  private func build() {
    let width: CGFloat = 640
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
    table.rowHeight = 40
    table.backgroundColor = .clear
    table.usesAlternatingRowBackgroundColors = false
    table.selectionHighlightStyle = .none
    table.allowsMultipleSelection = false
    table.allowsEmptySelection = true
    table.dataSource = self
    table.delegate = self
    table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
    table.intercellSpacing = NSSize(width: 0, height: 1)
    if #available(macOS 11.0, *) {
      table.style = .plain
    }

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

  /// Segment on duplicates header: 0 = delete newer (keep older), 1 = delete older (keep newer).
  /// Choosing it rebuilds the list and selects all duplicate delete-candidates (that IS the “select all”).
  @objc private func duplicateDeletePolicy(_ sender: NSSegmentedControl) {
    let policy: DuplicateKeepPolicy = sender.selectedSegment == 1 ? .newer : .older
    applyDuplicateDeletePolicy(policy)
  }

  private func applyDuplicateDeletePolicy(_ policy: DuplicateKeepPolicy) {
    keepDuplicates = policy
    let otherSel = Dictionary(uniqueKeysWithValues: rows.filter { $0.group != "duplicates" }.map { ($0.id, $0.selected) })
    var rebuilt = AppCleaner.rebuildPanelRows(keepDuplicates: policy)
    for i in rebuilt.indices {
      if rebuilt[i].group == "duplicates" {
        rebuilt[i].selected = !rebuilt[i].keepCopy
      } else if let on = otherSel[rebuilt[i].id] {
        rebuilt[i].selected = on
      }
    }
    rows = rebuilt
    expanded.insert("duplicates")
    invalidateLines()
    table.reloadData()
  }

  @objc private func selectSafe() {
    for i in rows.indices {
      rows[i].selected = AppCleaner.isDefaultSelected(id: rows[i].id, risk: rows[i].risk)
    }
    invalidateLines()
    table.reloadData()
  }

  @objc private func selectAllItems() {
    for i in rows.indices { rows[i].selected = !rows[i].keepCopy }
    for g in Self.riskyOrder { expanded.insert(g) }
    invalidateLines()
    table.reloadData()
  }

  @objc private func selectNone() {
    for i in rows.indices { rows[i].selected = false }
    invalidateLines()
    table.reloadData()
  }

  @objc private func cancelTap() {
    dismiss()
    onCancel()
  }

  @objc private func okTap() {
    let ids = rows.filter { $0.selected && !$0.keepCopy }.map(\.id)
    // A silent return left the panel open, so Delete looked like it did nothing.
    guard !ids.isEmpty else {
      let a = NSAlert()
      a.messageText = L("nothingSelected")
      a.alertStyle = .informational
      a.addButton(withTitle: "OK")
      a.runModal()
      return
    }
    dismiss()
    onConfirm(ids)
  }

  func numberOfRows(in tableView: NSTableView) -> Int { lines().count }

  func tableView(_ tableView: NSTableView, heightOfRow row: Int) -> CGFloat {
    switch lines()[row] {
    case .header(let group, _, _, _, _):
      return group == "duplicates" ? 40 : 36
    case .cluster:
      return 28
    case .item(let i):
      if rows[i].group == "duplicates" { return 58 }
      return rows[i].subtitle.isEmpty ? 36 : 46
    }
  }

  func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
    let width = max(tableView.bounds.width, tableColumn?.width ?? 560)
    let line = lines()[row]
    switch line {
    case .header(let group, let title, let count, let size, let risky):
      return headerCell(group: group, title: title, count: count, size: size, risky: risky, width: width)
    case .cluster(let title, let count, let size):
      return clusterCell(title: title, count: count, size: size, width: width)
    case .item(let idx):
      return itemCell(rowIndex: idx, width: width)
    }
  }

  private func headerCell(group: String, title: String, count: Int, size: Int64, risky: Bool, width: CGFloat) -> NSView {
    let headerH: CGFloat = group == "duplicates" ? 40 : 36
    let cell = NSTableCellView(frame: NSRect(x: 0, y: 0, width: width, height: headerH))
    cell.wantsLayer = true
    cell.layer?.backgroundColor = NSColor.controlAccentColor.withAlphaComponent(risky ? 0.08 : 0.06).cgColor
    cell.layer?.cornerRadius = 6

    let open = expanded.contains(group)
    let chevron = NSButton(frame: NSRect(x: 6, y: (headerH - 22) / 2, width: 22, height: 22))
    chevron.bezelStyle = .inline
    chevron.isBordered = false
    chevron.image = NSImage(
      systemSymbolName: open ? "chevron.down" : "chevron.right",
      accessibilityDescription: nil
    )
    chevron.target = self
    chevron.action = #selector(toggleExpand(_:))
    chevron.identifier = NSUserInterfaceItemIdentifier(group)
    cell.addSubview(chevron)

    let selectedInGroup: [Int]
    if group == "safe" {
      // Exclude opt-in (finder): header “safe” matches default Clean selection
      selectedInGroup = rows.indices.filter {
        AppCleaner.isDefaultSelected(id: rows[$0].id, risk: rows[$0].risk)
      }
    } else if group == "duplicates" {
      selectedInGroup = rows.indices.filter { rows[$0].group == group && !rows[$0].keepCopy }
    } else {
      selectedInGroup = rows.indices.filter { rows[$0].group == group }
    }
    let allOn = !selectedInGroup.isEmpty && selectedInGroup.allSatisfy { rows[$0].selected }
    let someOn = selectedInGroup.contains { rows[$0].selected }
    let check = NSButton(checkboxWithTitle: "", target: self, action: #selector(toggleGroup(_:)))
    check.allowsMixedState = true
    if allOn { check.state = .on }
    else if someOn { check.state = .mixed }
    else { check.state = .off }
    check.identifier = NSUserInterfaceItemIdentifier(group)
    check.frame = NSRect(x: 30, y: (headerH - 20) / 2, width: 20, height: 20)
    cell.addSubview(check)

    // Duplicates only: wide Delete newer/older (that selects deletes). Others: checkbox is enough — no Select all.
    let segW: CGFloat = group == "duplicates" ? 210 : 0
    let sizeW: CGFloat = 88
    let label = NSTextField(labelWithString: "\(title)  ·  \(String(format: L("items"), count))")
    label.font = .systemFont(ofSize: 13, weight: .semibold)
    label.textColor = risky ? .systemOrange : .labelColor
    label.lineBreakMode = .byTruncatingTail
    let labelW = max(80, width - 54 - 12 - (segW > 0 ? segW + 8 : 0) - sizeW - 8)
    label.frame = NSRect(x: 54, y: (headerH - 18) / 2, width: labelW, height: 18)
    cell.addSubview(label)

    if group == "duplicates" {
      let seg = NSSegmentedControl(
        labels: [L("dup.deleteNewerBtn"), L("dup.deleteOlderBtn")],
        trackingMode: .selectOne,
        target: self,
        action: #selector(duplicateDeletePolicy(_:))
      )
      seg.segmentStyle = .rounded
      seg.controlSize = .regular
      seg.font = .systemFont(ofSize: 12, weight: .medium)
      seg.selectedSegment = keepDuplicates == .older ? 0 : 1
      // Equal wide segments so labels aren’t clipped
      seg.setWidth(102, forSegment: 0)
      seg.setWidth(102, forSegment: 1)
      seg.frame = NSRect(x: width - sizeW - 8 - segW, y: (headerH - 28) / 2, width: segW, height: 28)
      cell.addSubview(seg)
    }

    let sizeField = NSTextField(labelWithString: AppDelegate.formatBytes(size))
    sizeField.font = .monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
    sizeField.alignment = .right
    sizeField.frame = NSRect(x: width - sizeW - 4, y: (headerH - 18) / 2, width: sizeW, height: 18)
    cell.addSubview(sizeField)

    let hit = NSButton(frame: NSRect(x: 54, y: 0, width: labelW, height: headerH))
    hit.isBordered = false
    hit.title = ""
    hit.identifier = NSUserInterfaceItemIdentifier(group)
    hit.target = self
    hit.action = #selector(toggleExpand(_:))
    cell.addSubview(hit)

    return cell
  }

  private func clusterCell(title: String, count: Int, size: Int64, width: CGFloat) -> NSView {
    let cell = NSTableCellView(frame: NSRect(x: 0, y: 0, width: width, height: 28))
    let label = NSTextField(labelWithString: "\(title)  ·  \(count)  ·  \(AppDelegate.formatBytes(size))")
    label.font = .systemFont(ofSize: 12, weight: .semibold)
    label.textColor = .secondaryLabelColor
    label.lineBreakMode = .byTruncatingMiddle
    label.frame = NSRect(x: 36, y: 5, width: width - 150, height: 18)
    cell.addSubview(label)
    return cell
  }

  private func itemCell(rowIndex: Int, width: CGFloat) -> NSView {
    let r = rows[rowIndex]
    let dup = r.group == "duplicates"
    let cell = NSTableCellView(frame: NSRect(x: 0, y: 0, width: width, height: dup ? 58 : 46))
    let indent: CGFloat = 28

    let check = NSButton(checkboxWithTitle: "", target: self, action: #selector(toggleItem(_:)))
    check.state = r.selected ? .on : .off
    check.tag = rowIndex
    check.isEnabled = !r.keepCopy
    check.frame = NSRect(x: indent + 6, y: dup ? 18 : 12, width: 20, height: 20)
    cell.addSubview(check)

    var textX = indent + 30
    if dup, let path = r.filePath, let img = AppCleaner.listPreview(path: path) {
      let thumb = NSImageView(frame: NSRect(x: textX, y: 8, width: 42, height: 42))
      thumb.image = img
      thumb.imageScaling = .scaleProportionallyUpOrDown
      cell.addSubview(thumb)
      textX += 48
    }

    let title = NSTextField(labelWithString: r.name)
    title.font = .systemFont(ofSize: 13, weight: .medium)
    title.textColor = r.keepCopy ? .secondaryLabelColor : (r.risk == "risky" ? .systemOrange : .labelColor)
    title.lineBreakMode = .byTruncatingMiddle
    let titleY: CGFloat = dup ? 30 : (r.subtitle.isEmpty ? 12 : 22)
    title.frame = NSRect(x: textX, y: titleY, width: width - textX - (dup ? 210 : 160), height: 18)
    cell.addSubview(title)

    if dup, !r.peerPath.isEmpty {
      let cmp = NSButton(title: L("dup.compare"), target: self, action: #selector(compareDuplicate(_:)))
      cmp.bezelStyle = .rounded
      cmp.controlSize = .small
      cmp.tag = rowIndex
      cmp.frame = NSRect(x: width - 168, y: 16, width: 52, height: 24)
      cell.addSubview(cmp)
    }

    if !r.subtitle.isEmpty {
      let sub = NSTextField(labelWithString: r.subtitle)
      sub.font = .systemFont(ofSize: 11, weight: .regular)
      sub.textColor = .secondaryLabelColor
      sub.lineBreakMode = .byTruncatingMiddle
      sub.frame = NSRect(x: textX, y: dup ? 10 : 5, width: width - textX - (dup ? 180 : 160), height: 14)
      cell.addSubview(sub)
    }

    let sizeField = NSTextField(labelWithString: AppDelegate.formatBytes(r.size))
    sizeField.font = .monospacedDigitSystemFont(ofSize: 12, weight: .semibold)
    sizeField.alignment = .right
    sizeField.frame = NSRect(x: width - 110, y: dup ? 30 : (r.subtitle.isEmpty ? 12 : 22), width: 96, height: 16)
    cell.addSubview(sizeField)

    if let mod = r.modified {
      let dateField = NSTextField(labelWithString: Self.dayFormatter.string(from: mod))
      dateField.font = .systemFont(ofSize: 11, weight: .regular)
      dateField.textColor = .secondaryLabelColor
      dateField.alignment = .right
      dateField.frame = NSRect(x: width - 110, y: dup ? 10 : 5, width: 96, height: 14)
      cell.addSubview(dateField)
    }

    return cell
  }

  @objc private func toggleExpand(_ sender: NSButton) {
    let group = sender.identifier?.rawValue ?? ""
    guard !group.isEmpty else { return }
    if expanded.contains(group) { expanded.remove(group) }
    else { expanded.insert(group) }
    invalidateLines()
    table.reloadData()
  }

  @objc private func toggleGroup(_ sender: NSButton) {
    let group = sender.identifier?.rawValue ?? ""
    let indices: [Int]
    if group == "safe" {
      indices = rows.indices.filter {
        AppCleaner.isDefaultSelected(id: rows[$0].id, risk: rows[$0].risk)
      }
    } else {
      indices = rows.indices.filter { rows[$0].group == group && !rows[$0].keepCopy }
    }
    let turnOn = sender.state != .on // after click, state already flipped by AppKit sometimes
    let shouldSelect = !indices.allSatisfy { rows[$0].selected }
    let wasExpanded = expanded.contains(group)
    for i in indices { rows[i].selected = shouldSelect }
    if shouldSelect { expanded.insert(group) }
    // Reloading during the click recreates the checkbox under the mouse, so the click lands again and the box snaps back.
    if expanded.contains(group) != wasExpanded {
      invalidateLines()
      table.reloadData()
    } else {
      syncVisibleChecks()
    }
    _ = turnOn
  }

  @objc private func toggleItem(_ sender: NSButton) {
    let i = sender.tag
    guard rows.indices.contains(i) else { return }
    guard !rows[i].keepCopy else {
      sender.state = .off
      return
    }
    rows[i].selected = sender.state == .on
    sender.state = rows[i].selected ? .on : .off
    // Do not reload rows here. A reload during the click makes the checkbox flash and refuse to stay changed.
    syncHeaderChecks()
  }

  private func syncHeaderChecks() {
    let snapshot = lines()
    for (row, line) in snapshot.enumerated() {
      guard case .header(let group, _, _, _, _) = line else { continue }
      guard let cell = table.view(atColumn: 0, row: row, makeIfNecessary: false) else { continue }
      guard let check = cell.subviews.compactMap({ $0 as? NSButton }).first(where: {
        $0.action == #selector(toggleGroup(_:))
      }) else { continue }
      let selectedInGroup: [Int]
      if group == "safe" {
        selectedInGroup = rows.indices.filter {
          AppCleaner.isDefaultSelected(id: rows[$0].id, risk: rows[$0].risk)
        }
      } else if group == "duplicates" {
        selectedInGroup = rows.indices.filter { rows[$0].group == group && !rows[$0].keepCopy }
      } else {
        selectedInGroup = rows.indices.filter { rows[$0].group == group }
      }
      let allOn = !selectedInGroup.isEmpty && selectedInGroup.allSatisfy { rows[$0].selected }
      let someOn = selectedInGroup.contains { rows[$0].selected }
      if allOn { check.state = .on }
      else if someOn { check.state = .mixed }
      else { check.state = .off }
    }
  }

  private func syncVisibleChecks() {
    let snapshot = lines()
    let visible = table.rows(in: table.visibleRect)
    guard visible.length > 0 else {
      syncHeaderChecks()
      return
    }
    for row in visible.location..<(visible.location + visible.length) {
      guard snapshot.indices.contains(row) else { continue }
      guard case .item(let idx) = snapshot[row] else { continue }
      guard let cell = table.view(atColumn: 0, row: row, makeIfNecessary: false) else { continue }
      guard let check = cell.subviews.compactMap({ $0 as? NSButton }).first(where: {
        $0.action == #selector(toggleItem(_:))
      }) else { continue }
      check.state = rows[idx].selected ? .on : .off
    }
    syncHeaderChecks()
  }

  @objc private func compareDuplicate(_ sender: NSButton) {
    let i = sender.tag
    guard rows.indices.contains(i), let path = rows[i].filePath else { return }
    let peer = rows[i].peerPath
    DuplicateCompare.show(left: path, right: peer.isEmpty ? path : peer)
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private var statusItem: NSStatusItem!
  private var busy = false
  /// Bumps on each setBusy(true); stale timeouts must not clear a newer job.
  private var busyGeneration = 0
  private var startAtLoginItem: NSMenuItem!
  private var chromeLimitItem: NSMenuItem!
  private var cleanPanel: CleanPanelController?
  private var scrollAlertCloser: ScrollAlertCloser?
  private var metricItems: [NSMenuItem] = []
  private var barTimer: Timer?
  private var metricsBusy = false
  /// While the status menu is tracking, never rebuild or rewrite the bar title.
  private var menuIsOpen = false
  /// Menu → Quit: do not auto-relaunch. System Settings FDA “Quit & Reopen” will.
  private var userRequestedQuit = false
  private var systemShuttingDown = false

  func applicationDidFinishLaunching(_ notification: Notification) {
    ChromeMemoryLimit.registerDefaults()
    NSApp.setActivationPolicy(.accessory)
    // We are up — cancel any pending one-shot relaunch agent; do NOT clear
    // expect-relaunch here (Settings may kill us again mid-Quit&Reopen).
    Self.unloadFdaRelaunchAgent()
    Self.clearSkipRelaunch()
    Self.appendRelaunchLog("didFinishLaunching pid=\(ProcessInfo.processInfo.processIdentifier)")
    // Paint the status item first — Quit & Reopen must feel instant.
    ensureStatusItem()
    statusItem.button?.title = " …"
    rebuildMenu()
    refreshMetricsAsync(heavy: false, force: true)
    startBarTimer()
    NSWorkspace.shared.notificationCenter.addObserver(
      self,
      selector: #selector(onWake),
      name: NSWorkspace.didWakeNotification,
      object: nil
    )
    NSWorkspace.shared.notificationCenter.addObserver(
      self,
      selector: #selector(onWillPowerOff),
      name: NSWorkspace.willPowerOffNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(onSoftReclaim),
      name: .macctlDidSoftReclaimMemory,
      object: nil
    )
    // Defer everything else so FDA relaunch isn’t blocked by Node/Chrome/network.
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 1.5) {
      _ = Self.ensureEngine()
      ChromeMemoryLimit.applyOnLaunchIfEnabled()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) {
      MemoryReclaimWatcher.start()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
      AutoUpdater.checkInBackground(force: false)
    }
  }

  @objc private func onWake() {
    refreshMetricsAsync(heavy: false, force: true)
    AutoUpdater.checkInBackground(force: false)
  }

  @objc private func onWillPowerOff() {
    systemShuttingDown = true
    Self.appendRelaunchLog("willPowerOff")
  }

  /// TCC “Quit & Reopen” is a normal quit Apple Event. Real logout/restart
  /// carries kAEQuitReason. willPowerOff alone is not enough to cancel relaunch:
  /// the 18:00 FDA quit logged powerOff=true and then tore down the watchdog.
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    // 'why?' — kAEQuitReason. Avoid Carbon constants; this target does not import Carbon.
    let reason = NSAppleEventManager.shared().currentAppleEvent?
      .attributeDescriptor(forKeyword: AEKeyword(0x7768_793F))
    let code = reason?.enumCodeValue ?? 0
    Self.appendRelaunchLog("shouldTerminate quitReason=\(code)")
    switch code {
    case 0x6C6F_676F, // 'logo' kAELogOut
         0x726C_676F, // 'rlgo' kAEReallyLogOut
         0x7265_7374, // 'rest' kAERestart
         0x7272_7374, // 'rrst' kAEShowRestartDialog
         0x7368_7574, // 'shut' kAEShutDown
         0x7273_646E, // 'rsdn' kAEShowShutdownDialog
         0x7175_6961: // 'quia' kAEQuitAll
      systemShuttingDown = true
    default:
      // Ordinary quit, including Privacy Quit & Reopen. Drop a stale power-off flag.
      if !userRequestedQuit {
        systemShuttingDown = false
      }
    }
    return .terminateNow
  }

  @objc private func onSoftReclaim() {
    refreshMetricsAsync(heavy: false, force: true)
  }

  /// Settings → Full Disk Access → Quit & Reopen often SIGKILLs LSUIElement apps
  /// (no `applicationWillTerminate`). Watchdog is armed when opening FDA Settings.
  func applicationWillTerminate(_ notification: Notification) {
    Self.appendRelaunchLog(
      "willTerminate userQuit=\(userRequestedQuit) powerOff=\(systemShuttingDown)"
    )
    // Only the menu Quit item cancels relaunch. A power-off flag during
    // Privacy Quit & Reopen must not unload the watchdog or LaunchAgent.
    if userRequestedQuit {
      Self.stopRelaunchWatchdogs()
      Self.unloadFdaRelaunchAgent()
      Self.clearExpectRelaunch()
      return
    }
    if systemShuttingDown && !Self.expectRelaunchIsActive() {
      Self.stopRelaunchWatchdogs()
      Self.unloadFdaRelaunchAgent()
      Self.clearExpectRelaunch()
      return
    }
    // Graceful Privacy “Quit & Reopen” — re-arm / extend relaunch helpers.
    Self.armQuitReopenWatchdog(bundlePath: Bundle.main.bundlePath, windowSeconds: 45)
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    ensureStatusItem()
    rebuildMenu(force: true)
    refreshMetricsAsync(heavy: false, force: true)
    return false
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    false
  }

  private func ensureStatusItem() {
    if statusItem == nil {
      statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    }
    guard let button = statusItem.button else { return }
    let conf = NSImage.SymbolConfiguration(pointSize: 13, weight: .semibold)
    if let img = NSImage(systemSymbolName: "internaldrive.fill", accessibilityDescription: "macctl")?
      .withSymbolConfiguration(conf) {
      img.isTemplate = true
      button.image = img
      button.imagePosition = .imageLeading
    }
    button.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
    if button.toolTip == nil || button.toolTip?.isEmpty == true {
      button.toolTip = "macctl"
    }
  }

  private static var menubarSupportDir: String {
    NSHomeDirectory() + "/Library/Application Support/com.shellingfordh.macctl.menubar"
  }

  private static var skipRelaunchPath: String {
    menubarSupportDir + "/skip-relaunch"
  }

  private static var expectRelaunchPath: String {
    menubarSupportDir + "/expect-relaunch"
  }

  private static let fdaRelaunchAgentLabel = "com.shellingfordh.macctl.menubar.fda-relaunch"

  private static var fdaRelaunchPlistPath: String {
    NSHomeDirectory() + "/Library/LaunchAgents/\(fdaRelaunchAgentLabel).plist"
  }

  private static func clearSkipRelaunch() {
    try? FileManager.default.removeItem(atPath: skipRelaunchPath)
  }

  private static func writeExpectRelaunch(seconds: Int) {
    try? FileManager.default.createDirectory(
      atPath: menubarSupportDir,
      withIntermediateDirectories: true
    )
    let until = Int(Date().timeIntervalSince1970) + max(8, seconds)
    try? "\(until)".write(toFile: expectRelaunchPath, atomically: true, encoding: .utf8)
  }

  private static func clearExpectRelaunch() {
    try? FileManager.default.removeItem(atPath: expectRelaunchPath)
  }

  private static func expectRelaunchIsActive() -> Bool {
    guard let raw = try? String(contentsOfFile: expectRelaunchPath, encoding: .utf8),
          let until = Int(raw.trimmingCharacters(in: .whitespacesAndNewlines))
    else { return false }
    return until >= Int(Date().timeIntervalSince1970)
  }

  private static func appendRelaunchLog(_ msg: String) {
    let support = menubarSupportDir
    try? FileManager.default.createDirectory(atPath: support, withIntermediateDirectories: true)
    let path = support + "/relaunch.log"
    let stamp = DateFormatter()
    stamp.locale = Locale(identifier: "en_US_POSIX")
    stamp.dateFormat = "yyyy-MM-dd HH:mm:ss"
    let line = "\(stamp.string(from: Date())) \(msg)\n"
    if let data = line.data(using: .utf8) {
      if !FileManager.default.fileExists(atPath: path) {
        FileManager.default.createFile(atPath: path, contents: data)
      } else if let handle = FileHandle(forWritingAtPath: path) {
        defer { try? handle.close() }
        _ = try? handle.seekToEnd()
        try? handle.write(contentsOf: data)
      }
    }
  }

  /// Menu Quit: kill detached watchdogs so we do not self-relaunch.
  private static func stopRelaunchWatchdogs() {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/pkill")
    p.arguments = ["-f", "relaunch-watchdog.sh"]
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    try? p.run()
    p.waitUntilExit()
  }

  /// LaunchAgent backup — survives SIGKILL better than a child nohup in some TCC paths.
  /// Must keep watching: Quit & Reopen often happens many seconds after Settings opens,
  /// so a 2s one-shot that exits while the app is still up cannot relaunch it.
  private static func installFdaRelaunchAgent(appPath: String, delaySeconds: Int, windowSeconds: Int) {
    let uid = getuid()
    let domain = "gui/\(uid)"
    let bin = (appPath as NSString).appendingPathComponent("Contents/MacOS/MacctlMenu")
    let support = menubarSupportDir
    let helper = support + "/fda-relaunch-once.sh"
    let logPath = support + "/relaunch.log"
    let window = max(20, windowSeconds)
    let helperBody = """
    #!/bin/bash
    LOG=\(shellEscape(logPath))
    APP=\(shellEscape(appPath))
    BIN=\(shellEscape(bin))
    WINDOW=\(window)
    exec >>"$LOG" 2>&1
    echo "$(date '+%F %T') launchagent fire delay=\(delaySeconds) window=${WINDOW}s"
    sleep \(max(1, delaySeconds))
    END=$((SECONDS + WINDOW))
    SAW_DOWN=0
    while (( SECONDS < END )); do
      if /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then
        if (( SAW_DOWN == 1 )); then
          echo "$(date '+%F %T') launchagent back up"
          exit 0
        fi
        sleep 0.3
        continue
      fi
      SAW_DOWN=1
      echo "$(date '+%F %T') launchagent down — relaunch"
      /usr/bin/open -g "$APP" 2>/dev/null || true
      sleep 0.4
      if ! /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then
        /usr/bin/open -n -g "$APP" 2>/dev/null || true
      fi
      sleep 0.4
      if ! /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1 && [[ -x "$BIN" ]]; then
        echo "$(date '+%F %T') launchagent exec binary"
        /usr/bin/nohup "$BIN" >/dev/null 2>&1 &
      fi
      sleep 0.3
    done
    if /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then
      echo "$(date '+%F %T') launchagent end — up"
    else
      echo "$(date '+%F %T') launchagent end — still down"
    fi
    """
    try? FileManager.default.createDirectory(atPath: support, withIntermediateDirectories: true)
    try? helperBody.write(toFile: helper, atomically: true, encoding: .utf8)
    try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: helper)

    let plist = """
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0">
    <dict>
      <key>Label</key>
      <string>\(fdaRelaunchAgentLabel)</string>
      <key>ProgramArguments</key>
      <array>
        <string>/bin/bash</string>
        <string>\(helper)</string>
      </array>
      <key>RunAtLoad</key>
      <true/>
      <key>LaunchOnlyOnce</key>
      <true/>
      <key>StandardOutPath</key>
      <string>\(logPath)</string>
      <key>StandardErrorPath</key>
      <string>\(logPath)</string>
    </dict>
    </plist>
    """
    let plistPath = fdaRelaunchPlistPath
    try? FileManager.default.createDirectory(
      atPath: (plistPath as NSString).deletingLastPathComponent,
      withIntermediateDirectories: true
    )
    // Replace any prior one-shot.
    unloadFdaRelaunchAgent()
    try? plist.write(toFile: plistPath, atomically: true, encoding: .utf8)
    let boot = Process()
    boot.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    boot.arguments = ["bootstrap", domain, plistPath]
    boot.standardOutput = FileHandle.nullDevice
    boot.standardError = FileHandle.nullDevice
    try? boot.run()
    boot.waitUntilExit()
    appendRelaunchLog("launchagent bootstrap status=\(boot.terminationStatus)")
  }

  private static func unloadFdaRelaunchAgent() {
    let uid = getuid()
    let domain = "gui/\(uid)"
    let boot = Process()
    boot.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    boot.arguments = ["bootout", "\(domain)/\(fdaRelaunchAgentLabel)"]
    boot.standardOutput = FileHandle.nullDevice
    boot.standardError = FileHandle.nullDevice
    try? boot.run()
    boot.waitUntilExit()
    try? FileManager.default.removeItem(atPath: fdaRelaunchPlistPath)
  }

  /// Detached watchdog + LaunchAgent: bring MacctlMenu back after FDA Quit & Reopen.
  /// Does NOT honor skip-relaunch (that marker repeatedly aborted real FDA sessions).
  /// Menu Quit stops watchdogs via pkill instead.
  private static func armQuitReopenWatchdog(bundlePath: String, windowSeconds: Int) {
    clearSkipRelaunch()
    let window = max(20, windowSeconds)
    writeExpectRelaunch(seconds: window)
    let app: String = {
      if bundlePath.hasSuffix(".app"), FileManager.default.fileExists(atPath: bundlePath) {
        return bundlePath
      }
      return "/Applications/MacctlMenu.app"
    }()
    let bin = (app as NSString).appendingPathComponent("Contents/MacOS/MacctlMenu")
    let support = menubarSupportDir
    try? FileManager.default.createDirectory(atPath: support, withIntermediateDirectories: true)
    let scriptPath = support + "/relaunch-watchdog.sh"
    let logPath = support + "/relaunch.log"
    // Backup: LaunchAgent fires ~2s later even if nohup child is reaped.
    installFdaRelaunchAgent(appPath: app, delaySeconds: 2, windowSeconds: window)
    let body = """
    #!/bin/bash
    APP=\(shellEscape(app))
    BIN=\(shellEscape(bin))
    FALLBACK='/Applications/MacctlMenu.app'
    FALLBACK_BIN='/Applications/MacctlMenu.app/Contents/MacOS/MacctlMenu'
    LOG=\(shellEscape(logPath))
    WINDOW=\(window)
    mkdir -p "$(dirname "$LOG")" 2>/dev/null || true
    exec >>"$LOG" 2>&1
    echo "$(date '+%F %T') watchdog start ${WINDOW}s app=$APP"
    END=$((SECONDS + WINDOW))
    SAW_DOWN=0

    open_app() {
      /usr/bin/open -g "$APP" 2>/dev/null || true
      sleep 0.15
      if /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then return 0; fi
      /usr/bin/open -n -g "$APP" 2>/dev/null || true
      sleep 0.15
      if /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then return 0; fi
      /usr/bin/open -g "$FALLBACK" 2>/dev/null || true
      sleep 0.15
      if /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then return 0; fi
      if [[ -x "$BIN" ]]; then
        /usr/bin/nohup "$BIN" >/dev/null 2>&1 &
      elif [[ -x "$FALLBACK_BIN" ]]; then
        /usr/bin/nohup "$FALLBACK_BIN" >/dev/null 2>&1 &
      fi
    }

    while (( SECONDS < END )); do
      if /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then
        if (( SAW_DOWN == 1 )); then
          echo "$(date '+%F %T') back up pid=$(/usr/bin/pgrep -x MacctlMenu | head -1)"
          exit 0
        fi
        sleep 0.2
        continue
      fi
      SAW_DOWN=1
      echo "$(date '+%F %T') down — relaunch"
      open_app
      for _ in 1 2 3 4 5 6 7 8 9 10; do
        sleep 0.2
        if /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then
          echo "$(date '+%F %T') launched ok"
          exit 0
        fi
      done
    done
    if ! /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then
      echo "$(date '+%F %T') final force relaunch"
      open_app
      sleep 0.6
    fi
    if /usr/bin/pgrep -x MacctlMenu >/dev/null 2>&1; then
      echo "$(date '+%F %T') up at end pid=$(/usr/bin/pgrep -x MacctlMenu | head -1)"
    else
      echo "$(date '+%F %T') watchdog end (still down)"
    fi
    """
    try? body.write(toFile: scriptPath, atomically: true, encoding: .utf8)
    try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: scriptPath)
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/bin/bash")
    // Double-fork via nohup so TCC SIGKILL / SIGHUP cannot take the watchdog with us.
    proc.arguments = [
      "-c",
      "(/usr/bin/nohup /bin/bash \(shellEscape(scriptPath)) >/dev/null 2>&1 &)",
    ]
    proc.standardOutput = FileHandle.nullDevice
    proc.standardError = FileHandle.nullDevice
    try? proc.run()
    appendRelaunchLog("armed watchdog window=\(window)s")
  }

  private static func shellEscape(_ s: String) -> String {
    "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'"
  }

  func menuWillOpen(_ menu: NSMenu) {
    menuIsOpen = true
    // Paint cached lines only — no Process / ioreg / menu rebuild on the open path.
    applyMetricsToMenu(updateBar: false)
    // Heavy GPU/battery later, after the menu is already interactive.
    DispatchQueue.main.async { [weak self] in
      self?.refreshMetricsAsync(heavy: true, force: false)
    }
  }

  func menuDidClose(_ menu: NSMenu) {
    menuIsOpen = false
    // Refresh in case busy cleared while the menu was open (items would stay gray otherwise).
    rebuildMenu(force: true)
    applyMetricsToMenu(updateBar: true)
  }

  /// Slow background refresh for menubar title only — ~2 min, utility QoS.
  private func startBarTimer() {
    barTimer?.invalidate()
    let t = Timer(timeInterval: MetricsSampler.barInterval, repeats: true) { [weak self] _ in
      self?.refreshMetricsAsync(heavy: false, force: false)
    }
    t.tolerance = MetricsSampler.barInterval * 0.25
    // .default — do not fire during menu tracking
    RunLoop.main.add(t, forMode: .default)
    barTimer = t
  }

  private func rebuildMenu(force: Bool = false) {
    // Replacing statusItem.menu while open freezes / blanks the dropdown.
    // Clearing busy must always refresh, or Clean stays gray forever.
    if menuIsOpen && !force { return }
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

    // Flat one-click rows (do not bury actions in Clean/App Support/More submenus).
    menu.addItem(item(L("quickClean"), #selector(runQuickClean), enabled: !busy, symbol: "sparkles"))
    menu.addItem(item(L("clean"), #selector(runCleanFlow), enabled: !busy, symbol: "checklist"))
    menu.addItem(item(L("duplicates"), #selector(runDuplicateFlow), enabled: !busy, symbol: "square.on.square"))
    menu.addItem(item(L("blockAppSupport"), #selector(runBlockAppSupport), enabled: !busy, symbol: "lock.fill"))
    menu.addItem(item(L("unblockAppSupport"), #selector(runUnblockAppSupport), enabled: !busy, symbol: "lock.open"))
    let dnsTitle = DnsBlock.isEnabled() ? L("dnsBlockOn") : L("dnsBlockOff")
    let dnsItem = item(dnsTitle, #selector(toggleDnsBlock), enabled: !busy, symbol: "shield.lefthalf.filled")
    dnsItem.state = DnsBlock.isEnabled() ? .on : .off
    menu.addItem(dnsItem)
    menu.addItem(.separator())
    // Chrome Limit stays a submenu (settings + open) — already one row at top level
    chromeLimitItem = NSMenuItem(
      title: String(format: L("chromeLimit.toggleFmt"), ChromeMemoryLimit.limitGB),
      action: nil,
      keyEquivalent: ""
    )
    chromeLimitItem.image = NSImage(systemSymbolName: "memorychip", accessibilityDescription: nil)
    chromeLimitItem.image?.isTemplate = true
    let chromeSub = NSMenu()
    let enableItem = NSMenuItem(
      title: L("chromeLimit.enable"),
      action: #selector(toggleChromeLimit),
      keyEquivalent: ""
    )
    enableItem.target = self
    enableItem.state = ChromeMemoryLimit.isEnabled ? .on : .off
    chromeSub.addItem(enableItem)
    chromeSub.addItem(.separator())
    let gbHeader = NSMenuItem(title: L("chromeLimit.gbHeader"), action: nil, keyEquivalent: "")
    gbHeader.isEnabled = false
    chromeSub.addItem(gbHeader)
    for n in ChromeMemoryLimit.gbChoices {
      let mi = NSMenuItem(
        title: String(format: L("chromeLimit.gbItem"), n),
        action: #selector(setChromeLimitGB(_:)),
        keyEquivalent: ""
      )
      mi.target = self
      mi.tag = n
      mi.state = (n == ChromeMemoryLimit.limitGB) ? .on : .off
      mi.isEnabled = ChromeMemoryLimit.isEnabled
      chromeSub.addItem(mi)
    }
    chromeSub.addItem(.separator())
    let rendHeader = NSMenuItem(title: L("chromeLimit.rendererHeader"), action: nil, keyEquivalent: "")
    rendHeader.isEnabled = false
    chromeSub.addItem(rendHeader)
    for n in ChromeMemoryLimit.rendererChoices {
      let mi = NSMenuItem(
        title: String(format: L("chromeLimit.rendererItem"), n),
        action: #selector(setChromeRendererLimit(_:)),
        keyEquivalent: ""
      )
      mi.target = self
      mi.tag = n
      mi.state = (n == ChromeMemoryLimit.rendererLimit) ? .on : .off
      mi.isEnabled = ChromeMemoryLimit.isEnabled
      chromeSub.addItem(mi)
    }
    chromeSub.addItem(.separator())
    let openItem = NSMenuItem(
      title: L("chromeLimit.open"),
      action: #selector(runOpenChromeLimited),
      keyEquivalent: ""
    )
    openItem.target = self
    openItem.isEnabled = !busy && ChromeMemoryLimit.isEnabled
    chromeSub.addItem(openItem)
    chromeLimitItem.submenu = chromeSub
    chromeLimitItem.state = ChromeMemoryLimit.isEnabled ? .on : .off
    menu.addItem(chromeLimitItem)
    menu.addItem(.separator())
    menu.addItem(item(L("status"), #selector(runStatus), enabled: !busy, symbol: "gauge.with.dots.needle.67percent"))
    menu.addItem(item(L("doctor"), #selector(runDoctor), enabled: !busy, symbol: "stethoscope"))
    menu.addItem(.separator())
    startAtLoginItem = item(L("startAtLogin"), #selector(openStartAtLoginSettings), enabled: true, symbol: "power.circle")
    applyStartAtLoginCheckmark()
    menu.addItem(startAtLoginItem)
    menu.addItem(.separator())
    let ver = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
    let verItem = NSMenuItem(title: String(format: L("versionLine"), ver), action: nil, keyEquivalent: "")
    verItem.isEnabled = false
    menu.addItem(verItem)
    menu.addItem(item(L("quit"), #selector(quit), enabled: true, symbol: "xmark.circle"))
    statusItem.menu = menu
    applyMetricsToMenu(updateBar: true)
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
      MetricsSampler.formatBytes(m.ramAvailable),
      fmt1(m.ramAvailablePercent),
      MetricsSampler.formatBytes(m.ramUsed),
      MetricsSampler.formatBytes(m.ramTotal)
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

  private func applyMetricsToMenu(updateBar: Bool = true) {
    let lines = metricsMenuLines()
    for (i, mi) in metricItems.enumerated() {
      mi.title = i < lines.count ? lines[i] : " "
      mi.isHidden = i >= max(lines.count, 1)
    }
    guard updateBar, !menuIsOpen else { return }
    guard let m = MetricsSampler.current else { return }
    // Bar stays percentage-only for RAM (available%), size for disk — no mixed GB/MB RAM.
    let bar = String(
      format: " %.0f%% · %@",
      m.ramAvailablePercent,
      MetricsSampler.formatBytes(m.diskFree)
    )
    statusItem.button?.title = bar
    statusItem.button?.toolTip = String(
      format: L("barTooltip"),
      fmt1(m.ramAvailablePercent),
      MetricsSampler.formatBytes(m.ramAvailable),
      MetricsSampler.formatBytes(m.diskFree)
    )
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
        // Menu items ok; bar title only when dropdown is closed.
        self.applyMetricsToMenu(updateBar: !self.menuIsOpen)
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

  @objc private func quit() {
    userRequestedQuit = true
    Self.appendRelaunchLog("menu Quit — stop watchdogs")
    Self.stopRelaunchWatchdogs()
    Self.unloadFdaRelaunchAgent()
    Self.clearExpectRelaunch()
    NSApp.terminate(nil)
  }

  @objc private func runBlockAppSupport() {
    let alert = NSAlert()
    alert.messageText = L("blockAppSupportDone")
    alert.informativeText = L("blockAppSupportHint")
    alert.addButton(withTitle: L("confirm"))
    alert.addButton(withTitle: L("cancel"))
    guard alert.runModal() == .alertFirstButtonReturn else { return }
    setBusy(true)
    statusItem.button?.title = " " + L("blockAppSupportRunning")
    DispatchQueue.global(qos: .userInitiated).async {
      let r = AppCleaner.pinAppSupportBlocks()
      AppCleaner.invalidateScanCache(reason: "after appsupport pin")
      DispatchQueue.main.async {
        self.setBusy(false)
        self.alert(L("blockAppSupportDone"), r.detail)
        self.refreshMetricsAsync(heavy: false, force: true)
      }
    }
  }

  @objc private func runUnblockAppSupport() {
    setBusy(true)
    statusItem.button?.title = " " + L("unblockAppSupportRunning")
    DispatchQueue.global(qos: .userInitiated).async {
      let r = AppCleaner.unpinAppSupportBlocks()
      DispatchQueue.main.async {
        self.setBusy(false)
        self.alert(L("blockAppSupportDone"), r.detail)
      }
    }
  }

  private func applyChromeLimitCheckmark() {
    chromeLimitItem?.state = ChromeMemoryLimit.isEnabled ? .on : .off
  }

  @objc private func toggleChromeLimit() {
    ChromeMemoryLimit.setEnabled(!ChromeMemoryLimit.isEnabled)
    applyChromeLimitCheckmark()
    rebuildMenu()
  }

  @objc private func setChromeLimitGB(_ sender: NSMenuItem) {
    let n = sender.tag
    guard ChromeMemoryLimit.gbChoices.contains(n) else { return }
    ChromeMemoryLimit.limitGB = n
    rebuildMenu()
    // Prefs only — never kill/restart a running Chrome
    statusItem.button?.toolTip = L("chromeLimit.savedNextLaunch")
  }

  @objc private func setChromeRendererLimit(_ sender: NSMenuItem) {
    let n = sender.tag
    guard ChromeMemoryLimit.rendererChoices.contains(n) else { return }
    ChromeMemoryLimit.rendererLimit = n
    rebuildMenu()
    statusItem.button?.toolTip = L("chromeLimit.savedNextLaunch")
  }

  @objc private func runOpenChromeLimited() {
    setBusy(true)
    statusItem.button?.title = " " + L("chromeLimit.opening")
    DispatchQueue.global(qos: .userInitiated).async {
      let msg = ChromeMemoryLimit.openChromeLimited()
      DispatchQueue.main.async {
        self.setBusy(false)
        // No modal alert — AppleScript/Automation hangs used to leave a stuck dialog + spinner.
        self.statusItem.button?.toolTip = msg
        self.statusItem.button?.title = " " + String(msg.prefix(28))
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
          self?.refreshMetricsAsync(heavy: false, force: true)
        }
      }
    }
  }

  @objc private func toggleDnsBlock() {
    let turningOn = !DnsBlock.isEnabled()
    setBusy(true)
    statusItem.button?.title = " " + L("dnsBlockApplying")
    DispatchQueue.global(qos: .userInitiated).async {
      let err = DnsBlock.setEnabled(turningOn)
      DispatchQueue.main.async {
        self.setBusy(false)
        if let err {
          self.alert(L("dnsBlockFail"), err)
        } else {
          let n = DnsBlock.domainCount()
          let detail = turningOn
            ? "\(L("dnsBlockOn")) · \(n) domains"
            : L("dnsBlockOff")
          self.alert(L("dnsBlockDone"), detail)
        }
        self.rebuildMenu(force: true)
        self.refreshMetricsAsync(heavy: false, force: true)
      }
    }
  }

  @objc private func runAdminRootClean() {
    let alert = NSAlert()
    alert.messageText = L("adminRootClean")
    alert.informativeText = L("adminRootHint")
    alert.addButton(withTitle: L("confirm"))
    alert.addButton(withTitle: L("cancel"))
    guard alert.runModal() == .alertFirstButtonReturn else { return }
    setBusy(true)
    statusItem.button?.title = " " + L("adminRootRunning")
    DispatchQueue.global(qos: .userInitiated).async {
      let items = AppCleaner.items(forCategoryIds: ["root-orphans"], measure: true)
      if items.isEmpty {
        DispatchQueue.main.async {
          self.setBusy(false)
          self.alert(L("adminRootDone"), L("adminRootNone"))
        }
        return
      }
      let r = AppCleaner.delete(items, parallel: false)
      AppCleaner.invalidateScanCache(reason: "after admin root clean")
      DispatchQueue.main.async {
        self.setBusy(false)
        self.alert(L("adminRootDone"), AppCleaner.summaryText(r))
        self.refreshMetricsAsync(heavy: false, force: true)
      }
    }
  }

  /// One tap: TM purgeable + Chrome disk caches (if quit) + soft-reclaim RAM.
  @objc private func runPurgeableAndReclaim() {
    setBusy(true)
    statusItem.button?.title = " " + L("purgeableRunning")
    statusItem.button?.toolTip = L("purgeableRunning")
    DispatchQueue.global(qos: .userInitiated).async {
      let diskBefore: UInt64 = {
        var s = statfs()
        guard statfs(NSHomeDirectory(), &s) == 0 else { return 0 }
        return UInt64(s.f_bavail) * UInt64(s.f_bsize)
      }()
      let disk = AppCleaner.freePurgeableSpace()
      let chrome = AppCleaner.reclaimBrowserDiskCaches(seconds: 25)
      let diskAfter: UInt64 = {
        var s = statfs()
        guard statfs(NSHomeDirectory(), &s) == 0 else { return 0 }
        return UInt64(s.f_bavail) * UInt64(s.f_bsize)
      }()
      var diskLine = disk.detail
      if diskAfter > diskBefore {
        diskLine += "\n+ \(MetricsSampler.formatBytes(diskAfter - diskBefore))"
      }
      diskLine += "\n" + chrome.detail

      let ramBefore = MetricsSampler.sample(force: true, heavy: false)
      _ = MetricsSampler.softReclaimCache(seconds: 2)
      Thread.sleep(forTimeInterval: 0.3)
      let ramAfter = MetricsSampler.sample(force: true, heavy: false)
      let ramGained = ramAfter.ramAvailable > ramBefore.ramAvailable
        ? ramAfter.ramAvailable - ramBefore.ramAvailable
        : 0
      let ramLine = String(
        format: L("reclaimMemoryDone"),
        MetricsSampler.formatBytes(ramGained),
        MetricsSampler.formatBytes(ramAfter.ramAvailable)
      )

      let detail = diskLine + "\n\n" + ramLine
      DispatchQueue.main.async {
        self.setBusy(false)
        self.statusItem.button?.toolTip = "macctl"
        self.alert(L("purgeableDone"), detail)
        self.refreshMetricsAsync(heavy: false, force: true)
      }
    }
  }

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
      AppCleaner.invalidateScanCache(reason: "after quick clean")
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

  /// Clean… = safe + risky. Require Full Disk Access once (opens Settings); then scan all folders.
  @objc private func runCleanFlow() {
    // Do NOT probe Downloads/Desktop/… first — that spams per-folder TCC. Ask FDA instead.
    if !FullDiskAccess.isGranted() {
      let a = NSAlert()
      a.messageText = L("fdaTitle")
      a.informativeText = L("fdaHint")
      a.alertStyle = .informational
      // Default = only open Settings. Reset is opt-in (never auto-clear FDA).
      a.addButton(withTitle: L("fdaOpen"))
      a.addButton(withTitle: L("fdaResetOpen"))
      a.addButton(withTitle: L("cancel"))
      NSApp.activate(ignoringOtherApps: true)
      let resp = a.runModal()
      if resp == .alertFirstButtonReturn || resp == .alertSecondButtonReturn {
        // Arm BEFORE Settings: Quit & Reopen often SIGKILLs us (willTerminate never runs).
        // Arm before Settings: Quit & Reopen often SIGKILLs us. 90s covers the Settings UI.
        Self.armQuitReopenWatchdog(bundlePath: Bundle.main.bundlePath, windowSeconds: 120)
        if resp == .alertSecondButtonReturn {
          _ = FullDiskAccess.resetGrant()
        }
        FullDiskAccess.openSystemSettings()
      }
      return
    }

    setBusy(true)
    statusItem.button?.title = " " + L("scanning")
    DispatchQueue.global(qos: .userInitiated).async {
      let rows = AppCleaner.scanForCleanPanel()
      DispatchQueue.main.async {
        self.setBusy(false)
        guard !rows.isEmpty else {
          self.alert(L("scanDone"), L("nothing"))
          return
        }
        self.presentCleanPanel(rows: rows)
      }
    }
  }

  /// Duplicates and similar files. Separate from Clean because matching can take minutes.
  @objc private func runDuplicateFlow() {
    if !FullDiskAccess.isGranted() {
      runCleanFlow()
      return
    }
    setBusy(true, timeout: 600)
    statusItem.button?.title = " " + L("dupScanning")
    DispatchQueue.global(qos: .userInitiated).async {
      let rows = AppCleaner.scanDuplicatePanel()
      DispatchQueue.main.async {
        self.setBusy(false)
        guard !rows.isEmpty else {
          self.alert(L("scanDone"), L("dupNone"))
          return
        }
        self.presentCleanPanel(rows: rows)
      }
    }
  }

  /// Replacing the controller without closing the old window left a stale list on screen after Delete.
  private func presentCleanPanel(rows: [CatRow]) {
    cleanPanel?.dismiss()
    cleanPanel = nil
    let panel = CleanPanelController(
      rows: rows,
      onConfirm: { [weak self] ids in
        guard let self else { return }
        let current = self.cleanPanel?.snapshotRows ?? rows
        self.cleanPanel?.dismiss()
        self.cleanPanel = nil
        self.confirmAndClean(ids: ids, rows: current)
      },
      onCancel: { [weak self] in
        self?.cleanPanel?.dismiss()
        self?.cleanPanel = nil
      }
    )
    cleanPanel = panel
    panel.show()
  }

  private func confirmAndClean(ids: [String], rows: [CatRow]) {
    cleanPanel?.dismiss()
    cleanPanel = nil
    guard !ids.isEmpty else {
      alert(L("scanDone"), L("nothingSelected"))
      return
    }
    let selected = rows.filter { ids.contains($0.id) && !$0.keepCopy }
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
      let runPurgeable = ids.contains("purgeable")
      let keepSafe = Set(rows.filter(\.keepCopy).map(\.id))
      let items = AppCleaner.items(
        forSelection: ids.filter { $0 != "purgeable" && !keepSafe.contains($0) },
        rows: rows
      )
      let outcome: (ok: Bool, text: String) = {
        if items.isEmpty && !runPurgeable { return (true, L("nothing")) }
        var r = items.isEmpty
          ? AppCleaner.Result(ok: 0, failed: 0, freed: 0, errors: [])
          : AppCleaner.delete(items, parallel: true)
        if runPurgeable {
          r.notes.append(AppCleaner.reclaimDiskAndMemory())
          if r.ok == 0 { r.ok = 1 }
        }
        return (r.failed == 0 || r.ok > 0, AppCleaner.summaryText(r))
      }()
      AppCleaner.invalidateScanCache(reason: "after clean delete")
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
        self.alert(L("status"), r.ok ? r.stdout : r.stderr)
      }
    }
  }

  @objc private func runDoctor() {
    let r = Self.runMacctl(["doctor"])
    alert(L("doctor"), r.ok ? r.stdout : r.stderr)
  }

  // MARK: - Start at Login → System Settings Login Items (user toggles there)

  /// Register + open Login Items. Works from any install path (not only /Applications).
  @objc private func openStartAtLoginSettings() {
    let appPath = Bundle.main.bundlePath

    if #available(macOS 13.0, *) {
      let status = SMAppService.mainApp.status
      if status == .notRegistered || status == .notFound {
        do {
          try SMAppService.mainApp.register()
        } catch {
          // Unsigned / non-Applications builds often fail here — LaunchAgent works anywhere.
          enableLaunchAgent(appPath: appPath)
          alert(L("startAtLogin"), L("loginNotFound") + "\n\n" + appPath)
          openLoginItemsSettingsPane()
          rebuildMenu()
          return
        }
      }
      if SMAppService.mainApp.status == .notFound {
        enableLaunchAgent(appPath: appPath)
        alert(L("startAtLogin"), L("loginLegacy") + "\n\n" + appPath)
      }
      SMAppService.openSystemSettingsLoginItems()
    } else {
      enableLaunchAgent(appPath: appPath)
      alert(L("startAtLogin"), L("loginLegacy") + "\n\n" + appPath)
      openLoginItemsSettingsPane()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
      self?.rebuildMenu()
    }
  }

  /// Login-item fallback that does not require /Applications.
  private func enableLaunchAgent(appPath: String) {
    let plist = """
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0">
    <dict>
      <key>Label</key>
      <string>\(launchAgentLabel)</string>
      <key>ProgramArguments</key>
      <array>
        <string>/usr/bin/open</string>
        <string>-a</string>
        <string>\(appPath)</string>
      </array>
      <key>RunAtLoad</key>
      <true/>
    </dict>
    </plist>
    """
    let dir = (launchAgentPath as NSString).deletingLastPathComponent
    try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
    try? plist.write(toFile: launchAgentPath, atomically: true, encoding: .utf8)
    let unload = Process()
    unload.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    unload.arguments = ["unload", launchAgentPath]
    try? unload.run(); unload.waitUntilExit()
    let load = Process()
    load.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    load.arguments = ["load", launchAgentPath]
    try? load.run(); load.waitUntilExit()
  }

  private func openLoginItemsSettingsPane() {
    let urls = [
      "x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
      "x-apple.systempreferences:com.apple.preferences.users",
    ]
    for s in urls {
      if let url = URL(string: s), NSWorkspace.shared.open(url) { return }
    }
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

  // MARK: - UI helpers

  private func setBusy(_ on: Bool, timeout: TimeInterval = 45) {
    if on {
      busyGeneration += 1
      let gen = busyGeneration
      // Safety net: never leave Clean/Quick gray forever if a job hangs (was 120s — too long).
      DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { [weak self] in
        guard let self, self.busy, self.busyGeneration == gen else { return }
        self.busy = false
        self.menuIsOpen = false
        self.statusItem.button?.toolTip = "macctl"
        self.rebuildMenu(force: true)
        self.refreshMetricsAsync(heavy: false, force: true)
        self.alert(L("busyTimeoutTitle"), L("busyTimeoutHint"))
      }
    }
    busy = on
    statusItem.button?.toolTip = on ? L("working") : "macctl"
    // Always force rebuild when clearing busy (gray items). When setting busy, force only if menu closed.
    rebuildMenu(force: !on || !menuIsOpen)
  }

  private func alert(_ title: String, _ message: String) {
    let text = message.isEmpty ? "(empty)" : message
    let lineCount = text.split(separator: "\n", omittingEmptySubsequences: false).count
    NSApp.activate(ignoringOtherApps: true)
    // NSAlert grows with the text. A long Status alert puts OK off-screen, so it cannot be closed and menu Quit stays blocked.
    if lineCount > 14 || text.count > 700 {
      showScrollAlert(title, text)
      return
    }
    let a = NSAlert()
    a.messageText = title
    a.informativeText = text
    a.alertStyle = .informational
    a.addButton(withTitle: "OK")
    a.runModal()
  }

  private func showScrollAlert(_ title: String, _ message: String) {
    let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 900, height: 700)
    let width: CGFloat = 560
    let height = min(520, max(280, screen.height * 0.72))
    let window = NSPanel(
      contentRect: NSRect(x: 0, y: 0, width: width, height: height),
      styleMask: [.titled, .closable],
      backing: .buffered,
      defer: false
    )
    window.title = title
    window.isReleasedWhenClosed = false
    window.level = .modalPanel
    window.center()

    let root = NSView(frame: NSRect(x: 0, y: 0, width: width, height: height))
    let scroll = NSScrollView(frame: NSRect(x: 16, y: 52, width: width - 32, height: height - 68))
    scroll.hasVerticalScroller = true
    scroll.hasHorizontalScroller = false
    scroll.autohidesScrollers = true
    scroll.borderType = .bezelBorder
    scroll.autoresizingMask = [.width, .height]

    let text = NSTextView(frame: scroll.bounds)
    text.isEditable = false
    text.isSelectable = true
    text.drawsBackground = false
    text.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
    text.string = message
    text.textContainerInset = NSSize(width: 6, height: 6)
    text.isVerticallyResizable = true
    text.isHorizontallyResizable = false
    text.autoresizingMask = [.width]
    text.textContainer?.widthTracksTextView = true
    scroll.documentView = text
    root.addSubview(scroll)

    let ok = NSButton(title: "OK", target: nil, action: nil)
    ok.bezelStyle = .rounded
    ok.keyEquivalent = "\r"
    ok.frame = NSRect(x: width - 96, y: 12, width: 80, height: 28)
    ok.autoresizingMask = [.minXMargin, .maxYMargin]
    root.addSubview(ok)
    window.contentView = root

    let closer = ScrollAlertCloser(window: window)
    ok.target = closer
    ok.action = #selector(ScrollAlertCloser.closeTap)
    window.delegate = closer
    // Keep the closer alive for the modal session.
    scrollAlertCloser = closer
    window.makeKeyAndOrderFront(nil)
    NSApp.runModal(for: window)
    window.orderOut(nil)
    scrollAlertCloser = nil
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
          selected: AppCleaner.isDefaultSelected(id: id, risk: risk)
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

/// Side-by-side check of two duplicate / similar files before deleting.
final class DuplicateCompare: NSObject {
  private static var window: NSWindow?

  static func show(left: String, right: String) {
    let win = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 860, height: 460),
      styleMask: [.titled, .closable, .resizable],
      backing: .buffered,
      defer: false
    )
    win.title = L("dup.compare")
    win.isReleasedWhenClosed = false
    let root = NSView(frame: win.contentView?.bounds ?? NSRect(x: 0, y: 0, width: 860, height: 460))
    root.autoresizingMask = [.width, .height]
    win.contentView = root

    func column(path: String, x: CGFloat) -> NSView {
      let box = NSView(frame: NSRect(x: x, y: 16, width: 400, height: 420))
      box.autoresizingMask = [.height, x > 100 ? .minXMargin : .maxXMargin]
      let image = NSImageView(frame: NSRect(x: 0, y: 88, width: 400, height: 320))
      image.imageScaling = .scaleProportionallyUpOrDown
      image.image = AppCleaner.previewImage(path: path)
      image.wantsLayer = true
      image.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.25).cgColor
      box.addSubview(image)

      let name = (path as NSString).lastPathComponent
      let attrs = try? FileManager.default.attributesOfItem(atPath: path)
      let size = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
      let modified = attrs?[.modificationDate] as? Date
      let df = DateFormatter()
      df.dateStyle = .medium
      df.timeStyle = .short
      let meta = "\(name)\n\(AppDelegate.formatBytes(size))  ·  \(modified.map { df.string(from: $0) } ?? "")\n\(path)"
      let label = NSTextField(wrappingLabelWithString: meta)
      label.font = .systemFont(ofSize: 11)
      label.frame = NSRect(x: 0, y: 28, width: 400, height: 56)
      box.addSubview(label)

      let open = NSButton(title: L("dup.reveal"), target: DuplicateCompare.self, action: #selector(DuplicateCompare.reveal(_:)))
      open.bezelStyle = .rounded
      open.controlSize = .small
      open.identifier = NSUserInterfaceItemIdentifier(path)
      open.frame = NSRect(x: 0, y: 0, width: 140, height: 24)
      box.addSubview(open)
      return box
    }

    root.addSubview(column(path: left, x: 20))
    root.addSubview(column(path: right, x: 440))
    window = win
    NSApp.activate(ignoringOtherApps: true)
    win.center()
    win.makeKeyAndOrderFront(nil)
  }

  @objc static func reveal(_ sender: NSButton) {
    guard let path = sender.identifier?.rawValue, !path.isEmpty else { return }
    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
  }
}

/// Closes the scrollable Status alert and ends its modal session.
private final class ScrollAlertCloser: NSObject, NSWindowDelegate {
  private weak var window: NSWindow?
  private var stopped = false

  init(window: NSWindow) {
    self.window = window
  }

  @objc func closeTap() {
    window?.close()
  }

  func windowWillClose(_ notification: Notification) {
    guard !stopped else { return }
    stopped = true
    NSApp.stopModal()
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
