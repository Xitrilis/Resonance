import Cocoa
import WebKit

final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

final class ServiceEngine: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    static let safariUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15"

    private let providerSource: String
    private let dataStore = WKWebsiteDataStore.default()

    private weak var engineContainer: NSView?
    private weak var rootContainer: NSView?

    private var playbackViews: [String: WKWebView] = [:]
    private var workerViews: [String: WKWebView] = [:]

    // Pending navigation waiters keyed by exact WKNavigation ObjectIdentifier (immune to cancelled-nav races!)
    private var navWaiters: [ObjectIdentifier: (Error?) -> Void] = [:]

    // In-app Service / Login overlay (zero external browser!)
    private var overlayContainer: NSView?
    private var overlayContentHost: NSView?
    private var overlayTitleLabel: NSTextField?
    private var overlayHintLabel: NSTextField?
    private var overlayBackButton: NSButton?
    private var overlayService: String?
    private var overlayMode: String?
    private var overlayMainView: WKWebView?
    private var overlayPopups: [WKWebView] = []
    private var overlayBorrowedPlayback: Bool = false
    private var loginPollTimer: Timer?

    // Events emitted back to UI JS
    var onProviderEvent: ((String, [String: Any]) -> Void)?
    var onAccountCleared: ((String) -> Void)?
    var onOverlayClosed: ((String, String, Bool) -> Void)?

    init(providerJS: String) {
        self.providerSource = providerJS
        super.init()
    }

    func attach(rootContainer: NSView, engineContainer: NSView) {
        self.rootContainer = rootContainer
        self.engineContainer = engineContainer
    }

    private func makeWebView(injectProvider: Bool, configuration existingConfig: WKWebViewConfiguration? = nil) -> WKWebView {
        let cfg = existingConfig ?? WKWebViewConfiguration()
        if existingConfig == nil {
            cfg.websiteDataStore = dataStore
        }
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.preferences.javaScriptCanOpenWindowsAutomatically = true
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true

        if injectProvider {
            let script = WKUserScript(source: providerSource, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
            cfg.userContentController.addUserScript(script)
            cfg.userContentController.add(WeakScriptHandler(self), name: "resonanceProvider")
        }

        let frame = engineContainer?.bounds ?? NSRect(x: 0, y: 0, width: 1060, height: 700)
        let wv = WKWebView(frame: frame.width > 100 ? frame : NSRect(x: 0, y: 0, width: 1060, height: 700), configuration: cfg)
        wv.customUserAgent = Self.safariUA
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.autoresizingMask = [.width, .height]
        return wv
    }

    func webView(for service: String, role: String) -> WKWebView {
        if role == "playback" {
            if let existing = playbackViews[service] { return existing }
            let wv = makeWebView(injectProvider: true)
            if let host = engineContainer {
                wv.frame = host.bounds
                host.addSubview(wv)
            }
            playbackViews[service] = wv
            return wv
        } else {
            let key = service + ":" + role
            if let existing = workerViews[key] { return existing }
            let wv = makeWebView(injectProvider: true)
            if let host = engineContainer {
                wv.frame = host.bounds
                host.addSubview(wv)
            }
            workerViews[key] = wv
            return wv
        }
    }

    func navigate(service: String, role: String, urlString: String, completion: @escaping ([String: Any]) -> Void) {
        guard let url = URL(string: urlString) else {
            completion(["ok": false, "error": "Invalid URL"])
            return
        }
        let wv = webView(for: service, role: role)

        var completed = false
        let finish: (Error?) -> Void = { error in
            guard !completed else { return }
            completed = true
            if let error = error { completion(["error": error.localizedDescription]); return }
            completion(["ok": true, "url": wv.url?.absoluteString ?? urlString])
        }

        if let nav = wv.load(URLRequest(url: url)) {
            let navID = ObjectIdentifier(nav)
            navWaiters[navID] = finish

            // Safety fallback so SPAs with streaming requests don't stall navigation
            DispatchQueue.main.asyncAfter(deadline: .now() + 8.0) { [weak self] in
                guard !completed else { return }
                self?.navWaiters.removeValue(forKey: navID)
                finish(URLError(.timedOut))
            }
        } else {
            finish(URLError(.badURL))
        }
    }

    func callProvider(service: String, role: String, message: [String: Any], completion: @escaping ([String: Any]) -> Void) {
        let view = role == "playback" ? playbackViews[service] : workerViews[service + ":" + role]
        guard let wv = view else {
            completion(["error": "Окно сервиса закрыто."])
            return
        }
        let fn = """
        if (!window.__resonanceProvider) {
            \(providerSource)
        }
        if (!window.__resonanceProvider) {
            return { error: 'Provider not ready' };
        }
        return await window.__resonanceProvider.handle(msg);
        """
        wv.callAsyncJavaScript(fn, arguments: ["msg": message], in: nil, in: .page) { result in
            switch result {
            case .success(let value):
                if let dict = value as? [String: Any] {
                    completion(dict)
                } else {
                    completion(["ok": true, "value": value])
                }
            case .failure(let error):
                completion(["error": error.localizedDescription])
            }
        }
    }

    private func disposeWebView(_ wv: WKWebView) {
        wv.stopLoading()
        wv.pauseAllMediaPlayback(completionHandler: nil)
        wv.navigationDelegate = nil
        wv.uiDelegate = nil
        wv.loadHTMLString("", baseURL: nil)
        wv.removeFromSuperview()
    }

    func closeWorker(service: String, role: String) {
        guard let wv = workerViews.removeValue(forKey: service + ":" + role) else { return }
        disposeWebView(wv)
    }

    func resetServiceWebViews(service: String) {
        if let pb = playbackViews.removeValue(forKey: service) {
            if overlayBorrowedPlayback && overlayMainView === pb {
                overlayBorrowedPlayback = false
                overlayMainView = nil
            }
            disposeWebView(pb)
        }
        let prefix = service + ":"
        for key in workerViews.keys where key.hasPrefix(prefix) {
            if let wv = workerViews.removeValue(forKey: key) {
                disposeWebView(wv)
            }
        }
    }

    func pauseAllPlayback(except activeService: String?, completion: @escaping () -> Void) {
        let group = DispatchGroup()
        for (service, wv) in playbackViews where service != activeService {
            let js = "void window.__resonanceProvider?.handle({op:'pause'});"
            wv.evaluateJavaScript(js, completionHandler: nil)
            group.enter()
            wv.pauseAllMediaPlayback { group.leave() }
        }
        group.notify(queue: .main, execute: completion)
    }

    func stopAll() {
        loginPollTimer?.invalidate()
        loginPollTimer = nil
        for wv in playbackViews.values {
            wv.load(URLRequest(url: URL(string: "about:blank")!))
        }
        for wv in workerViews.values {
            wv.load(URLRequest(url: URL(string: "about:blank")!))
        }
    }

    // MARK: - In-App Service / Login Overlay (never opens external browser)

    func openOverlay(service: String, mode: String, urlString: String?) {
        closeOverlay(silent: true)
        guard let root = rootContainer else { return }
        let light = root.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .aqua

        overlayService = service
        overlayMode = mode

        let overlay = NSView(frame: root.bounds)
        overlay.autoresizingMask = [.width, .height]
        overlay.wantsLayer = true
        overlay.layer?.backgroundColor = (light ? AppTheme.light : AppTheme.dark).windowBackground.cgColor

        let topBarHeight: CGFloat = 52
        let topBar = NSView(frame: NSRect(x: 0, y: overlay.bounds.height - topBarHeight, width: overlay.bounds.width, height: topBarHeight))
        topBar.autoresizingMask = [.width, .minYMargin]
        topBar.wantsLayer = true
        topBar.layer?.backgroundColor = (light
            ? NSColor(srgbRed: 0.97, green: 0.97, blue: 0.99, alpha: 1)
            : NSColor(srgbRed: 0.09, green: 0.094, blue: 0.125, alpha: 1)).cgColor

        let border = NSView(frame: NSRect(x: 0, y: 0, width: topBar.bounds.width, height: 1))
        border.autoresizingMask = [.width, .maxYMargin]
        border.wantsLayer = true
        border.layer?.backgroundColor = NSColor(white: light ? 0 : 1, alpha: 0.1).cgColor
        topBar.addSubview(border)

        let serviceNames = ["ya": "Яндекс Музыка", "sc": "SoundCloud", "sp": "Spotify"]
        let svcTitle = serviceNames[service] ?? "Сервис"

        // Leave room for macOS traffic lights on the left (~84px)
        let backBtn = NSButton(title: "←", target: self, action: #selector(overlayGoBack))
        backBtn.frame = NSRect(x: 84, y: 12, width: 32, height: 28)
        backBtn.bezelStyle = .rounded
        backBtn.isEnabled = false
        topBar.addSubview(backBtn)
        overlayBackButton = backBtn

        let reloadBtn = NSButton(title: "⟳", target: self, action: #selector(overlayReload))
        reloadBtn.frame = NSRect(x: 120, y: 12, width: 32, height: 28)
        reloadBtn.bezelStyle = .rounded
        topBar.addSubview(reloadBtn)

        let titleLabel = NSTextField(labelWithString: mode == "login" ? "Вход · \(svcTitle)" : svcTitle)
        titleLabel.frame = NSRect(x: 164, y: 24, width: 340, height: 18)
        titleLabel.font = NSFont.systemFont(ofSize: 13, weight: .semibold)
        titleLabel.textColor = light ? .labelColor : .white
        topBar.addSubview(titleLabel)
        overlayTitleLabel = titleLabel

        let hintText: String
        if mode == "login" {
            hintText = service == "sp"
                ? "Войди по почте, коду или Apple ID — после входа окно закроется автоматически"
                : "Войди в аккаунт внутри Resonance — браузер открывать не нужно"
        } else {
            hintText = "Встроенное окно сервиса · управление остаётся в плеере"
        }
        let hintLabel = NSTextField(labelWithString: hintText)
        hintLabel.frame = NSRect(x: 164, y: 8, width: max(220, topBar.bounds.width - 540), height: 14)
        hintLabel.autoresizingMask = [.width]
        hintLabel.font = NSFont.systemFont(ofSize: 11, weight: .regular)
        hintLabel.textColor = light ? .secondaryLabelColor : NSColor(white: 0.7, alpha: 1)
        hintLabel.lineBreakMode = .byTruncatingTail
        topBar.addSubview(hintLabel)
        overlayHintLabel = hintLabel

        let switchBtn = NSButton(title: "Сменить аккаунт", target: self, action: #selector(overlaySwitchAccountClicked))
        switchBtn.frame = NSRect(x: topBar.bounds.width - 360, y: 11, width: 136, height: 30)
        switchBtn.autoresizingMask = [.minXMargin]
        switchBtn.bezelStyle = .rounded
        topBar.addSubview(switchBtn)

        let doneBtn = NSButton(title: "Готово · вернуться в плеер", target: self, action: #selector(overlayDoneClicked))
        doneBtn.frame = NSRect(x: topBar.bounds.width - 216, y: 11, width: 200, height: 30)
        doneBtn.autoresizingMask = [.minXMargin]
        doneBtn.bezelStyle = .rounded
        doneBtn.contentTintColor = light
            ? NSColor(srgbRed: 0.32, green: 0.26, blue: 0.66, alpha: 1)
            : NSColor(red: 0.83, green: 0.99, blue: 0.61, alpha: 1)
        topBar.addSubview(doneBtn)

        let contentHost = NSView(frame: NSRect(x: 0, y: 0, width: overlay.bounds.width, height: overlay.bounds.height - topBarHeight))
        contentHost.autoresizingMask = [.width, .height]

        overlay.addSubview(contentHost)
        overlay.addSubview(topBar)
        root.addSubview(overlay)

        overlayContainer = overlay
        overlayContentHost = contentHost

        // Choose which WebView to show
        let targetWV: WKWebView
        if mode == "service", let pb = playbackViews[service], pb.url != nil, pb.url?.absoluteString != "about:blank" {
            overlayBorrowedPlayback = true
            pb.removeFromSuperview()
            pb.frame = contentHost.bounds
            contentHost.addSubview(pb)
            targetWV = pb
            if let u = urlString, let url = URL(string: u), pb.url?.absoluteString != u {
                if pb.url?.host != url.host {
                    pb.load(URLRequest(url: url))
                }
            }
        } else {
            overlayBorrowedPlayback = false
            // Never inject provider.js into auth pages so OAuth & login flows stay 100% pristine
            let wv = makeWebView(injectProvider: mode != "login")
            wv.frame = contentHost.bounds
            contentHost.addSubview(wv)
            targetWV = wv
            if let url = URL(string: urlString ?? loginURL(for: service, mode: mode)) {
                wv.load(URLRequest(url: url))
            }
        }
        overlayMainView = targetWV

        if mode == "login" {
            startLoginWatcher(service: service, wv: targetWV)
        }
    }

    private func loginURL(for service: String, mode: String) -> String {
        switch service {
        case "ya":
            return mode == "login"
                ? "https://passport.yandex.ru/auth?retpath=https%3A%2F%2Fmusic.yandex.ru%2Fcollection"
                : "https://music.yandex.ru/collection"
        case "sc":
            return mode == "login"
                ? "https://soundcloud.com/signin"
                : "https://soundcloud.com/discover"
        case "sp":
            return mode == "login"
                ? "https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2Fcollection%2Ftracks"
                : "https://open.spotify.com/collection/tracks"
        default:
            return "https://music.yandex.ru/collection"
        }
    }

    func clearServiceSession(service: String, completion: @escaping () -> Void) {
        let keywords: [String]
        switch service {
        case "ya": keywords = ["yandex"]
        case "sc": keywords = ["soundcloud"]
        case "sp": keywords = ["spotify"]
        default: keywords = []
        }
        guard !keywords.isEmpty else { completion(); return }
        resetServiceWebViews(service: service)

        let group = DispatchGroup()
        group.enter()
        dataStore.httpCookieStore.getAllCookies { [weak self] cookies in
            guard let self = self else { group.leave(); return }
            let matching = cookies.filter { c in
                let d = c.domain.lowercased()
                return keywords.contains(where: { d.contains($0) })
            }
            for c in matching {
                group.enter()
                self.dataStore.httpCookieStore.delete(c) { group.leave() }
            }
            group.leave()
        }

        group.enter()
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        dataStore.fetchDataRecords(ofTypes: types) { [weak self] records in
            guard let self = self else { group.leave(); return }
            let matching = records.filter { r in
                let name = r.displayName.lowercased()
                return keywords.contains(where: { name.contains($0) })
            }
            if matching.isEmpty {
                group.leave()
            } else {
                self.dataStore.removeData(ofTypes: types, for: matching) { group.leave() }
            }
        }

        group.notify(queue: .main) {
            completion()
        }
    }

    @objc private func overlaySwitchAccountClicked() {
        guard let svc = overlayService else { return }
        overlayHintLabel?.stringValue = "Очищаю текущую сессию и открываю чистую форму входа…"
        clearServiceSession(service: svc) { [weak self] in
            guard let self = self else { return }
            self.onAccountCleared?(svc)
            guard self.overlayService == svc else { return }
            self.openOverlay(service: svc, mode: "login", urlString: self.loginURL(for: svc, mode: "login"))
        }
    }

    private func startLoginWatcher(service: String, wv: WKWebView) {
        loginPollTimer?.invalidate()
        var spRedirectedFromStatus = false
        loginPollTimer = Timer.scheduledTimer(withTimeInterval: 1.4, repeats: true) { [weak self, weak wv] _ in
            guard let self = self, let wv = wv, self.overlayMode == "login" else { return }
            let urlStr = wv.url?.absoluteString ?? ""
            let host = wv.url?.host ?? ""
            let path = wv.url?.path ?? ""

            if service == "ya" && host == "music.yandex.ru" && path.hasPrefix("/collection") {
                wv.evaluateJavaScript("Boolean(document.querySelector('a[href*=\"/playlists/lk.\"]'))") { res, _ in
                    if (res as? Bool) == true, self.overlayMainView === wv {
                        self.closeOverlay(silent: false, loggedIn: true)
                    }
                }
            } else if service == "sc" && host == "soundcloud.com" && !path.hasPrefix("/signin") && !path.hasPrefix("/login") && !urlStr.contains("sign-in") {
                wv.evaluateJavaScript("Boolean((window.__sc_hydration || []).find(x => x.hydratable === 'meUser')?.data?.id || document.querySelector('.header__userNavUsernameButton, .header__userNavButton')) && !document.querySelector('.header__login')") { res, _ in
                    if (res as? Bool) == true, self.overlayMainView === wv {
                        self.closeOverlay(silent: false, loggedIn: true)
                    }
                }
            } else if service == "sp" {
                // If Spotify landed on accounts.spotify.com/status or www.spotify.com/account after auth, bounce to open.spotify.com to finish session exchange!
                if !spRedirectedFromStatus && ((host == "accounts.spotify.com" && path.contains("/status")) || (host == "www.spotify.com" && path.contains("/account"))) {
                    spRedirectedFromStatus = true
                    if let target = URL(string: "https://open.spotify.com/collection/tracks") {
                        wv.load(URLRequest(url: target))
                    }
                    return
                }
                if host == "open.spotify.com" {
                    wv.evaluateJavaScript("!document.querySelector('[data-testid=\"login-button\"]') && Boolean(document.querySelector('[data-testid=\"user-widget-link\"], [data-testid=\"user-widget-avatar\"], a[href=\"/collection/tracks\"]'))") { res, _ in
                        if (res as? Bool) == true, self.overlayMainView === wv {
                            self.closeOverlay(silent: false, loggedIn: true)
                        }
                    }
                }
            }
        }
    }

    @objc private func overlayGoBack() {
        if let popup = overlayPopups.last {
            if popup.canGoBack {
                popup.goBack()
            } else {
                popOverlayPopup(popup)
            }
        } else if let main = overlayMainView, main.canGoBack {
            main.goBack()
        }
        updateOverlayButtons()
    }

    @objc private func overlayReload() {
        (overlayPopups.last ?? overlayMainView)?.reload()
    }

    @objc private func overlayDoneClicked() {
        closeOverlay(silent: false, loggedIn: false)
    }

    func closeOverlay(silent: Bool = false, loggedIn: Bool = false) {
        loginPollTimer?.invalidate()
        loginPollTimer = nil

        let closedService = overlayService
        let closedMode = overlayMode

        for popup in overlayPopups {
            disposeWebView(popup)
        }
        overlayPopups.removeAll()

        if let main = overlayMainView {
            main.removeFromSuperview()
            if overlayBorrowedPlayback, let host = engineContainer {
                main.frame = host.bounds
                host.addSubview(main)
            } else {
                disposeWebView(main)
            }
        }
        overlayMainView = nil
        overlayBorrowedPlayback = false

        overlayContainer?.removeFromSuperview()
        overlayContainer = nil
        overlayContentHost = nil
        overlayService = nil
        overlayMode = nil

        if !silent, let svc = closedService, let mode = closedMode {
            onOverlayClosed?(svc, mode, loggedIn)
        }
    }

    private func popOverlayPopup(_ popup: WKWebView) {
        overlayPopups.removeAll { $0 === popup }
        disposeWebView(popup)
        updateOverlayButtons()
    }

    private func updateOverlayButtons() {
        let canBack = !overlayPopups.isEmpty || (overlayMainView?.canGoBack ?? false)
        overlayBackButton?.isEnabled = canBack
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if let nav = navigation { navWaiters.removeValue(forKey: ObjectIdentifier(nav))?(nil) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === overlayMainView || overlayPopups.contains(where: { $0 === webView }) {
            updateOverlayButtons()
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if let service = playbackViews.first(where: { $0.value === webView })?.key {
            playbackViews.removeValue(forKey: service)
            if overlayMainView === webView {
                overlayBorrowedPlayback = false
                closeOverlay(silent: true)
            } else {
                disposeWebView(webView)
            }
            onProviderEvent?("playbackUnavailable", ["source": service])
        } else if let key = workerViews.first(where: { $0.value === webView })?.key {
            workerViews.removeValue(forKey: key)
            disposeWebView(webView)
        } else if overlayMainView === webView {
            overlayHintLabel?.stringValue = "Страница закрылась. Нажми ⟳, чтобы загрузить её снова."
        } else if overlayPopups.contains(where: { $0 === webView }) {
            popOverlayPopup(webView)
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if let nav = navigation {
            let nsErr = error as NSError
            let cancelledRedirect = nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled && webView.isLoading
            navWaiters.removeValue(forKey: ObjectIdentifier(nav))?(cancelledRedirect ? nil : error)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if let nav = navigation {
            let nsErr = error as NSError
            let cancelledRedirect = nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled && webView.isLoading
            navWaiters.removeValue(forKey: ObjectIdentifier(nav))?(cancelledRedirect ? nil : error)
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        // Keep everything inside Resonance — never open external browser!
        if navigationAction.targetFrame == nil {
            if overlayContentHost != nil {
                // Allow createWebViewWith to open OAuth / login popups inside the overlay stack
                decisionHandler(.allow)
                return
            }
            if let url = navigationAction.request.url {
                webView.load(URLRequest(url: url))
            }
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // MARK: - WKUIDelegate (handles OAuth / sign-in popups inside overlay)

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let host = overlayContentHost else {
            if let url = navigationAction.request.url {
                webView.load(URLRequest(url: url))
            }
            return nil
        }
        let popup = makeWebView(injectProvider: false, configuration: configuration)
        popup.frame = host.bounds
        host.addSubview(popup)
        overlayPopups.append(popup)
        updateOverlayButtons()
        return popup
    }

    func webViewDidClose(_ webView: WKWebView) {
        if overlayPopups.contains(where: { $0 === webView }) {
            popOverlayPopup(webView)
        }
    }

    // MARK: - WKScriptMessageHandler (events pushed from provider.js)

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "resonanceProvider",
              let body = message.body as? [String: Any],
              message.frameInfo.isMainFrame,
              let view = message.webView,
              let source = body["source"] as? String,
              let type = body["type"] as? String else { return }
        switch type {
        case "ended" where playbackViews[source] === view,
             "scanProgress" where workerViews[source + ":worker"] === view:
            onProviderEvent?(type, body)
        default: break
        }
    }
}
