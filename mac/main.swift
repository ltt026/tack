// Tack for Mac: a thin native window around the same web app.
// The app's files ship inside it. Requests to /api go to your server and /lm to LM Studio on this Mac.
import AppKit
import Carbon.HIToolbox
import ServiceManagement
import UserNotifications
import WebKit

let store = UserDefaults.standard
#if TESTING // only in the copy GitHub tests, never in the download
let env = ProcessInfo.processInfo.environment
#endif

/// Serves tack://app/... from the bundle, and passes /api and /lm on without browser cross-site limits.
final class Files: NSObject, WKURLSchemeHandler {
  let root = Bundle.main.resourceURL!.appendingPathComponent("web")
  let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8", "png": "image/png", "webmanifest": "application/manifest+json"]
  var tasks: [ObjectIdentifier: URLSessionTask] = [:]
  let net: URLSession = { let c = URLSessionConfiguration.ephemeral; c.timeoutIntervalForRequest = 130; c.httpCookieStorage = nil; return URLSession(configuration: c) }()

  func webView(_ view: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url else { return }
    if url.path.hasPrefix("/api/") { return forward(task, to: store.string(forKey: "server") ?? "", path: url.path, url) }
    if url.path.hasPrefix("/lm/") { return forward(task, to: "http://localhost:1234", path: String(url.path.dropFirst(3)), url) }
    var path = url.path == "/" ? "/index.html" : url.path; if path == "/board" { path = "/board.html" }
    let file = root.appendingPathComponent(path).standardizedFileURL
    guard file.path.hasPrefix(root.standardizedFileURL.path + "/"), let data = try? Data(contentsOf: file) else { return reply(task, 404, [:], Data()) }
    reply(task, 200, ["Content-Type": types[file.pathExtension] ?? "application/octet-stream", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; base-uri 'none'"], data)
  }
  func forward(_ task: WKURLSchemeTask, to base: String, path: String, _ url: URL) {
    guard var c = URLComponents(string: base) else { return reply(task, 502, [:], Data()) }
    c.path = path; c.percentEncodedQuery = url.query
    guard let target = c.url else { return reply(task, 502, [:], Data()) }
    var r = URLRequest(url: target); r.httpMethod = task.request.httpMethod; r.httpBody = task.request.httpBody
    if let s = task.request.httpBodyStream, r.httpBody == nil { r.httpBody = read(s) }
    for h in ["Authorization", "Content-Type"] { if let v = task.request.value(forHTTPHeaderField: h) { r.setValue(v, forHTTPHeaderField: h) } }
    let id = ObjectIdentifier(task)
    let t = net.dataTask(with: r) { [weak self] data, response, error in
      DispatchQueue.main.async {
        guard let self, self.tasks.removeValue(forKey: id) != nil else { return } // the page gave up on it
        if let h = response as? HTTPURLResponse { self.reply(task, h.statusCode, ["Content-Type": h.value(forHTTPHeaderField: "Content-Type") ?? "application/json"], data ?? Data()) }
        else { task.didFailWithError(error ?? URLError(.cannotConnectToHost)) }
      }
    }
    tasks[id] = t; t.resume()
  }
  func read(_ s: InputStream) -> Data { s.open(); defer { s.close() }; var out = Data(), buf = [UInt8](repeating: 0, count: 65536); while true { let n = s.read(&buf, maxLength: buf.count); if n <= 0 { break }; out.append(buf, count: n) }; return out }
  func reply(_ task: WKURLSchemeTask, _ code: Int, _ headers: [String: String], _ data: Data) {
    task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: code, httpVersion: "HTTP/1.1", headerFields: headers)!); task.didReceive(data); task.didFinish()
  }
  func webView(_ view: WKWebView, stop task: WKURLSchemeTask) { tasks.removeValue(forKey: ObjectIdentifier(task))?.cancel() }
}

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, UNUserNotificationCenterDelegate {
  var window: NSWindow!, web: WKWebView!, bar: NSStatusItem!, hotKey: EventHotKeyRef?
  let files = Files()

  func applicationDidFinishLaunching(_ n: Notification) {
    #if TESTING
    store.set(env["TACK_SERVER"]!, forKey: "server")
    #endif
    menus()
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 700), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Tack"; window.minSize = NSSize(width: 380, height: 420); window.isReleasedWhenClosed = false; window.center(); window.setFrameAutosaveName("main")
    bar = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    bar.button?.image = NSImage(systemSymbolName: "checkmark.circle", accessibilityDescription: "Tack"); bar.button?.imagePosition = .imageLeading; bar.button?.target = self; bar.button?.action = #selector(flip)
    registerHotKey()
    if Bundle.main.bundleIdentifier != nil { UNUserNotificationCenter.current().delegate = self }
    if store.string(forKey: "server") == nil { askServer(nil) } else { load() }
    show()
  }
  func load() {
    let c = WKWebViewConfiguration(), server = store.string(forKey: "server") ?? ""
    c.setURLSchemeHandler(files, forURLScheme: "tack"); c.userContentController.add(self, name: "tack")
    let json = String(data: try! JSONSerialization.data(withJSONObject: [server]), encoding: .utf8)!
    c.userContentController.addUserScript(WKUserScript(source: "window.TACK={server:\(json)[0],send:(k,v)=>webkit.messageHandlers.tack.postMessage({k,v})};crypto.randomUUID||(crypto.randomUUID=()=>{const b=crypto.getRandomValues(new Uint8Array(16));b[6]=b[6]&15|64;b[8]=b[8]&63|128;return[...b].map((x,i)=>([4,6,8,10].includes(i)?'-':'')+x.toString(16).padStart(2,'0')).join('')});", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web = WKWebView(frame: .zero, configuration: c); web.navigationDelegate = self; web.uiDelegate = self; web.setValue(false, forKey: "drawsBackground"); web.allowsMagnification = false
    if #available(macOS 13.3, *) { web.isInspectable = true }
    window.contentView = web; window.backgroundColor = NSColor(name: nil) { $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(red: 0.059, green: 0.082, blue: 0.094, alpha: 1) : NSColor(red: 0.953, green: 0.965, blue: 0.969, alpha: 1) }
    web.load(URLRequest(url: URL(string: "tack://app/")!)); window.makeFirstResponder(web)
    #if TESTING
    DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [self] in
      let test = try! String(contentsOfFile: env["TACK_TEST"]!, encoding: .utf8)
      web.callAsyncJavaScript(test, arguments: ["key": env["TACK_KEY"]!], in: nil, in: .page) { r in
        switch r { case .success(let v): print("RESULT \(v ?? "")"); case .failure(let e): print("RESULT FAIL \((e as NSError).userInfo)") }
        print("menu bar: \(self.bar.button?.title ?? "-"), window open: \(self.window.isVisible)")
        self.web.takeSnapshot(with: nil) { img, _ in
          if let t = img?.tiffRepresentation, let b = NSBitmapImageRep(data: t)?.representation(using: .png, properties: [:]) { try? b.write(to: URL(fileURLWithPath: env["TACK_SHOT"]!)) }
          fflush(stdout); exit(0)
        }
      }
    }
    #endif
  }

  // ---- first run ----
  @objc func askServer(_ sender: Any?) {
    let a = NSAlert(); a.messageText = "Your Tack address"; a.informativeText = "The https:// address that setup.sh gave you. You'll link this app with a code from another device next."; a.addButton(withTitle: "Continue"); a.addButton(withTitle: sender == nil ? "Quit" : "Cancel")
    let f = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24)); f.placeholderString = "https://tack.example.workers.dev"; f.stringValue = store.string(forKey: "server") ?? ""; a.accessoryView = f; a.window.initialFirstResponder = f
    while true {
      guard a.runModal() == .alertFirstButtonReturn else { if sender == nil { NSApp.terminate(nil) }; return }
      var s = f.stringValue.trimmingCharacters(in: .whitespacesAndNewlines); if !s.contains("://") { s = "https://" + s }
      if let u = URL(string: s), let h = u.host, u.scheme == "https" || h == "localhost" || h == "127.0.0.1" { store.set("\(u.scheme!)://\(h)\(u.port.map { ":\($0)" } ?? "")", forKey: "server"); return load() }
      a.informativeText = "That doesn't look like a web address. It should start with https://"
    }
  }

  // ---- messages from the page ----
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    guard m.frameInfo.isMainFrame, let d = m.body as? [String: Any], let k = d["k"] as? String else { return }
    switch k {
    case "badge": let n = d["v"] as? Int ?? 0; bar.button?.title = n > 0 ? " \(n)" : ""; NSApp.dockTile.badgeLabel = n > 0 ? "\(n)" : nil
    case "alerts": schedule(d["v"] as? [[String: Any]] ?? [])
    case "notify": UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { ok, _ in DispatchQueue.main.async { self.js("window.TACK.allowed && window.TACK.allowed(\(ok))") } }
    case "login": try? (d["v"] as? Bool ?? false) ? SMAppService.mainApp.register() : SMAppService.mainApp.unregister()
    default: break
    }
  }
  /// macOS holds the next reminders itself, so they arrive even when Tack isn't running.
  func schedule(_ list: [[String: Any]]) {
    let c = UNUserNotificationCenter.current(); c.removeAllPendingNotificationRequests()
    for a in list.prefix(60) {
      guard let at = a["at"] as? Double, let title = a["title"] as? String, let id = a["id"] as? String, at / 1000 > Date().timeIntervalSince1970 else { continue }
      let n = UNMutableNotificationContent(); n.title = title; n.body = a["body"] as? String ?? ""; n.sound = .default; n.userInfo = ["id": id]
      c.add(UNNotificationRequest(identifier: "\(id)@\(Int(at))", content: n, trigger: UNTimeIntervalNotificationTrigger(timeInterval: max(1, at / 1000 - Date().timeIntervalSince1970), repeats: false)))
    }
  }
  func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) { done([.banner, .sound]) }
  func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    let id = (r.notification.request.content.userInfo["id"] as? String ?? "").filter { $0.isLetter || $0.isNumber || "-~".contains($0) }
    DispatchQueue.main.async { self.show(); self.js("location.hash='t=\(id)'") }; done()
  }
  func js(_ s: String) { web?.evaluateJavaScript(s, completionHandler: nil) }

  // ---- window, menu bar, shortcut ----
  func show() { NSApp.activate(ignoringOtherApps: true); window.makeKeyAndOrderFront(nil) }
  @objc func flip() { if window.isVisible && NSApp.isActive { window.orderOut(nil) } else { show() } }
  @objc func quickAdd() { show(); js("location.hash='new'") }
  func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows v: Bool) -> Bool { show(); return true }
  func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
  func registerHotKey() { // Control Option T, from anywhere
    var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in DispatchQueue.main.async { (NSApp.delegate as? App)?.quickAdd() }; return noErr }, 1, &spec, nil, nil)
    RegisterEventHotKey(UInt32(kVK_ANSI_T), UInt32(controlKey | optionKey), EventHotKeyID(signature: OSType(0x5441434B), id: 1), GetApplicationEventTarget(), 0, &hotKey)
  }
  func menus() {
    let main = NSMenu()
    func add(_ title: String, _ items: [NSMenuItem]) { let i = NSMenuItem(), m = NSMenu(title: title); items.forEach(m.addItem); i.submenu = m; main.addItem(i) }
    func item(_ t: String, _ s: Selector, _ k: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem { let i = NSMenuItem(title: t, action: s, keyEquivalent: k); i.keyEquivalentModifierMask = mods; return i }
    add("Tack", [item("About Tack", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), .separator(), item("Change Server Address…", #selector(askServer(_:)), ""), .separator(), item("Hide Tack", #selector(NSApplication.hide(_:)), "h"), item("Quit Tack", #selector(NSApplication.terminate(_:)), "q")])
    add("File", [item("New Task", #selector(quickAdd), "n"), item("Close", #selector(NSWindow.performClose(_:)), "w")])
    add("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(), item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a")])
    add("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Reload", #selector(reload), "r")])
    NSApp.mainMenu = main
  }
  @objc func reload() { web?.load(URLRequest(url: URL(string: "tack://app/")!)) }

  // ---- links, dialogs, files ----
  func webView(_ v: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let u = a.request.url else { return decisionHandler(.cancel) }
    if a.shouldPerformDownload { return decisionHandler(.download) }
    if u.scheme == "tack" || u.scheme == "about" || u.scheme == "blob" { return decisionHandler(.allow) }
    outside(u); decisionHandler(.cancel)
  }
  func webView(_ v: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { if let u = a.request.url { outside(u) }; return nil }
  func outside(_ u: URL) { if ["https", "http", "mailto"].contains(u.scheme ?? "") { NSWorkspace.shared.open(u) } }
  func webViewWebContentProcessDidTerminate(_ v: WKWebView) { reload() }
  func webView(_ v: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping () -> Void) { let a = NSAlert(); a.messageText = m; a.runModal(); done() }
  func webView(_ v: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (Bool) -> Void) { let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel"); done(a.runModal() == .alertFirstButtonReturn) }
  func webView(_ v: WKWebView, runJavaScriptTextInputPanelWithPrompt m: String, defaultText t: String?, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (String?) -> Void) {
    let a = NSAlert(); a.messageText = m; a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancel"); let i = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24)); i.stringValue = t ?? ""; a.accessoryView = i; a.window.initialFirstResponder = i; done(a.runModal() == .alertFirstButtonReturn ? i.stringValue : nil)
  }
  func webView(_ v: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping ([URL]?) -> Void) { let o = NSOpenPanel(); o.allowsMultipleSelection = p.allowsMultipleSelection; done(o.runModal() == .OK ? o.urls : nil) }
  func webView(_ v: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
  func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename n: String, completionHandler done: @escaping (URL?) -> Void) { let s = NSSavePanel(); s.nameFieldStringValue = n; let ok = s.runModal() == .OK; if ok, let u = s.url { try? FileManager.default.removeItem(at: u) }; done(ok ? s.url : nil) }
}

let app = NSApplication.shared, delegate = App()
app.delegate = delegate; app.setActivationPolicy(.regular); app.run()
