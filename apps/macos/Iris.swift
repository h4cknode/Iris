// Iris in the menu bar of a Mac: the minder of the hearth (see src/runtime/place.ts).
//
// macOS gives what an agent needs to act on the machine, control of other apps, the screen,
// accessibility, to the app at the root of the process that asks. Lit from a terminal, Iris
// has what that terminal was given, and loses it when it is lit from another. So this app
// lights the keeper itself, as its own child: what the person grants to Iris holds whoever
// uses the command line, and is asked for under Iris's own name.
//
// It does little else. It keeps one keeper up (`iris up`, through the person's shell), lights
// it again when it leaves, leaves it unlit while a rest is asked for, and says how things stand
// in a menu. From the menu it also opens the observer (apps/observer/), the page that shows the
// log, starting it when nothing answers there yet. It has no window and no place in the Dock.
//
// It is one file, longer than Iris's own, so that one command of the compiler builds it and
// no project has to be kept: apps/macos/build.sh.

import AppKit
import ApplicationServices
import ServiceManagement

let files = FileManager.default
let given = ProcessInfo.processInfo.environment
let bundled = Bundle.main.infoDictionary ?? [:]

// Where Iris's home is, and the two programs a keeper is: set when the app is built, and
// by the environment when it is tried against a home of its own.
func setting(_ name: String, _ key: String) -> String {
  return given[name] ?? (bundled[key] as? String) ?? ""
}
let home = given["IRIS_HOME"].flatMap { $0.isEmpty ? nil : $0 } ?? NSHomeDirectory() + "/.iris"
let bun = setting("IRIS_BUN", "IrisBun")
let cli = setting("IRIS_CLI", "IrisCLI")
let observer = setting("IRIS_OBSERVER", "IrisObserver")
let place = home + "/up.pid"

// The live process a file of the place names, when the file was renewed lately: fifteen
// seconds, as src/runtime/place.ts has it.
func named(_ path: String) -> pid_t? {
  guard let changed = (try? files.attributesOfItem(atPath: path))?[.modificationDate] as? Date,
        Date().timeIntervalSince(changed) <= 15,
        let text = try? String(contentsOfFile: path, encoding: .utf8),
        let pid = pid_t(text.split(separator: " ").first ?? ""), pid > 0,
        kill(pid, 0) == 0 || errno == EPERM
  else { return nil }
  return pid
}

/// The hearth as this app minds it: one keeper of its own, lit again whenever it leaves.
final class Hearth {
  private var keeper: Process?
  private var litAt = Date.distantPast
  private var falls = 0
  private var notBefore = Date.distantPast
  private var renewed = Date.distantPast
  private(set) var words = "starting"
  private(set) var up = false

  var resting: Bool { files.fileExists(atPath: place + ".rest") }

  func rest(_ on: Bool) {
    if on {
      files.createFile(atPath: place + ".rest", contents: nil)
    } else {
      try? files.removeItem(atPath: place + ".rest")
    }
  }

  /// Ask a keeper to leave, the one way every system has: a file beside its place that names it.
  func dismiss(_ pid: pid_t) {
    try? String(pid).write(toFile: place + ".leave", atomically: true, encoding: .utf8)
  }

  /// Ask this app's keeper to leave. It is lit again at once, unless a rest was asked for.
  func relight() {
    if let mine = keeper, mine.isRunning {
      dismiss(mine.processIdentifier)
    }
  }

  // Say that this app minds the place, and keep saying so: the file is renewed like the place.
  private func mind() {
    let file = place + ".minder"
    if named(file) != getpid() {
      try? "\(getpid()) Iris.app".write(toFile: file, atomically: true, encoding: .utf8)
      renewed = Date()
    } else if Date().timeIntervalSince(renewed) >= 3 {
      try? files.setAttributes([.modificationDate: Date()], ofItemAtPath: file)
      renewed = Date()
    }
  }

  /// One look, once a second: who holds the place, and what is to be done about it.
  func tick() {
    mind()
    let mine = keeper?.isRunning == true ? keeper?.processIdentifier : nil
    let held = named(place)
    up = false
    if resting {
      // Asked from the menu or by `iris down`. Whoever is still there is asked to leave.
      for pid in Set([mine, held].compactMap { $0 }) {
        dismiss(pid)
      }
      words = mine == nil && held == nil ? "down, until you start it or use Iris" : "going down"
    } else if let mine {
      up = held == mine
      words = up ? "up" : "starting"
      if up && Date().timeIntervalSince(litAt) > 30 {
        falls = 0
      }
    } else if let held {
      // Lit by somebody else, a terminal say. It must be this app's own to have what it was given.
      dismiss(held)
      words = "taking over from process \(held)"
    } else if Date() >= notBefore {
      light()
    }
  }

  // Light a keeper through the person's own shell, so that what the agents run finds what a
  // terminal would find. What it says goes where the command line puts it: up.log in the home.
  private func light() {
    guard files.isExecutableFile(atPath: bun), files.fileExists(atPath: cli) else {
      words = "not set up: build the app again with apps/macos/build.sh"
      return
    }
    let log = home + "/up.log"
    if !files.fileExists(atPath: log) {
      files.createFile(atPath: log, contents: nil)
    }
    let out = FileHandle(forWritingAtPath: log)
    out?.seekToEndOfFile()
    let run = Process()
    run.executableURL = URL(fileURLWithPath: "/bin/zsh")
    run.arguments = ["-lic", "exec \"$IRIS_BUN\" \"$IRIS_CLI\" up"]
    var around = given
    around["IRIS_BUN"] = bun
    around["IRIS_CLI"] = cli
    around["IRIS_MINDER"] = String(getpid())
    run.environment = around
    run.currentDirectoryURL = URL(fileURLWithPath: home)
    run.standardInput = FileHandle.nullDevice
    run.standardOutput = out ?? FileHandle.nullDevice
    run.standardError = out ?? FileHandle.nullDevice
    run.terminationHandler = { [weak self] _ in
      DispatchQueue.main.async { self?.fell() }
    }
    do {
      try run.run()
      keeper = run
      litAt = Date()
      words = "starting"
    } catch {
      words = "could not be lit: \(error.localizedDescription)"
      notBefore = Date().addingTimeInterval(10)
    }
  }

  // The keeper left. One that falls soon after it was lit is given longer each time, up to a
  // minute: something is wrong, and lighting it in a loop would only fill the log.
  private func fell() {
    let soon = Date().timeIntervalSince(litAt) < 10
    falls = soon ? falls + 1 : 0
    notBefore = Date().addingTimeInterval(soon ? min(60, pow(2, Double(falls))) : 1)
    keeper = nil
  }

  /// The app is closing: its keeper leaves with it, and nobody minds the place any more.
  func leave() {
    if let mine = keeper, mine.isRunning {
      dismiss(mine.processIdentifier)
      let patience = Date().addingTimeInterval(8)
      while mine.isRunning && Date() < patience {
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
      }
      if mine.isRunning {
        mine.terminate()
      }
    }
    abandon()
  }

  /// What leaving comes to, without the waiting: the keeper is asked to go, and the word that
  /// this app minds the place is taken back.
  func abandon() {
    if let mine = keeper, mine.isRunning {
      dismiss(mine.processIdentifier)
    }
    if named(place + ".minder") == getpid() {
      try? files.removeItem(atPath: place + ".minder")
    }
  }
}

/// Write one line in the log where what happens to Iris is said: up.log in the home.
func note(_ line: String) {
  if let log = FileHandle(forWritingAtPath: home + "/up.log") {
    log.seekToEndOfFile()
    log.write((line + "\n").data(using: .utf8) ?? Data())
    log.closeFile()
  }
}

/// The observer, the page that shows the log: started by this app when the person asks for it,
/// and ended with the app. It only reads the log, so it needs none of what the keeper was granted.
final class Watcher {
  static let address = URL(string: "http://127.0.0.1:4180/")!
  private var page: Process?

  // Whether an observer answers at the address, whoever started it: one lit from a terminal is
  // used as it is, and a second one could not take the same port.
  private func answers(_ then: @escaping (Bool) -> Void) {
    var ask = URLRequest(url: Watcher.address)
    ask.timeoutInterval = 1
    URLSession.shared.dataTask(with: ask) { _, reply, _ in
      DispatchQueue.main.async { then(reply != nil) }
    }.resume()
  }

  /// Show the page in the person's browser, starting the observer first when nothing answers.
  func open() {
    answers { [weak self] yes in
      if yes {
        NSWorkspace.shared.open(Watcher.address)
      } else {
        self?.start()
      }
    }
  }

  private func start() {
    guard files.isExecutableFile(atPath: bun), files.fileExists(atPath: observer) else {
      fail("the observer is not set up: build the app again with apps/macos/build.sh")
      return
    }
    if page?.isRunning != true {
      let run = Process()
      run.executableURL = URL(fileURLWithPath: bun)
      run.arguments = [observer]
      var around = given
      around["IRIS_HOME"] = home
      run.environment = around
      run.currentDirectoryURL = URL(fileURLWithPath: home)
      run.standardInput = FileHandle.nullDevice
      let out = FileHandle(forWritingAtPath: home + "/up.log")
      out?.seekToEndOfFile()
      run.standardOutput = out ?? FileHandle.nullDevice
      run.standardError = out ?? FileHandle.nullDevice
      do {
        try run.run()
        page = run
      } catch {
        fail("the observer could not be started: \(error.localizedDescription)")
        return
      }
    }
    wait(until: Date().addingTimeInterval(10))
  }

  // A page opened before the observer answers is an error page: it is opened once it does.
  private func wait(until: Date) {
    answers { [weak self] yes in
      if yes {
        NSWorkspace.shared.open(Watcher.address)
      } else if Date() < until && self?.page?.isRunning == true {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self?.wait(until: until) }
      } else {
        self?.fail("the observer did not answer: what it said is in up.log")
      }
    }
  }

  private func fail(_ why: String) {
    note("Iris.app: \(why).")
    let alert = NSAlert()
    alert.messageText = "The observer could not be opened"
    alert.informativeText = why.prefix(1).uppercased() + why.dropFirst() + "."
    alert.runModal()
  }

  /// The app is closing: an observer it started leaves with it.
  func leave() {
    if let mine = page, mine.isRunning {
      mine.terminate()
    }
  }
}

// What macOS has to grant for the agents to act on the machine, and whether it has. Each is
// asked for only when the person picks it here, so that nothing is asked while nobody is there:
// a question about another app that goes unanswered counts as a no.
enum Grant {
  static let apps = [
    (name: "System Events", bundleID: "com.apple.systemevents"),
    (name: "Google Chrome", bundleID: "com.google.Chrome")
  ]
  static let notRunning: OSStatus = -600

  static func automation(_ bundle: String, ask: Bool) -> OSStatus {
    let target = NSAppleEventDescriptor(bundleIdentifier: bundle)
    return AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, ask)
  }

  static func requestAutomation(_ bundle: String) {
    if automation(bundle, ask: false) == notRunning,
       let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) {
      let quietly = NSWorkspace.OpenConfiguration()
      quietly.activates = false
      NSWorkspace.shared.openApplication(at: url, configuration: quietly)
      Thread.sleep(forTimeInterval: 2)
    }
    _ = automation(bundle, ask: true)
  }

  static func description(_ status: OSStatus) -> String {
    switch status {
    case 0: return "granted"
    case -1743: return "denied: turn it on in Privacy Settings"
    case -1744: return "not asked yet"
    case notRunning: return "not running, so it cannot be asked"
    default: return "unknown (\(status))"
    }
  }
}

// A simple outline and two solid eyes stay distinct at the menu bar's actual size.
// AppKit tints this black-and-clear template for the current menu bar appearance.
private func irisMenuGlyph() -> NSImage {
  let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
    let outline = NSBezierPath()
    func point(_ x: CGFloat, _ y: CGFloat) -> NSPoint { NSPoint(x: x, y: y) }
    func curve(_ x: CGFloat, _ y: CGFloat, _ a: CGFloat, _ b: CGFloat, _ c: CGFloat, _ d: CGFloat) {
      outline.curve(to: point(x, y), controlPoint1: point(a, b), controlPoint2: point(c, d))
    }
    outline.move(to: point(5.3, 5.5))
    curve(5.1, 2.5, 4.2, 4.6, 4.2, 3.0)
    curve(7.2, 3.1, 5.9, 2.0, 6.8, 2.1)
    curve(9.0, 1.4, 7.5, 2.0, 8.1, 1.4)
    curve(10.8, 3.2, 10.0, 1.4, 10.6, 2.0)
    curve(12.8, 2.6, 11.5, 2.2, 12.3, 2.0)
    curve(13.0, 5.7, 13.7, 3.4, 13.8, 4.7)
    curve(15.4, 9.8, 14.7, 6.3, 15.9, 7.9)
    curve(15.7, 13.1, 16.5, 10.5, 16.7, 12.3)
    curve(13.2, 14.2, 15.0, 13.8, 14.5, 14.0)
    curve(9.8, 16.5, 12.6, 15.8, 11.3, 16.6)
    curve(7.2, 15.5, 8.7, 16.5, 7.8, 16.1)
    curve(3.7, 14.7, 5.7, 15.9, 4.6, 15.6)
    curve(3.2, 11.9, 2.9, 13.9, 2.9, 12.8)
    curve(2.6, 8.2, 1.8, 11.2, 1.5, 9.5)
    curve(5.3, 5.5, 3.3, 7.2, 4.1, 6.5)
    outline.close()
    outline.lineWidth = 1.15
    outline.lineJoinStyle = .round
    NSColor.black.setStroke()
    outline.stroke()
    NSColor.black.setFill()
    for x: CGFloat in [6.4, 10.0] {
      NSBezierPath(ovalIn: NSRect(x: x, y: 8.8, width: 1.7, height: 2.3)).fill()
    }
    return true
  }
  image.isTemplate = true
  image.accessibilityDescription = "Iris"
  return image
}

final class App: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
  private let hearth = Hearth()
  private let watcher = Watcher()
  private lazy var menuIcon = irisMenuGlyph()
  private var clock: Timer?
  private var signals: [DispatchSourceSignal] = []

  func applicationDidFinishLaunching(_ notification: Notification) {
    // One minder for a home. A second one would light a second keeper.
    if let other = named(place + ".minder"), other != getpid() {
      NSApp.terminate(nil)
      return
    }
    try? files.createDirectory(atPath: home, withIntermediateDirectories: true)
    // Opening the app is using Iris: a rest that was asked for is over.
    hearth.rest(false)
    let menu = NSMenu()
    menu.delegate = self
    item.menu = menu
    // In every mode of the run loop: a menu held open, or an alert, must not stop the minding.
    let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.look() }
    RunLoop.main.add(timer, forMode: .common)
    clock = timer
    look()
    // Ended by a signal, it leaves as it does from its menu: its keeper with it, and no stale
    // word. The signal is heard off the main thread and given a moment, so that an app which
    // cannot get to its own quitting still leaves the place in order.
    for number in [SIGTERM, SIGINT] {
      signal(number, SIG_IGN)
      let source = DispatchSource.makeSignalSource(signal: number, queue: .global())
      source.setEventHandler { [weak self] in
        DispatchQueue.main.async { NSApp.terminate(nil) }
        DispatchQueue.global().asyncAfter(deadline: .now() + 12) {
          self?.watcher.leave()
          self?.hearth.abandon()
          exit(0)
        }
      }
      source.resume()
      signals.append(source)
    }
  }

  // Nothing is opened with this app. Without this, a file named when it is started, or dropped
  // on it, is answered with an alert that holds the whole app until somebody clicks. It is said
  // in the log instead, where what happens to Iris is said.
  func application(_ application: NSApplication, open urls: [URL]) {
    let named = urls.map { $0.path }.joined(separator: ", ")
    note("Iris.app was asked to open \(named): it opens nothing.")
  }

  func applicationWillTerminate(_ notification: Notification) {
    watcher.leave()
    hearth.leave()
  }

  private func look() {
    hearth.tick()
    item.button?.image = menuIcon
    item.button?.toolTip = "Iris is \(hearth.words)"
  }

  // The menu is made when it is opened, so that it says how things stand at that moment.
  func menuNeedsUpdate(_ menu: NSMenu) {
    menu.removeAllItems()
    menu.addItem(withTitle: "Iris is \(hearth.words)", action: nil, keyEquivalent: "")
    menu.addItem(.separator())
    if hearth.resting {
      menu.addItem(entry("Start", #selector(start)))
    } else {
      menu.addItem(entry("Restart", #selector(restart)))
      menu.addItem(entry("Stop", #selector(stop)))
    }
    menu.addItem(.separator())
    menu.addItem(entry("Open Observer", #selector(openObserver)))
    menu.addItem(.separator())
    let grants = NSMenuItem(title: "Permissions", action: nil, keyEquivalent: "")
    grants.submenu = permissions()
    menu.addItem(grants)
    let login = entry("Open at Login", #selector(atLogin))
    login.state = SMAppService.mainApp.status == .enabled ? .on : .off
    menu.addItem(login)
    menu.addItem(entry("Show Log", #selector(showLog)))
    menu.addItem(.separator())
    menu.addItem(entry("Quit Iris", #selector(quit)))
  }

  private func permissions() -> NSMenu {
    let menu = NSMenu()
    let trusted = AXIsProcessTrusted() ? "granted" : "not granted"
    menu.addItem(entry("Accessibility: \(trusted)", #selector(askAccessibility)))
    let seen = CGPreflightScreenCaptureAccess() ? "granted" : "not granted"
    menu.addItem(entry("Screen Recording: \(seen)", #selector(askScreen)))
    for (at, app) in Grant.apps.enumerated() {
      let status = Grant.automation(app.bundleID, ask: false)
      let line = entry("Control \(app.name): \(Grant.description(status))", #selector(askAutomation(_:)))
      line.tag = at
      menu.addItem(line)
    }
    menu.addItem(.separator())
    menu.addItem(entry("Open Privacy Settings…", #selector(openSettings)))
    return menu
  }

  private func entry(_ title: String, _ action: Selector) -> NSMenuItem {
    let made = NSMenuItem(title: title, action: action, keyEquivalent: "")
    made.target = self
    return made
  }

  @objc private func start() {
    hearth.rest(false)
    look()
  }

  @objc private func stop() {
    hearth.rest(true)
    look()
  }

  @objc private func restart() {
    hearth.relight()
  }

  @objc private func askAccessibility() {
    let prompt = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    _ = AXIsProcessTrustedWithOptions(prompt)
  }

  @objc private func askScreen() {
    _ = CGRequestScreenCaptureAccess()
  }

  // Asking waits for the person's answer, so it is not done where the menu is drawn. System
  // Events runs only when something talks to it: it is started first, to have somebody to ask.
  @objc private func askAutomation(_ sender: NSMenuItem) {
    let app = Grant.apps[sender.tag]
    DispatchQueue.global().async { Grant.requestAutomation(app.bundleID) }
  }

  @objc private func openSettings() {
    let pane = "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"
    if let url = URL(string: pane) {
      NSWorkspace.shared.open(url)
    }
  }

  @objc private func atLogin() {
    let service = SMAppService.mainApp
    if service.status == .enabled {
      try? service.unregister()
    } else {
      try? service.register()
    }
  }

  @objc private func openObserver() {
    watcher.open()
  }

  @objc private func showLog() {
    NSWorkspace.shared.open(URL(fileURLWithPath: home + "/up.log"))
  }

  @objc private func quit() {
    NSApp.terminate(nil)
  }
}

// Settings requests exit before creating a second menu item or touching the keeper.
if CommandLine.arguments.dropFirst().first == "--settings" {
  let args = Array(CommandLine.arguments.dropFirst(2))
  var reply: [String: String]
  do {
    switch args.first {
    case "login":
      let service = SMAppService.mainApp
      switch args.dropFirst().first {
      case "on": if service.status != .enabled { try service.register() }
      case "off": if service.status != .notRegistered { try service.unregister() }
      case nil: break
      default: throw NSError(domain: "Iris", code: 1, userInfo: [NSLocalizedDescriptionKey: "Choose on or off."])
      }
      let states: [SMAppService.Status: String] = [.enabled: "on", .notRegistered: "off",
        .requiresApproval: "requires approval in System Settings", .notFound: "not found"]
      reply = ["result": states[service.status] ?? "unknown"]
    case "permissions":
      switch args.dropFirst().first {
      case "accessibility":
        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
      case "screen": _ = CGRequestScreenCaptureAccess()
      case "system-events": Grant.requestAutomation(Grant.apps[0].bundleID)
      case "chrome": Grant.requestAutomation(Grant.apps[1].bundleID)
      case nil: break
      default: throw NSError(domain: "Iris", code: 1, userInfo: [NSLocalizedDescriptionKey: "Unknown permission."])
      }
      var lines = ["Accessibility: " + (AXIsProcessTrusted() ? "granted" : "not granted"),
        "Screen Recording: " + (CGPreflightScreenCaptureAccess() ? "granted" : "not granted")]
      for target in Grant.apps {
        lines.append(target.name + ": " + Grant.description(Grant.automation(target.bundleID, ask: false)))
      }
      reply = ["result": lines.joined(separator: "\n")]
    default:
      throw NSError(domain: "Iris", code: 1, userInfo: [NSLocalizedDescriptionKey: "Choose login or permissions."])
    }
  } catch { reply = ["error": error.localizedDescription] }
  let data = try JSONSerialization.data(withJSONObject: reply)
  FileHandle.standardOutput.write(data)
  exit(reply["error"] == nil ? 0 : 1)
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
// No Dock icon and no window, whatever started it: the menu bar is all of it.
app.setActivationPolicy(.accessory)
app.run()
