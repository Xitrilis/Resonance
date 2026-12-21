import Cocoa
import AVFoundation
import CryptoKit

struct TrackItem: Codable {
    var source: String
    var key: String
    var title: String
    var artist: String
    var art: String
    var url: String
    var duration: Double?
    var trackId: String?
    var uri: String?
    var liked: Bool?
    var waveformUrl: String?
    var playbackAccess: String?
    var filePath: String?
    var localId: String?
    var artId: String?
}

enum AppTheme: String, Codable {
    case dark, light

    var windowBackground: NSColor {
        self == .light
            ? NSColor(srgbRed: 0.94, green: 0.95, blue: 0.97, alpha: 1)
            : NSColor(srgbRed: 0.063, green: 0.067, blue: 0.094, alpha: 1)
    }
}

enum AppIconStyle: String, Codable {
    case theme, dark, light

    func resolved(for theme: AppTheme) -> AppTheme {
        self == .theme ? theme : self == .light ? .light : .dark
    }
}

struct PersistedState: Codable {
    var collections: [String: [TrackItem]] = [:]
    var discover: [String: [TrackItem]] = [:]
    var states: [String: String] = [:]
    var accounts: [String: String] = [:]
    var times: [String: Double] = [:]
    var localTracks: [TrackItem] = []
    var recentlyPlayed: [TrackItem] = []
    var newTrackKeys: [String] = []
    var queue: [TrackItem] = []
    var queuePosition: Int = -1
    var current: TrackItem? = nil
    var volume: Double = 0.85
    var muted: Bool = false
    var shuffle: Bool = false
    var repeatMode: String = "off" // off | all | one
    var widgetCompact: Bool = false
    var appTheme: AppTheme = .dark
    var appIconStyle: AppIconStyle = .theme
    var dockVisualizer: String = "gemini"
    var vizMode: String = "wave" // wave | spectrum | ribbon | flat
    var cursorStyle: String = "dot" // dot | comet | pulse | vinyl | note | spark
    var waveSensitivity: Double = 1.0
    var glowLevel: String = "medium" // off | soft | medium | vivid
    var adaptivePalette: Bool = true
    var vinylSpin: Bool = true
    var alwaysStartZero: Bool = true
    var autoAdvance: Bool = true
    var smoothFade: Bool = true
    var eqEnabled: Bool = false
    var eqPreset: String = "flat"
    var eqBands: [Double] = [0, 0, 0, 0, 0, 0]
    var lyricsLayout: String = "hybrid" // hybrid | full

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        collections = try c.decodeIfPresent([String: [TrackItem]].self, forKey: .collections) ?? [:]
        discover = try c.decodeIfPresent([String: [TrackItem]].self, forKey: .discover) ?? [:]
        states = try c.decodeIfPresent([String: String].self, forKey: .states) ?? [:]
        accounts = try c.decodeIfPresent([String: String].self, forKey: .accounts) ?? [:]
        times = try c.decodeIfPresent([String: Double].self, forKey: .times) ?? [:]
        localTracks = try c.decodeIfPresent([TrackItem].self, forKey: .localTracks) ?? []
        recentlyPlayed = try c.decodeIfPresent([TrackItem].self, forKey: .recentlyPlayed) ?? []
        newTrackKeys = try c.decodeIfPresent([String].self, forKey: .newTrackKeys) ?? []
        queue = try c.decodeIfPresent([TrackItem].self, forKey: .queue) ?? []
        queuePosition = try c.decodeIfPresent(Int.self, forKey: .queuePosition) ?? -1
        current = try c.decodeIfPresent(TrackItem.self, forKey: .current)
        volume = try c.decodeIfPresent(Double.self, forKey: .volume) ?? 0.85
        muted = try c.decodeIfPresent(Bool.self, forKey: .muted) ?? false
        shuffle = try c.decodeIfPresent(Bool.self, forKey: .shuffle) ?? false
        repeatMode = try c.decodeIfPresent(String.self, forKey: .repeatMode) ?? "off"
        widgetCompact = try c.decodeIfPresent(Bool.self, forKey: .widgetCompact) ?? false
        let savedTheme = try? c.decode(AppTheme.self, forKey: .appTheme)
        appTheme = savedTheme ?? .dark
        let savedIcon = try? c.decode(AppIconStyle.self, forKey: .appIconStyle)
        // A pre-theme preference matching the only available appearance becomes automatic.
        appIconStyle = savedTheme == nil && savedIcon == .dark ? .theme : savedIcon ?? .theme
        let savedVisualizer = try c.decodeIfPresent(String.self, forKey: .dockVisualizer)
        dockVisualizer = savedVisualizer == "gpt" ? "gpt" : "gemini"
        vizMode = try c.decodeIfPresent(String.self, forKey: .vizMode) ?? "wave"
        cursorStyle = try c.decodeIfPresent(String.self, forKey: .cursorStyle) ?? "dot"
        waveSensitivity = try c.decodeIfPresent(Double.self, forKey: .waveSensitivity) ?? 1.0
        glowLevel = try c.decodeIfPresent(String.self, forKey: .glowLevel) ?? "medium"
        adaptivePalette = try c.decodeIfPresent(Bool.self, forKey: .adaptivePalette) ?? true
        vinylSpin = try c.decodeIfPresent(Bool.self, forKey: .vinylSpin) ?? true
        alwaysStartZero = try c.decodeIfPresent(Bool.self, forKey: .alwaysStartZero) ?? true
        autoAdvance = try c.decodeIfPresent(Bool.self, forKey: .autoAdvance) ?? true
        smoothFade = try c.decodeIfPresent(Bool.self, forKey: .smoothFade) ?? true
        eqEnabled = try c.decodeIfPresent(Bool.self, forKey: .eqEnabled) ?? false
        eqPreset = try c.decodeIfPresent(String.self, forKey: .eqPreset) ?? "flat"
        let decodedBands = try c.decodeIfPresent([Double].self, forKey: .eqBands) ?? [0, 0, 0, 0, 0, 0]
        eqBands = decodedBands.count == 6 ? decodedBands : [0, 0, 0, 0, 0, 0]
        let savedLyricsLayout = try c.decodeIfPresent(String.self, forKey: .lyricsLayout)
        lyricsLayout = savedLyricsLayout == "full" ? "full" : "hybrid"
    }
}

final class AppStateStore {
    let supportDir: URL
    let coversDir: URL
    let waveformsDir: URL
    let lyricsDir: URL
    let stateFile: URL

    private(set) var state = PersistedState()
    private var localPathById: [String: URL] = [:]
    private var coverPathById: [String: URL] = [:]
    private let lock = NSLock()
    private let saveLock = NSLock()
    private var saveWorkItem: DispatchWorkItem?

    static let audioExtensions: Set<String> = [
        "mp3", "m4a", "aac", "flac", "wav", "aiff", "aif", "ogg", "opus", "alac", "mp4", "caf"
    ]

    init(supportDirectory: URL? = nil) {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        supportDir = supportDirectory ?? base.appendingPathComponent("Resonance", isDirectory: true)
        coversDir = supportDir.appendingPathComponent("covers", isDirectory: true)
        waveformsDir = supportDir.appendingPathComponent("waveforms", isDirectory: true)
        lyricsDir = supportDir.appendingPathComponent("lyrics", isDirectory: true)
        stateFile = supportDir.appendingPathComponent("state.json")

        try? FileManager.default.createDirectory(at: supportDir, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: coversDir, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: waveformsDir, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: lyricsDir, withIntermediateDirectories: true)
        load()
    }

    private func load() {
        guard let data = try? Data(contentsOf: stateFile) else { return }
        if let decoded = try? JSONDecoder().decode(PersistedState.self, from: data) {
            state = decoded
            // A removable music drive can be offline when the player starts.
            for track in state.localTracks {
                guard let path = track.filePath,
                      let localId = track.localId else { continue }
                localPathById[localId] = URL(fileURLWithPath: path)
                if let artId = track.artId {
                    let coverURL = coversDir.appendingPathComponent("\(artId).jpg")
                    if FileManager.default.fileExists(atPath: coverURL.path) {
                        coverPathById[artId] = coverURL
                    }
                }
            }
        }
    }

    func scheduleSave() {
        lock.lock()
        defer { lock.unlock() }
        saveWorkItem?.cancel()
        let item = DispatchWorkItem { [weak self] in
            self?.saveNow()
        }
        saveWorkItem = item
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.25, execute: item)
    }

    func saveNow() {
        saveLock.lock()
        defer { saveLock.unlock() }
        lock.lock()
        let snapshot = state
        lock.unlock()
        do {
            let data = try JSONEncoder().encode(snapshot)
            try data.write(to: stateFile, options: .atomic)
        } catch {
            NSLog("Resonance could not persist playback state: %@", error.localizedDescription)
        }
    }

    func mutate(_ block: (inout PersistedState) -> Void) {
        lock.lock()
        block(&state)
        lock.unlock()
        scheduleSave()
    }

    func snapshotJSON(serverPort: UInt16, token: String) -> [String: Any] {
        lock.lock()
        var copy = state
        lock.unlock()

        // Rewrite local track URLs for the active loopback server port & token
        copy.localTracks = copy.localTracks.map { rewriteLocalTrack($0, port: serverPort, token: token) }
        copy.recentlyPlayed = copy.recentlyPlayed.map { $0.source == "local" ? rewriteLocalTrack($0, port: serverPort, token: token) : $0 }
        copy.queue = copy.queue.map { $0.source == "local" ? rewriteLocalTrack($0, port: serverPort, token: token) : $0 }
        if let cur = copy.current, cur.source == "local" {
            copy.current = rewriteLocalTrack(cur, port: serverPort, token: token)
        }

        guard let data = try? JSONEncoder().encode(copy),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return [:]
        }
        return obj
    }

    func rewriteLocalTrack(_ t: TrackItem, port: UInt16, token: String) -> TrackItem {
        var out = t
        if let lid = t.localId {
            out.url = "http://127.0.0.1:\(port)/local-audio/\(lid)?token=\(token)"
        }
        if let aid = t.artId, coverFileURL(for: aid) != nil {
            out.art = "http://127.0.0.1:\(port)/local-art/\(aid)?token=\(token)"
        }
        return out
    }

    func localFileURL(for id: String) -> URL? {
        lock.lock()
        defer { lock.unlock() }
        return localPathById[id]
    }

    func coverFileURL(for id: String) -> URL? {
        lock.lock()
        defer { lock.unlock() }
        return coverPathById[id]
    }

    func clearCollection(_ service: String) {
        mutate { s in
            s.collections.removeValue(forKey: service)
            s.discover.removeValue(forKey: service)
            s.accounts.removeValue(forKey: service)
            s.times.removeValue(forKey: service)
            s.newTrackKeys.removeAll { $0.hasPrefix(service + ":") }
            s.states[service] = "login"
        }
    }

    func recordPlayed(_ track: TrackItem) {
        mutate { s in
            s.recentlyPlayed.removeAll { $0.key == track.key }
            s.recentlyPlayed.insert(track, at: 0)
            if s.recentlyPlayed.count > 24 {
                s.recentlyPlayed = Array(s.recentlyPlayed.prefix(24))
            }
        }
    }

    func removeLocalTrack(key: String) {
        mutate { s in
            if let removed = s.localTracks.first(where: { $0.key == key }) {
                if let lid = removed.localId { localPathById.removeValue(forKey: lid) }
            }
            s.localTracks.removeAll { $0.key == key }
            s.recentlyPlayed.removeAll { $0.key == key }
            s.newTrackKeys.removeAll { $0 == key }
            s.queuePosition = min(max(-1, s.queuePosition), s.queue.count - 1)
            s.queuePosition -= s.queue.prefix(s.queuePosition + 1).filter { $0.key == key }.count
            s.queue.removeAll { $0.key == key }
            if s.current?.key == key { s.current = nil }
        }
    }

    func importLocalURLs(_ urls: [URL], serverPort: UInt16, token: String, completion: @escaping ([TrackItem]) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            var audioFiles: [URL] = []
            let fm = FileManager.default
            for url in urls {
                var isDir: ObjCBool = false
                if fm.fileExists(atPath: url.path, isDirectory: &isDir) {
                    if isDir.boolValue {
                        if let enumerator = fm.enumerator(
                            at: url,
                            includingPropertiesForKeys: [.isRegularFileKey],
                            options: [.skipsHiddenFiles]
                        ) {
                            for case let fileURL as URL in enumerator {
                                if Self.audioExtensions.contains(fileURL.pathExtension.lowercased()) {
                                    audioFiles.append(fileURL)
                                }
                            }
                        }
                    } else if Self.audioExtensions.contains(url.pathExtension.lowercased()) {
                        audioFiles.append(url)
                    }
                }
            }

            audioFiles = Array(Set(audioFiles.map { $0.standardizedFileURL })).filter { url in
                let resolved = url.resolvingSymlinksInPath()
                let values = try? resolved.resourceValues(forKeys: [.isRegularFileKey])
                return values?.isRegularFile == true
            }
            audioFiles.sort { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }

            var added: [TrackItem] = []
            for fileURL in audioFiles {
                let item = self.extractMetadata(fileURL: fileURL)
                self.lock.lock()
                if let lid = item.localId {
                    self.localPathById[lid] = fileURL
                }
                if !self.state.localTracks.contains(where: { $0.key == item.key }) {
                    self.state.localTracks.insert(item, at: 0)
                    self.state.newTrackKeys.removeAll { $0 == item.key }
                    self.state.newTrackKeys.insert(item.key, at: 0)
                    if self.state.newTrackKeys.count > 60 {
                        self.state.newTrackKeys = Array(self.state.newTrackKeys.prefix(60))
                    }
                } else if let idx = self.state.localTracks.firstIndex(where: { $0.key == item.key }) {
                    self.state.localTracks[idx] = item
                }
                self.lock.unlock()
                added.append(self.rewriteLocalTrack(item, port: serverPort, token: token))
            }

            self.saveNow()
            DispatchQueue.main.async {
                completion(added)
            }
        }
    }

    private func extractMetadata(fileURL: URL) -> TrackItem {
        let canonicalPath = fileURL.standardizedFileURL.path
        let hash = sha256Hex(canonicalPath)
        let localId = String(hash.prefix(24))
        let asset = AVURLAsset(url: fileURL)

        var title = fileURL.deletingPathExtension().lastPathComponent
        var artist = "На этом Mac"
        var artId: String? = nil

        let items = asset.commonMetadata
        for meta in items {
            if meta.commonKey == .commonKeyTitle, let v = meta.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty {
                title = v
            } else if meta.commonKey == .commonKeyArtist, let v = meta.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty {
                artist = v
            } else if meta.commonKey == .commonKeyArtwork, let data = meta.dataValue, !data.isEmpty {
                let aid = String(sha256Hex(data).prefix(20))
                let coverURL = coversDir.appendingPathComponent("\(aid).jpg")
                if !FileManager.default.fileExists(atPath: coverURL.path) {
                    if let img = NSImage(data: data),
                       let tiff = img.tiffRepresentation,
                       let rep = NSBitmapImageRep(data: tiff),
                       let jpg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.82]) {
                        try? jpg.write(to: coverURL, options: .atomic)
                    } else {
                        try? data.write(to: coverURL, options: .atomic)
                    }
                }
                if FileManager.default.fileExists(atPath: coverURL.path) {
                    lock.lock()
                    coverPathById[aid] = coverURL
                    lock.unlock()
                    artId = aid
                }
            }
        }

        // Parse "Artist - Title" from filename if no artist tag found
        if artist == "На этом Mac" {
            let parts = title.components(separatedBy: " - ")
            if parts.count == 2 {
                let a = parts[0].trimmingCharacters(in: .whitespaces)
                let t = parts[1].trimmingCharacters(in: .whitespaces)
                if !a.isEmpty && !t.isEmpty {
                    artist = a
                    title = t
                }
            }
        }

        let secs = CMTimeGetSeconds(asset.duration)
        let duration: Double? = (secs.isFinite && secs > 0) ? secs : nil

        return TrackItem(
            source: "local",
            key: "local:\(localId)",
            title: title,
            artist: artist,
            art: "",
            url: "",
            duration: duration,
            filePath: canonicalPath,
            localId: localId,
            artId: artId
        )
    }

    private func sha256Hex(_ str: String) -> String {
        sha256Hex(Data(str.utf8))
    }

    private func sha256Hex(_ data: Data) -> String {
        let digest = SHA256.hash(data: data)
        return digest.map { String(format: "%02x", $0) }.joined()
    }
}
