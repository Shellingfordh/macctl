import Darwin
import Foundation

/// Lightweight live metrics — no Node, no `top`/`ps` spawn.
/// Idle bar: host_statistics + statfs only. Menu open may add one ioreg pass for GPU/battery.
enum MetricsSampler {
  private static let decimals = 1
  private static var prevCpu: [UInt32] = []
  private static var lastSampleAt: Date?
  private static var cached: LiveMetrics?

  /// Soft TTL: skip re-sample if fresher than this (menu spam / timer overlap).
  static let minInterval: TimeInterval = 6
  /// Background bar refresh — keep available-RAM number honest without waking often.
  static let barInterval: TimeInterval = 45

  struct LiveMetrics {
    /// Occupied % = (total − available) / total. Available includes inactive cache.
    var ramPercent: Double
    /// Available % of total — what the status-bar title uses.
    var ramAvailablePercent: Double
    var ramUsed: UInt64
    var ramTotal: UInt64
    /// free + inactive + speculative + purgeable (= truly usable under pressure)
    var ramAvailable: UInt64
    var pressure: String
    var swapUsed: UInt64
    var swapTotal: UInt64
    var cpuPercent: Double
    var gpuPercent: Double?
    var diskFree: UInt64
    var diskTotal: UInt64
    var diskUsedPercent: Double
    var load1: Double
    var load5: Double
    var load15: Double
    var thermalSummary: String
    var sampledAt: Date
  }

  static func round1(_ n: Double) -> Double {
    let f = pow(10.0, Double(decimals))
    return (n * f).rounded() / f
  }

  static func formatBytes(_ bytes: UInt64) -> String {
    let units = ["B", "KB", "MB", "GB", "TB"]
    var v = Double(bytes)
    var i = 0
    while v >= 1024 && i < units.count - 1 {
      v /= 1024
      i += 1
    }
    if i == 0 { return "\(Int(v)) \(units[i])" }
    return String(format: "%.\(decimals)f \(units[i])", v)
  }

  /// Returns cached if still fresh; otherwise samples. `heavy` = GPU/battery via ioreg (menu only).
  @discardableResult
  static func sample(force: Bool = false, heavy: Bool = false) -> LiveMetrics {
    if !force, let c = cached, let t = lastSampleAt, Date().timeIntervalSince(t) < minInterval {
      return c
    }
    var m = collect(heavy: heavy)
    // Light samples keep last GPU / battery line so bar ticks don't wipe menu data
    if !heavy, let prev = cached {
      if m.gpuPercent == nil { m.gpuPercent = prev.gpuPercent }
      if prev.thermalSummary.contains("Battery"), !m.thermalSummary.contains("Battery") {
        m.thermalSummary = prev.thermalSummary
      }
    }
    cached = m
    lastSampleAt = m.sampledAt
    return m
  }

  static var current: LiveMetrics? { cached }

  private static func collect(heavy: Bool) -> LiveMetrics {
    let mem = memory()
    let disk = diskRoot()
    let cpu = cpuPercent()
    let load = loadAverage()
    let swap = swapUsage()
    var gpu: Double?
    var thermal = thermalStateLabel()
    if heavy {
      gpu = gpuUtilization()
      if let bat = batteryCelsius() {
        thermal = "Battery \(String(format: "%.\(decimals)f", bat))°C · \(thermal)"
      }
    }
    let usedPct = mem.total > 0 ? round1(Double(mem.used) / Double(mem.total) * 100) : 0
    let availPct = mem.total > 0 ? round1(Double(mem.available) / Double(mem.total) * 100) : 0
    let diskPct = disk.total > 0 ? round1(Double(disk.used) / Double(disk.total) * 100) : 0
    return LiveMetrics(
      ramPercent: usedPct,
      ramAvailablePercent: availPct,
      ramUsed: mem.used,
      ramTotal: mem.total,
      ramAvailable: mem.available,
      pressure: pressureLevel(),
      swapUsed: swap.used,
      swapTotal: swap.total,
      cpuPercent: round1(cpu),
      gpuPercent: gpu.map { round1($0) },
      diskFree: disk.free,
      diskTotal: disk.total,
      diskUsedPercent: diskPct,
      load1: round1(load.0),
      load5: round1(load.1),
      load15: round1(load.2),
      thermalSummary: thermal,
      sampledAt: Date()
    )
  }

  // MARK: - Memory (mach)

  /// used = total − available; available includes inactive cache (reclaimable after apps quit).
  private static func memory() -> (used: UInt64, available: UInt64, total: UInt64) {
    let total = ProcessInfo.processInfo.physicalMemory
    var stats = vm_statistics64()
    var count = mach_msg_type_number_t(
      MemoryLayout<vm_statistics64_data_t>.stride / MemoryLayout<integer_t>.stride
    )
    let kr = withUnsafeMutablePointer(to: &stats) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
        host_statistics64(mach_host_self(), HOST_VM_INFO64, $0, &count)
      }
    }
    guard kr == KERN_SUCCESS else { return (0, 0, total) }
    let page = UInt64(vm_kernel_page_size)
    let available = (
      UInt64(stats.free_count)
        + UInt64(stats.inactive_count)
        + UInt64(stats.speculative_count)
        + UInt64(stats.purgeable_count)
    ) * page
    let cappedAvail = min(available, total)
    let used = total > cappedAvail ? total - cappedAvail : 0
    return (used, cappedAvail, total)
  }

  /// Soft reclaim after apps quit: briefly allocate+touch RAM to push inactive/compressed
  /// pages toward free, then release. No sudo / AppleScript.
  @discardableResult
  static func softReclaimCache(seconds: Int = 2) -> String {
    let total = ProcessInfo.processInfo.physicalMemory
    // Light: ~12% of RAM, max 800 MB — nudge caches without thrashing an 8GB machine.
    let budget = min(UInt64(800_000_000), total * 12 / 100)
    let chunk = 4 * 1024 * 1024
    var ptrs: [UnsafeMutableRawPointer] = []
    ptrs.reserveCapacity(Int(budget / UInt64(chunk)) + 1)
    var got: UInt64 = 0
    while got + UInt64(chunk) <= budget {
      guard let p = malloc(chunk) else { break }
      memset(p, 1, 4096) // touch first page of each chunk (lighter than full memset)
      ptrs.append(p)
      got += UInt64(chunk)
    }
    let hold = TimeInterval(max(1, min(3, seconds)))
    Thread.sleep(forTimeInterval: hold)
    for p in ptrs { free(p) }
    ptrs.removeAll(keepingCapacity: false)
    return got > 0 ? "ok" : "noop"
  }

  private static func pressureLevel() -> String {
    var level: Int32 = 0
    var size = MemoryLayout<Int32>.size
    guard sysctlbyname("kern.memorystatus_vm_pressure_level", &level, &size, nil, 0) == 0 else {
      return "unknown"
    }
    switch level {
    case 0: return "normal"
    case 1: return "warning"
    case 2: return "urgent"
    case 4...: return "critical"
    default: return "unknown"
    }
  }

  private static func swapUsage() -> (used: UInt64, total: UInt64) {
    var xsw = xsw_usage()
    var size = MemoryLayout<xsw_usage>.size
    guard sysctlbyname("vm.swapusage", &xsw, &size, nil, 0) == 0 else { return (0, 0) }
    return (UInt64(xsw.xsu_used), UInt64(xsw.xsu_total))
  }

  // MARK: - CPU (host_processor_info delta)

  private static func cpuPercent() -> Double {
    var numCpu: natural_t = 0
    var infoArray: processor_info_array_t?
    var infoCount: mach_msg_type_number_t = 0
    let kr = host_processor_info(
      mach_host_self(),
      PROCESSOR_CPU_LOAD_INFO,
      &numCpu,
      &infoArray,
      &infoCount
    )
    guard kr == KERN_SUCCESS, let infoArray, numCpu > 0 else { return 0 }

    defer {
      let byteSize = vm_size_t(infoCount) * vm_size_t(MemoryLayout<integer_t>.stride)
      vm_deallocate(mach_task_self_, vm_address_t(bitPattern: infoArray), byteSize)
    }

    let cpuLoad = UnsafeRawPointer(infoArray).bindMemory(
      to: processor_cpu_load_info.self,
      capacity: Int(numCpu)
    )
    var ticks: [UInt32] = []
    ticks.reserveCapacity(Int(numCpu) * 4)
    for i in 0..<Int(numCpu) {
      let c = cpuLoad[i].cpu_ticks
      ticks.append(c.0) // USER
      ticks.append(c.1) // SYSTEM
      ticks.append(c.2) // IDLE
      ticks.append(c.3) // NICE
    }

    defer { prevCpu = ticks }

    guard prevCpu.count == ticks.count, !prevCpu.isEmpty else {
      // First sample — no delta yet; use loadavg as soft proxy once.
      let la = loadAverage().0
      let n = Double(ProcessInfo.processInfo.processorCount)
      return min(100, (la / max(n, 1)) * 100)
    }

    var user: UInt64 = 0
    var system: UInt64 = 0
    var idle: UInt64 = 0
    var nice: UInt64 = 0
    for i in stride(from: 0, to: ticks.count, by: 4) {
      user += UInt64(ticks[i] &- prevCpu[i])
      system += UInt64(ticks[i + 1] &- prevCpu[i + 1])
      idle += UInt64(ticks[i + 2] &- prevCpu[i + 2])
      nice += UInt64(ticks[i + 3] &- prevCpu[i + 3])
    }
    let total = user + system + idle + nice
    guard total > 0 else { return 0 }
    return Double(user + system + nice) / Double(total) * 100
  }

  // MARK: - Disk / load / thermal

  private static func diskRoot() -> (free: UInt64, used: UInt64, total: UInt64) {
    var s = statfs()
    guard statfs("/", &s) == 0 else { return (0, 0, 0) }
    let bsize = UInt64(s.f_bsize)
    let total = UInt64(s.f_blocks) * bsize
    let free = UInt64(s.f_bavail) * bsize
    let used = total > free ? total - free : 0
    return (free, used, total)
  }

  private static func loadAverage() -> (Double, Double, Double) {
    var la = [Double](repeating: 0, count: 3)
    getloadavg(&la, 3)
    return (la[0], la[1], la[2])
  }

  private static func thermalStateLabel() -> String {
    switch ProcessInfo.processInfo.thermalState {
    case .nominal: return "Nominal"
    case .fair: return "Fair"
    case .serious: return "Serious"
    case .critical: return "Critical"
    @unknown default: return "Nominal"
    }
  }

  // MARK: - Heavy (menu open only)

  private static func run(_ path: String, _ args: [String], timeout: TimeInterval = 1.2) -> String {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: path)
    p.arguments = args
    let out = Pipe()
    p.standardOutput = out
    p.standardError = Pipe()
    do {
      try p.run()
    } catch {
      return ""
    }
    let deadline = Date().addingTimeInterval(timeout)
    while p.isRunning && Date() < deadline {
      Thread.sleep(forTimeInterval: 0.02)
    }
    if p.isRunning { p.terminate() }
    let data = out.fileHandleForReading.readDataToEndOfFile()
    return String(data: data, encoding: .utf8) ?? ""
  }

  private static func gpuUtilization() -> Double? {
    let text = run("/usr/sbin/ioreg", ["-r", "-d", "1", "-w", "0", "-c", "IOAccelerator"])
    guard let m = text.range(of: #""Device Utilization %"\s*=\s*([\d.]+)"#, options: .regularExpression) else {
      return nil
    }
    let slice = String(text[m])
    guard let num = slice.split(separator: "=").last?.trimmingCharacters(in: .whitespaces),
          let v = Double(num) else { return nil }
    return v
  }

  private static func batteryCelsius() -> Double? {
    let text = run("/usr/sbin/ioreg", ["-r", "-c", "AppleSmartBattery", "-l"])
    guard let m = text.range(of: #""Temperature"\s*=\s*(\d+)"#, options: .regularExpression) else {
      return nil
    }
    let slice = String(text[m])
    guard let num = slice.split(separator: "=").last?.trimmingCharacters(in: .whitespaces),
          let raw = Double(num) else { return nil }
    return raw / 100
  }
}

/// After Chrome (etc.) quits, wait a bit then soft-reclaim inactive/compressed cache.
enum MemoryReclaimWatcher {
  private static var timer: Timer?
  private static var chromeWasRunning = false
  private static var chromeQuitAt: Date?
  private static var lastReclaimAt: Date?
  /// Wait after Chrome exits before reclaiming.
  private static let quitGrace: TimeInterval = 45
  private static let reclaimCooldown: TimeInterval = 180

  static func start() {
    stop()
    let t = Timer(timeInterval: 20, repeats: true) { _ in
      DispatchQueue.global(qos: .utility).async { tick() }
    }
    t.tolerance = 8
    RunLoop.main.add(t, forMode: .default)
    timer = t
    DispatchQueue.global(qos: .utility).async { tick() }
  }

  static func stop() {
    timer?.invalidate()
    timer = nil
  }

  private static func chromeRunning() -> Bool {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
    p.arguments = ["-x", "Google Chrome"]
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    do {
      try p.run()
    } catch {
      return false
    }
    let g = DispatchGroup()
    g.enter()
    DispatchQueue.global(qos: .utility).async {
      p.waitUntilExit()
      g.leave()
    }
    if g.wait(timeout: .now() + 1) == .timedOut {
      p.terminate()
      return false
    }
    return p.terminationStatus == 0
  }

  private static func tick() {
    let running = chromeRunning()
    if running {
      chromeWasRunning = true
      chromeQuitAt = nil
      return
    }
    guard chromeWasRunning else { return }
    if chromeQuitAt == nil {
      chromeQuitAt = Date()
      // Immediate display refresh so available RAM updates as soon as Chrome is gone
      DispatchQueue.main.async {
        NotificationCenter.default.post(name: .macctlDidSoftReclaimMemory, object: nil)
      }
      return
    }
    guard let quitAt = chromeQuitAt, Date().timeIntervalSince(quitAt) >= quitGrace else { return }
    if let last = lastReclaimAt, Date().timeIntervalSince(last) < reclaimCooldown { return }
    chromeWasRunning = false
    chromeQuitAt = nil
    lastReclaimAt = Date()
    _ = MetricsSampler.softReclaimCache(seconds: 2)
    DispatchQueue.main.async {
      NotificationCenter.default.post(name: .macctlDidSoftReclaimMemory, object: nil)
    }
  }
}

extension Notification.Name {
  static let macctlDidSoftReclaimMemory = Notification.Name("macctlDidSoftReclaimMemory")
}
