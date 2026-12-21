import Cocoa
import WebKit

final class TitlebarDragView: NSView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 {
            window?.zoom(nil)
        } else {
            window?.performDrag(with: event)
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var rootContainer: NSView!
    var engineContainer: NSView!
    var uiWebView: WKWebView!
    var dragStrip: TitlebarDragView!

    var stateStore: AppStateStore!
    var server: LocalServer!
    var engine: ServiceEngine!
    var mediaKeys: MediaKeyController!
    var audioTap: CoreAudioTapAnalyzer!
    var waveformLoader: WaveformLoader!
    var lyricsLoader: LyricsLoader!
    var paletteExtractor: PaletteExtractor!

    private var playbackActivity: NSObjectProtocol?
    private var lastAudioDispatch: CFAbsoluteTime = 0
    private let audioFrameAvailable = DispatchSemaphore(value: 1)
    private var lastUIRecovery = Date.distantPast
    private var showingLoadError = false
    private var pickingLocalFiles = false
    private lazy var lightAppIcon = Bundle.main.url(forResource: "Resonance-light", withExtension: "icns")
        .flatMap { NSImage(contentsOf: $0) }

    func applicationDidFinishLaunching(_ notification: Notification) {
        stateStore = AppStateStore()
        let theme = stateStore.state.appTheme
        applyAppearance(theme)
        applyAppIcon(stateStore.state.appIconStyle.resolved(for: theme))
        buildMenuBar()

        let webRoot = resolveWebRoot()
        let providerPath = webRoot.appendingPathComponent("provider.js")
        let providerJS = (try? String(contentsOf: providerPath, encoding: .utf8)) ?? ""

        server = LocalServer(webRoot: webRoot, stateStore: stateStore)
        engine = ServiceEngine(providerJS: providerJS)
        mediaKeys = MediaKeyController()
        audioTap = CoreAudioTapAnalyzer()
        waveformLoader = WaveformLoader(waveformsDir: stateStore.waveformsDir)
        lyricsLoader = LyricsLoader(lyricsDir: stateStore.lyricsDir)
        paletteExtractor = PaletteExtractor()

        setupWindow()
        engine.attach(rootContainer: rootContainer, engineContainer: engineContainer)

        engine.onProviderEvent = { [weak self] type, payload in
            self?.emitToUI(event: type, payload: payload)
        }
        engine.onAccountCleared = { [weak self] service in
            self?.stateStore.clearCollection(service)
            self?.emitToUI(event: "accountCleared", payload: ["service": service])
        }
        engine.onOverlayClosed = { [weak self] service, mode, loggedIn in
            self?.emitToUI(event: "overlayClosed", payload: [
                "service": service,
                "mode": mode,
                "loggedIn": loggedIn
            ])
        }
        mediaKeys.onCommand = { [weak self] cmd, payload in
            var p = payload
            p["command"] = cmd
            self?.emitToUI(event: "mediaKey", payload: p)
        }
        audioTap.onStatusChange = { [weak self] status in
            self?.emitToUI(event: "audioTapStatus", payload: ["status": status])
        }
        audioTap.onFrame = { [weak self] bands, wave, bass, mid, high, rms, beat, live, ioFresh in
            guard let self = self else { return }
            let now = CFAbsoluteTimeGetCurrent()
            if now - self.lastAudioDispatch < 0.015 { return }
            let slot = self.audioFrameAvailable
            guard slot.wait(timeout: .now()) == .success else { return }
            self.lastAudioDispatch = now
            let bStr = bands.map(String.init).joined(separator: ",")
            let wStr = wave.map(String.init).joined(separator: ",")
            let js = String(
                format: "window.__resonanceAudio&&window.__resonanceAudio([%@],[%@],%.3f,%.3f,%.3f,%.3f,%.3f,%@,%@);",
                bStr, wStr, bass, mid, high, rms, beat, live ? "true" : "false", ioFresh ? "true" : "false"
            )
            DispatchQueue.main.async { [weak self] in
                guard let webView = self?.uiWebView else { slot.signal(); return }
                webView.evaluateJavaScript(js) { _, _ in slot.signal() }
            }
        }

        startLocalInterface()

        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func startLocalInterface() {
        server.start(onFailure: { [weak self] error in
            self?.showLoadError("Не удалось запустить локальный интерфейс. " + error.localizedDescription)
        }) { [weak self] port in
            guard let self = self else { return }
            let url = URL(string: "http://127.0.0.1:\(port)/studio.html")!
            // The embed owns its media elements. Apply the dock volume when it creates a player.
            let embedVolume = """
            (() => {
              if (window === window.top || location.origin !== 'https://open.spotify.com' ||
                  !location.pathname.startsWith('/embed/')) return;
              const studio = 'http://127.0.0.1:\(port)';
              let volume = null;
              const media = new Set();
              const apply = el => {
                if (volume !== null) { el.volume = volume; el.muted = volume === 0; }
              };
              function register(el) {
                if (!(el instanceof HTMLMediaElement) || media.has(el)) return;
                media.add(el);
                apply(el);
                parent.postMessage({ resonanceVolume: 'ready' }, studio);
              }
              window.addEventListener('message', e => {
                if (e.source !== parent || e.origin !== studio || !Number.isFinite(e.data?.resonanceVolume)) return;
                volume = Math.max(0, Math.min(1, e.data.resonanceVolume));
                document.querySelectorAll('audio,video').forEach(register);
                media.forEach(apply);
              });
              document.addEventListener('loadstart', e => register(e.target), true);
              document.addEventListener('play', e => register(e.target), true);
              parent.postMessage({ resonanceVolume: 'init' }, studio);
            })();
            """
            let content = self.uiWebView.configuration.userContentController
            content.removeAllUserScripts()
            content.addUserScript(
                WKUserScript(source: embedVolume, injectionTime: .atDocumentStart, forMainFrameOnly: false)
            )
            self.uiWebView.load(URLRequest(url: url))
        }

    }

    private func showLoadError(_ message: String) {
        guard !showingLoadError else { return }
        showingLoadError = true
        let alert = NSAlert()
        alert.messageText = "Resonance не загрузился"
        alert.informativeText = message
        alert.addButton(withTitle: "Повторить")
        alert.addButton(withTitle: "Выйти")
        alert.beginSheetModal(for: window) { [weak self] response in
            guard let self = self else { return }
            self.showingLoadError = false
            if response == .alertFirstButtonReturn {
                self.server.stop()
                self.startLocalInterface()
            } else {
                NSApp.terminate(nil)
            }
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            window.makeKeyAndOrderFront(nil)
        }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        endPlaybackAssertion()
        audioTap?.stop()
        stateStore.saveNow()
        engine.stopAll()
        server.stop()
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        // Keep music playing in Dock when closing window (standard macOS player behavior)
        sender.orderOut(nil)
        return false
    }

    private func resolveWebRoot() -> URL {
        if let res = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true),
           FileManager.default.fileExists(atPath: res.appendingPathComponent("studio.html").path) {
            return res
        }
        let dev = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("src/web", isDirectory: true)
        return dev
    }

    private func applyAppearance(_ theme: AppTheme) {
        NSApp.appearance = NSAppearance(named: theme == .light ? .aqua : .darkAqua)
        window?.backgroundColor = theme.windowBackground
    }

    private func applyAppIcon(_ style: AppTheme) {
        NSApp.applicationIconImage = style == .light ? lightAppIcon : nil
    }

    private func setupWindow() {
        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1140, height: 760),
            styleMask: style,
            backing: .buffered,
            defer: false
        )
        window.title = "Resonance"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = false
        window.minSize = NSSize(width: 840, height: 560)
        window.backgroundColor = stateStore.state.appTheme.windowBackground
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("ResonanceMainWindowV1")

        let contentBounds = window.contentView!.bounds
        rootContainer = NSView(frame: contentBounds)
        rootContainer.autoresizingMask = [.width, .height]
        window.contentView = rootContainer

        // Background service WebView host (visible in window hierarchy behind opaque UI so WebKit never throttles audio/DOM!)
        engineContainer = NSView(frame: contentBounds)
        engineContainer.autoresizingMask = [.width, .height]
        rootContainer.addSubview(engineContainer)

        // Foreground Resonance UI WebView
        let uiCfg = WKWebViewConfiguration()
        uiCfg.mediaTypesRequiringUserActionForPlayback = []
        uiCfg.defaultWebpagePreferences.allowsContentJavaScript = true
        uiCfg.userContentController.add(WeakScriptHandler(self), name: "resonanceBridge")

        uiWebView = WKWebView(frame: contentBounds, configuration: uiCfg)
        uiWebView.customUserAgent = ServiceEngine.safariUA
        uiWebView.autoresizingMask = [.width, .height]
        uiWebView.navigationDelegate = self
        uiWebView.uiDelegate = self
        uiWebView.setValue(false, forKey: "drawsBackground")
        rootContainer.addSubview(uiWebView)

        // Native top titlebar drag area (28px height across top edge, leaving macOS traffic lights untouched)
        dragStrip = TitlebarDragView(frame: NSRect(x: 78, y: contentBounds.height - 28, width: contentBounds.width - 78, height: 28))
        dragStrip.autoresizingMask = [.width, .minYMargin]
        rootContainer.addSubview(dragStrip)
    }

    // MARK: - Menu Bar

    private func buildMenuBar() {
        let mainMenu = NSMenu()

        // App menu
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "О программе Resonance", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Настройки…", action: #selector(menuSettings), keyEquivalent: ",")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Скрыть Resonance", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Скрыть остальные", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Показать все", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Завершить Resonance", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)

        // Edit menu (essential so Cmd+C/V/X/A work in search bar and in-app login forms!)
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Правка")
        editMenu.addItem(withTitle: "Отменить", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Повторить", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Вырезать", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Копировать", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Вставить", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Выбрать всё", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        mainMenu.addItem(editItem)

        // Playback menu
        let playItem = NSMenuItem()
        let playMenu = NSMenu(title: "Воспроизведение")
        playMenu.addItem(withTitle: "Воспроизвести / Пауза", action: #selector(menuTogglePlay), keyEquivalent: "")
        let nextItem = playMenu.addItem(withTitle: "Следующий трек", action: #selector(menuNextTrack), keyEquivalent: String(UnicodeScalar(NSRightArrowFunctionKey)!))
        nextItem.keyEquivalentModifierMask = [.command]
        let prevItem = playMenu.addItem(withTitle: "Предыдущий трек", action: #selector(menuPrevTrack), keyEquivalent: String(UnicodeScalar(NSLeftArrowFunctionKey)!))
        prevItem.keyEquivalentModifierMask = [.command]
        playMenu.addItem(.separator())
        playMenu.addItem(withTitle: "Текст песни / Караоке", action: #selector(menuToggleLyrics), keyEquivalent: "l")
        playMenu.addItem(.separator())
        playMenu.addItem(withTitle: "Обновить коллекцию", action: #selector(menuSync), keyEquivalent: "r")
        playMenu.addItem(withTitle: "Найти трек…", action: #selector(menuFocusSearch), keyEquivalent: "f")
        playItem.submenu = playMenu
        mainMenu.addItem(playItem)

        // Services menu
        let svcItem = NSMenuItem()
        let svcMenu = NSMenu(title: "Сервисы")
        svcMenu.addItem(withTitle: "Войти в Яндекс Музыку…", action: #selector(menuLoginYa), keyEquivalent: "1")
        svcMenu.addItem(withTitle: "Войти в SoundCloud…", action: #selector(menuLoginSc), keyEquivalent: "2")
        svcMenu.addItem(withTitle: "Войти в Spotify…", action: #selector(menuLoginSp), keyEquivalent: "3")
        svcMenu.addItem(.separator())
        svcMenu.addItem(withTitle: "Добавить локальные файлы…", action: #selector(menuAddLocal), keyEquivalent: "o")
        svcItem.submenu = svcMenu
        mainMenu.addItem(svcItem)

        // Window menu
        let winItem = NSMenuItem()
        let winMenu = NSMenu(title: "Окно")
        winMenu.addItem(withTitle: "Свернуть", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "Закрыть окно", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        winItem.submenu = winMenu
        mainMenu.addItem(winItem)

        NSApp.mainMenu = mainMenu
    }

    @objc private func menuTogglePlay() { emitToUI(event: "mediaKey", payload: ["command": "toggle"]) }
    @objc private func menuNextTrack() { emitToUI(event: "mediaKey", payload: ["command": "next"]) }
    @objc private func menuPrevTrack() { emitToUI(event: "mediaKey", payload: ["command": "prev"]) }
    @objc private func menuSync() { emitToUI(event: "menuAction", payload: ["action": "sync"]) }
    @objc private func menuToggleLyrics() { emitToUI(event: "menuAction", payload: ["action": "lyrics"]) }
    @objc private func menuFocusSearch() { emitToUI(event: "menuAction", payload: ["action": "search"]) }
    @objc private func menuAddLocal() { emitToUI(event: "menuAction", payload: ["action": "addLocal"]) }
    @objc private func menuSettings() { emitToUI(event: "menuAction", payload: ["action": "settings"]) }
    @objc private func menuLoginYa() { engine.openOverlay(service: "ya", mode: "login", urlString: nil) }
    @objc private func menuLoginSc() { engine.openOverlay(service: "sc", mode: "login", urlString: nil) }
    @objc private func menuLoginSp() { engine.openOverlay(service: "sp", mode: "login", urlString: nil) }

    // MARK: - App Nap Assertion

    private func beginPlaybackAssertion() {
        if playbackActivity == nil {
            playbackActivity = ProcessInfo.processInfo.beginActivity(
                options: [.userInitiatedAllowingIdleSystemSleep],
                reason: "Resonance audio playback"
            )
        }
    }

    private func endPlaybackAssertion() {
        if let act = playbackActivity {
            ProcessInfo.processInfo.endActivity(act)
            playbackActivity = nil
        }
    }

    // MARK: - JS Bridge

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "resonanceBridge", message.webView === uiWebView,
              message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url, isStudioPage(url),
              let body = message.body as? [String: Any],
              let id = body["id"] as? Int,
              let cmd = body["cmd"] as? String else { return }
        let params = body["params"] as? [String: Any] ?? [:]

        handleBridgeCommand(cmd: cmd, params: params) { [weak self] result, error in
            self?.respondToUI(id: id, result: result, error: error)
        }
    }

    private func handleBridgeCommand(cmd: String, params: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        switch cmd {
        case "state.load":
            reply(stateStore.snapshotJSON(serverPort: server.port, token: server.token), nil)

        case "state.saveCollection":
            guard let service = params["service"] as? String else { reply(nil, "missing service"); return }
            let stateStr = params["state"] as? String ?? "unknown"
            let time = params["time"] as? Double ?? Date().timeIntervalSince1970 * 1000
            let items: [TrackItem]? = decodeTracks(params["items"])
            let discover: [TrackItem]? = decodeTracks(params["discover"])
            let account = params["account"] as? String
            var addedKeys: [String] = []
            stateStore.mutate { s in
                if let items = items {
                    let previousKeys = Set((s.collections[service] ?? []).map { $0.key })
                    if !previousKeys.isEmpty {
                        let fresh = items.filter { !previousKeys.contains($0.key) }.map { $0.key }
                        if !fresh.isEmpty {
                            addedKeys = fresh
                            for k in fresh.reversed() {
                                s.newTrackKeys.removeAll { $0 == k }
                                s.newTrackKeys.insert(k, at: 0)
                            }
                            if s.newTrackKeys.count > 60 {
                                s.newTrackKeys = Array(s.newTrackKeys.prefix(60))
                            }
                        }
                    }
                    let itemKeys = Set(items.map { $0.key })
                    s.newTrackKeys.removeAll { $0.hasPrefix(service + ":") && !itemKeys.contains($0) }
                    s.collections[service] = items
                }
                if let discover = discover {
                    s.discover[service] = discover
                }
                if let account = account {
                    if account.isEmpty { s.accounts.removeValue(forKey: service) }
                    else { s.accounts[service] = account }
                }
                s.states[service] = stateStr
                s.times[service] = time
            }
            reply(["ok": true, "newKeys": addedKeys], nil)

        case "state.recordPlay":
            if let track = decodeTrack(params["track"]) {
                stateStore.recordPlayed(track)
            }
            reply(["ok": true], nil)

        case "state.saveSession":
            guard let queue = decodeTracks(params["queue"]) else {
                reply(nil, "Не удалось сохранить очередь.")
                return
            }
            let queuePos = params["queuePosition"] as? Int ?? -1
            let current = decodeTrack(params["current"])
            stateStore.mutate { s in
                s.queue = queue
                s.queuePosition = min(max(-1, queuePos), queue.count - 1)
                s.current = current
            }
            reply(["ok": true], nil)

        case "state.clearRecent":
            stateStore.mutate { s in
                s.recentlyPlayed = []
            }
            reply(["ok": true], nil)

        case "state.savePrefs":
            let previousTheme = stateStore.state.appTheme
            let previousIcon = stateStore.state.appIconStyle.resolved(for: previousTheme)
            stateStore.mutate { s in
                if let v = params["volume"] as? Double { s.volume = v }
                if let m = params["muted"] as? Bool { s.muted = m }
                if let sh = params["shuffle"] as? Bool { s.shuffle = sh }
                if let rp = params["repeatMode"] as? String { s.repeatMode = rp }
                if let wc = params["widgetCompact"] as? Bool { s.widgetCompact = wc }
                if let value = params["appTheme"] as? String, let theme = AppTheme(rawValue: value) {
                    s.appTheme = theme
                }
                if let value = params["appIconStyle"] as? String, let style = AppIconStyle(rawValue: value) {
                    s.appIconStyle = style
                }
                if let visualizer = params["dockVisualizer"] as? String, ["gemini", "gpt"].contains(visualizer) {
                    s.dockVisualizer = visualizer
                }
                if let vm = params["vizMode"] as? String { s.vizMode = vm }
                if let cs = params["cursorStyle"] as? String { s.cursorStyle = cs }
                if let ws = params["waveSensitivity"] as? Double { s.waveSensitivity = ws }
                if let gl = params["glowLevel"] as? String { s.glowLevel = gl }
                if let ap = params["adaptivePalette"] as? Bool { s.adaptivePalette = ap }
                if let vs = params["vinylSpin"] as? Bool { s.vinylSpin = vs }
                if let az = params["alwaysStartZero"] as? Bool { s.alwaysStartZero = az }
                if let aa = params["autoAdvance"] as? Bool { s.autoAdvance = aa }
                if let sf = params["smoothFade"] as? Bool { s.smoothFade = sf }
                if let eqOn = params["eqEnabled"] as? Bool { s.eqEnabled = eqOn }
                if let eqP = params["eqPreset"] as? String { s.eqPreset = eqP }
                if let rawBands = params["eqBands"] as? [NSNumber], rawBands.count == 6 {
                    s.eqBands = rawBands.map { max(-12.0, min(12.0, $0.doubleValue)) }
                }
                if let ll = params["lyricsLayout"] as? String, ["hybrid", "full"].contains(ll) {
                    s.lyricsLayout = ll
                }
            }
            let theme = stateStore.state.appTheme
            let icon = stateStore.state.appIconStyle.resolved(for: theme)
            if previousTheme != theme { applyAppearance(theme) }
            if previousIcon != icon { applyAppIcon(icon) }
            reply(["ok": true], nil)

        case "audioTap.start":
            reply(audioTap.start(), nil)

        case "audioTap.restart":
            reply(audioTap.restart(), nil)

        case "audioTap.stop":
            audioTap.stop()
            reply(["ok": true, "status": audioTap.status], nil)

        case "audioTap.status":
            reply(["status": audioTap.status], nil)

        case "audioTap.openSettings":
            audioTap.openSystemSettings()
            reply(["ok": true], nil)

        case "track.waveform":
            guard let key = params["key"] as? String,
                  let source = params["source"] as? String else {
                reply(["peaks": NSNull(), "kind": "none"], nil)
                return
            }
            let wfUrl = params["waveformUrl"] as? String
            let trackUrl = params["url"] as? String
            let localId = params["localId"] as? String
            let localURL = localId.flatMap { stateStore.localFileURL(for: $0) }
            waveformLoader.loadWaveform(key: key, source: source, trackUrl: trackUrl, waveformUrl: wfUrl, localFileURL: localURL, barCount: 112) { peaks, kind in
                if let peaks = peaks {
                    reply(["peaks": peaks, "kind": kind], nil)
                } else {
                    reply(["peaks": NSNull(), "kind": kind], nil)
                }
            }

        case "track.saveWaveform":
            if let key = params["key"] as? String,
               let rawPeaks = params["peaks"] as? [NSNumber] {
                let peaks = rawPeaks.map { $0.doubleValue }
                waveformLoader.saveCached(key: key, peaks: peaks)
            }
            reply(["ok": true], nil)

        case "lyrics.fetch":
            let key = params["key"] as? String ?? ""
            let title = params["title"] as? String ?? ""
            let artist = params["artist"] as? String ?? ""
            let duration = (params["duration"] as? NSNumber)?.doubleValue ?? 0
            let source = params["source"] as? String ?? ""
            let force = params["force"] as? Bool ?? false
            let localId = params["localId"] as? String ?? (key.hasPrefix("local:") ? String(key.dropFirst(6)) : nil)
            let localURL = source == "local" ? localId.flatMap { stateStore.localFileURL(for: $0) } : nil
            lyricsLoader.fetchLyrics(
                key: key,
                title: title,
                artist: artist,
                duration: duration,
                source: source,
                localFileURL: localURL,
                force: force
            ) { payload in
                reply(payload, nil)
            }

        case "art.palette":
            let url = params["url"] as? String ?? ""
            paletteExtractor.extract(urlString: url) { palette in
                reply(palette ?? [:], nil)
            }

        case "art.spotify":
            guard let trackID = params["trackId"] as? String,
                  trackID.range(of: #"^[a-zA-Z0-9]{22}$"#, options: .regularExpression) != nil,
                  let endpoint = URL(string: "https://open.spotify.com/oembed?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F\(trackID)") else {
                reply([:], nil)
                return
            }
            var request = URLRequest(url: endpoint, timeoutInterval: 8)
            request.httpShouldHandleCookies = false
            URLSession.shared.dataTask(with: request) { data, response, _ in
                guard (response as? HTTPURLResponse)?.statusCode == 200, let data,
                      let embed = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let address = embed["thumbnail_url"] as? String, let url = URL(string: address),
                      url.scheme == "https", let host = url.host,
                      host == "i.scdn.co" || host.hasSuffix(".spotifycdn.com") else {
                    reply([:], nil)
                    return
                }
                reply(["url": url.absoluteString], nil)
            }.resume()

        case "local.pick":
            guard !pickingLocalFiles else { reply(["tracks": [], "cancelled": true], nil); return }
            pickingLocalFiles = true
            let panel = NSOpenPanel()
            panel.canChooseFiles = true
            panel.canChooseDirectories = true
            panel.allowsMultipleSelection = true
            panel.prompt = "Добавить"
            panel.message = "Выбери аудиофайлы или папки с музыкой"
            panel.beginSheetModal(for: window) { [weak self] response in
                guard let self = self else { return }
                guard response == .OK, !panel.urls.isEmpty else {
                    self.pickingLocalFiles = false
                    reply(["tracks": [], "cancelled": true], nil)
                    return
                }
                self.stateStore.importLocalURLs(panel.urls, serverPort: self.server.port, token: self.server.token) { added in
                    self.pickingLocalFiles = false
                    let encoded = self.encodeTracksToDicts(added)
                    reply(["tracks": encoded], nil)
                }
            }

        case "local.remove":
            if let key = params["key"] as? String {
                stateStore.removeLocalTrack(key: key)
            }
            reply(["ok": true], nil)

        case "service.navigate":
            guard let service = params["service"] as? String,
                  let role = params["role"] as? String,
                  let url = params["url"] as? String else {
                reply(nil, "missing navigate params")
                return
            }
            engine.navigate(service: service, role: role, urlString: url) { res in
                reply(res, res["error"] as? String)
            }

        case "service.call":
            guard let service = params["service"] as? String,
                  let role = params["role"] as? String,
                  let msg = params["msg"] as? [String: Any] else {
                reply(nil, "missing call params")
                return
            }
            engine.callProvider(service: service, role: role, message: msg) { res in
                reply(res, nil)
            }

        case "service.closeWorker":
            if let service = params["service"] as? String {
                engine.closeWorker(service: service, role: params["role"] as? String ?? "worker")
            }
            reply(["ok": true], nil)

        case "service.pauseOthers":
            let except = params["except"] as? String
            engine.pauseAllPlayback(except: except) { reply(["ok": true], nil) }

        case "service.openOverlay":
            let service = params["service"] as? String ?? "ya"
            let mode = params["mode"] as? String ?? "service"
            let url = params["url"] as? String
            engine.openOverlay(service: service, mode: mode, urlString: url)
            reply(["ok": true], nil)

        case "service.closeOverlay":
            engine.closeOverlay(silent: true)
            reply(["ok": true], nil)

        case "service.logout":
            let service = params["service"] as? String ?? ""
            engine.clearServiceSession(service: service) {
                self.stateStore.clearCollection(service)
                reply(["ok": true], nil)
            }

        case "nowPlaying.update":
            let playing = params["playing"] as? Bool ?? false
            if playing { beginPlaybackAssertion() } else { endPlaybackAssertion() }
            if let title = params["title"] as? String, !title.isEmpty {
                mediaKeys.updateNowPlaying(
                    title: title,
                    artist: params["artist"] as? String ?? "Resonance",
                    duration: params["duration"] as? Double ?? 0,
                    elapsed: params["elapsed"] as? Double ?? 0,
                    playing: playing,
                    artURL: params["art"] as? String
                )
            } else {
                mediaKeys.clear()
            }
            reply(["ok": true], nil)

        default:
            reply(nil, "Unknown command: \(cmd)")
        }
    }

    private func respondToUI(id: Int, result: Any?, error: String?) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if let error = error {
                let errJSON = self.toJSONString(error)
                self.uiWebView.evaluateJavaScript("window.__resonanceReject && window.__resonanceReject(\(id), \(errJSON));", completionHandler: nil)
            } else {
                let resJSON = self.toJSONString(result ?? NSNull())
                self.uiWebView.evaluateJavaScript("window.__resonanceResolve && window.__resonanceResolve(\(id), \(resJSON));", completionHandler: nil)
            }
        }
    }

    private func emitToUI(event: String, payload: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let evJSON = self.toJSONString(event)
            let pJSON = self.toJSONString(payload)
            self.uiWebView.evaluateJavaScript("window.__resonanceEvent && window.__resonanceEvent(\(evJSON), \(pJSON));", completionHandler: nil)
        }
    }

    private func toJSONString(_ obj: Any) -> String {
        if let str = obj as? String {
            if let data = try? JSONEncoder().encode(str), let s = String(data: data, encoding: .utf8) {
                return s
            }
        }
        if JSONSerialization.isValidJSONObject(obj),
           let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
           let s = String(data: data, encoding: .utf8) {
            return s
        }
        return "null"
    }

    private func decodeTracks(_ any: Any?) -> [TrackItem]? {
        guard let arr = any, JSONSerialization.isValidJSONObject(arr),
              let data = try? JSONSerialization.data(withJSONObject: arr) else { return nil }
        return try? JSONDecoder().decode([TrackItem].self, from: data)
    }

    private func decodeTrack(_ any: Any?) -> TrackItem? {
        guard let dict = any, JSONSerialization.isValidJSONObject(dict),
              let data = try? JSONSerialization.data(withJSONObject: dict) else { return nil }
        return try? JSONDecoder().decode(TrackItem.self, from: data)
    }

    private func encodeTracksToDicts(_ tracks: [TrackItem]) -> [[String: Any]] {
        guard let data = try? JSONEncoder().encode(tracks),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return arr
    }

    private func isStudioPage(_ url: URL) -> Bool {
        url.scheme == "http" && url.host == "127.0.0.1" &&
            url.port == Int(server.port) && url.path == "/studio.html"
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        endPlaybackAssertion()
        mediaKeys.clear()
        audioTap.stop()
        engine.closeOverlay(silent: true)
        engine.stopAll()
        guard Date().timeIntervalSince(lastUIRecovery) > 15,
              let url = webView.url, isStudioPage(url) else {
            showLoadError("Процесс интерфейса завершился.")
            return
        }
        lastUIRecovery = Date()
        webView.load(URLRequest(url: url))
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let issue = error as NSError
        if issue.domain == NSURLErrorDomain && issue.code == NSURLErrorCancelled { return }
        guard let url = issue.userInfo[NSURLErrorFailingURLErrorKey] as? URL ?? webView.url,
              isStudioPage(url) else { return }
        showLoadError(error.localizedDescription)
    }

    // Never let the UI WebView accidentally open external browser links
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        if navigationAction.targetFrame?.isMainFrame == true {
            if isStudioPage(url) {
                decisionHandler(.allow)
                return
            }
            decisionHandler(.cancel)
            return
        }
        // Allow SoundCloud & Spotify embed iframes inside studio.html
        decisionHandler(.allow)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
