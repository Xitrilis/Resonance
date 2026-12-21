import Foundation
import CryptoKit

final class LyricsLoader {
    private let lyricsDir: URL
    private let lock = NSLock()
    private var memoryCache: [String: [String: Any]] = [:]
    private var inFlight: [String: [([String: Any]) -> Void]] = [:]

    private let hitTTL: TimeInterval = 14 * 24 * 3600
    private let missTTL: TimeInterval = 6 * 3600

    init(lyricsDir: URL) {
        self.lyricsDir = lyricsDir
        try? FileManager.default.createDirectory(at: lyricsDir, withIntermediateDirectories: true)
    }

    func fetchLyrics(
        key: String,
        title: String,
        artist: String,
        duration: Double,
        source: String,
        localFileURL: URL?,
        force: Bool = false,
        completion: @escaping ([String: Any]) -> Void
    ) {
        let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !key.isEmpty, !trimmedTitle.isEmpty else {
            completion(["found": false])
            return
        }

        if !force {
            lock.lock()
            if let cached = memoryCache[key] {
                lock.unlock()
                completion(cached)
                return
            }
            lock.unlock()

            if let disk = loadDiskCache(key: key) {
                lock.lock()
                memoryCache[key] = disk
                lock.unlock()
                completion(disk)
                return
            }
        }

        // Local .lrc sidecar takes priority for local audio files
        if source == "local", let localURL = localFileURL, let sidecar = loadLocalSidecar(audioURL: localURL) {
            cacheResult(key: key, payload: sidecar, writeDisk: false)
            completion(sidecar)
            return
        }

        lock.lock()
        if inFlight[key] != nil {
            inFlight[key]?.append(completion)
            lock.unlock()
            return
        }
        inFlight[key] = [completion]
        lock.unlock()

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let result = self.resolveFromLRCLIB(title: trimmedTitle, artist: artist, duration: duration)
            self.cacheResult(key: key, payload: result, writeDisk: true)
            self.finish(key: key, payload: result)
        }
    }

    private func finish(key: String, payload: [String: Any]) {
        lock.lock()
        let callbacks = inFlight.removeValue(forKey: key) ?? []
        lock.unlock()
        for cb in callbacks {
            cb(payload)
        }
    }

    private func cacheResult(key: String, payload: [String: Any], writeDisk: Bool) {
        lock.lock()
        if memoryCache.count > 120 { memoryCache.removeAll() }
        memoryCache[key] = payload
        lock.unlock()
        if writeDisk {
            saveDiskCache(key: key, payload: payload)
        }
    }

    private func cacheFileURL(for key: String) -> URL {
        let digest = SHA256.hash(data: Data(key.utf8))
        let hex = digest.map { String(format: "%02x", $0) }.joined()
        return lyricsDir.appendingPathComponent("\(hex.prefix(28)).json")
    }

    private func loadDiskCache(key: String) -> [String: Any]? {
        let file = cacheFileURL(for: key)
        guard let data = try? Data(contentsOf: file),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let savedAt = obj["savedAt"] as? Double else {
            return nil
        }
        let found = obj["found"] as? Bool ?? false
        let age = Date().timeIntervalSince1970 - savedAt
        if age < 0 || age > (found ? hitTTL : missTTL) {
            return nil
        }
        var out = obj
        out.removeValue(forKey: "savedAt")
        return out
    }

    private func saveDiskCache(key: String, payload: [String: Any]) {
        var wrapped = payload
        wrapped["savedAt"] = Date().timeIntervalSince1970
        guard let data = try? JSONSerialization.data(withJSONObject: wrapped) else { return }
        try? data.write(to: cacheFileURL(for: key), options: .atomic)
    }

    private func loadLocalSidecar(audioURL: URL) -> [String: Any]? {
        let lrcURL = audioURL.deletingPathExtension().appendingPathExtension("lrc")
        guard FileManager.default.fileExists(atPath: lrcURL.path),
              let raw = try? String(contentsOf: lrcURL, encoding: .utf8) else {
            return nil
        }
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        let synced = hasLRCTimestamps(text)
        return [
            "found": true,
            "synced": synced,
            "lrc": synced ? text : "",
            "plain": synced ? stripLRCTimestamps(text) : text,
            "provider": "local-lrc"
        ]
    }

    // MARK: - LRCLIB Lookup

    private struct Candidate {
        let trackName: String
        let artistName: String
        let duration: Double
        let instrumental: Bool
        let syncedLyrics: String
        let plainLyrics: String
    }

    private func resolveFromLRCLIB(title: String, artist: String, duration: Double) -> [String: Any] {
        let cleanTitle = cleanTrackTitle(title)
        let commaArtist = firstArtistGroup(artist)
        let leadArtist = firstSingleArtist(artist)
        let usefulArtist = isUsefulArtist(commaArtist) ? commaArtist : ""

        // 1. Fast exact /api/get when duration & artist are known
        if !usefulArtist.isEmpty, duration > 10 {
            if let exact = requestGet(trackName: title, artistName: usefulArtist, duration: duration),
               !exact.instrumental, !exact.syncedLyrics.isEmpty {
                return buildFoundPayload(exact, allowSynced: true)
            }
            if cleanTitle != title,
               let exactClean = requestGet(trackName: cleanTitle, artistName: usefulArtist, duration: duration),
               !exactClean.instrumental, !exactClean.syncedLyrics.isEmpty {
                return buildFoundPayload(exactClean, allowSynced: true)
            }
        }

        // 2. Smart /api/search cascade
        var candidates: [Candidate] = []
        if !usefulArtist.isEmpty {
            candidates.append(contentsOf: requestSearch(trackName: cleanTitle, artistName: usefulArtist, query: nil))
            if candidates.isEmpty, !leadArtist.isEmpty, leadArtist.lowercased() != usefulArtist.lowercased() {
                candidates.append(contentsOf: requestSearch(trackName: cleanTitle, artistName: leadArtist, query: nil))
            }
        }
        if candidates.isEmpty, cleanTitle != title, !usefulArtist.isEmpty {
            candidates.append(contentsOf: requestSearch(trackName: title, artistName: usefulArtist, query: nil))
        }
        if candidates.isEmpty {
            let q = usefulArtist.isEmpty ? cleanTitle : "\(cleanTitle) \(leadArtist.isEmpty ? usefulArtist : leadArtist)"
            candidates.append(contentsOf: requestSearch(trackName: nil, artistName: nil, query: q))
        }

        guard let picked = pickBestCandidate(
            candidates: candidates,
            rawTitle: title,
            cleanTitle: cleanTitle,
            rawArtist: usefulArtist.isEmpty ? "" : artist,
            duration: duration
        ) else {
            return ["found": false]
        }

        return buildFoundPayload(picked.candidate, allowSynced: picked.allowSynced)
    }

    private func buildFoundPayload(_ c: Candidate, allowSynced: Bool) -> [String: Any] {
        let useSync = allowSynced && !c.syncedLyrics.isEmpty && hasLRCTimestamps(c.syncedLyrics)
        let plain = !c.plainLyrics.isEmpty ? c.plainLyrics : stripLRCTimestamps(c.syncedLyrics)
        return [
            "found": true,
            "synced": useSync,
            "lrc": useSync ? c.syncedLyrics : "",
            "plain": plain,
            "provider": "lrclib",
            "matchedTitle": c.trackName,
            "matchedArtist": c.artistName
        ]
    }

    private func requestGet(trackName: String, artistName: String, duration: Double) -> Candidate? {
        var comps = URLComponents(string: "https://lrclib.net/api/get")!
        comps.queryItems = [
            URLQueryItem(name: "track_name", value: trackName),
            URLQueryItem(name: "artist_name", value: artistName),
            URLQueryItem(name: "duration", value: String(Int(round(duration))))
        ]
        guard let url = comps.url,
              let data = fetchSyncData(url: url),
              let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        return parseCandidate(dict)
    }

    private func requestSearch(trackName: String?, artistName: String?, query: String?) -> [Candidate] {
        var comps = URLComponents(string: "https://lrclib.net/api/search")!
        var items: [URLQueryItem] = []
        if let q = query, !q.isEmpty {
            items.append(URLQueryItem(name: "q", value: q))
        } else {
            if let t = trackName, !t.isEmpty { items.append(URLQueryItem(name: "track_name", value: t)) }
            if let a = artistName, !a.isEmpty { items.append(URLQueryItem(name: "artist_name", value: a)) }
        }
        comps.queryItems = items
        guard let url = comps.url,
              let data = fetchSyncData(url: url),
              let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return []
        }
        return arr.compactMap { parseCandidate($0) }
    }

    private func fetchSyncData(url: URL) -> Data? {
        var req = URLRequest(url: url, timeoutInterval: 7.5)
        req.httpShouldHandleCookies = false
        req.setValue("Resonance/3.0 (macOS)", forHTTPHeaderField: "User-Agent")
        req.setValue("application/json", forHTTPHeaderField: "Accept")

        let sem = DispatchSemaphore(value: 0)
        var resultData: Data?
        URLSession.shared.dataTask(with: req) { data, response, _ in
            if let http = response as? HTTPURLResponse, http.statusCode == 200 {
                resultData = data
            }
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 8.0)
        return resultData
    }

    private func parseCandidate(_ dict: [String: Any]) -> Candidate? {
        let trackName = (dict["trackName"] as? String ?? dict["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let artistName = (dict["artistName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let duration = (dict["duration"] as? NSNumber)?.doubleValue ?? 0
        let instrumental = dict["instrumental"] as? Bool ?? false
        let synced = (dict["syncedLyrics"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let plain = (dict["plainLyrics"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if trackName.isEmpty || (synced.isEmpty && plain.isEmpty) { return nil }
        return Candidate(
            trackName: trackName,
            artistName: artistName,
            duration: duration,
            instrumental: instrumental,
            syncedLyrics: synced,
            plainLyrics: plain
        )
    }

    // MARK: - Candidate Scoring & Normalization

    private func pickBestCandidate(
        candidates: [Candidate],
        rawTitle: String,
        cleanTitle: String,
        rawArtist: String,
        duration: Double
    ) -> (candidate: Candidate, allowSynced: Bool)? {
        let normRaw = normalize(rawTitle)
        let normClean = normalize(cleanTitle)
        let targetArtistTokens = tokenizeArtist(rawArtist)
        let normArtistFull = normalize(rawArtist)

        var bestScore = -1000.0
        var bestResult: (Candidate, Bool)?

        for c in candidates {
            if c.instrumental { continue }
            let cTitle = normalize(c.trackName)
            let cTitleClean = normalize(cleanTrackTitle(c.trackName))
            if cTitle.isEmpty { continue }

            // Title similarity gate
            var titleScore = 0.0
            if cTitle == normRaw || cTitle == normClean || cTitleClean == normClean {
                titleScore = 52
            } else if normClean.count >= 4 && (cTitle.contains(normClean) || normClean.contains(cTitle)) {
                titleScore = 30
            } else {
                continue
            }

            // Artist similarity gate
            var artistScore = 0.0
            if !targetArtistTokens.isEmpty {
                let cTokens = tokenizeArtist(c.artistName)
                let cNorm = normalize(c.artistName)
                let overlap = targetArtistTokens.intersection(cTokens)
                if cNorm == normArtistFull && !cNorm.isEmpty {
                    artistScore = 40
                } else if !overlap.isEmpty {
                    let ratio = Double(overlap.count) / Double(max(1, min(targetArtistTokens.count, cTokens.count)))
                    artistScore = 18 + ratio * 18 + Double(min(3, overlap.count)) * 4
                } else if cNorm.count >= 3 && normArtistFull.count >= 3 && (cNorm.contains(normArtistFull) || normArtistFull.contains(cNorm)) {
                    artistScore = 24
                } else {
                    continue
                }
            } else {
                artistScore = 12
            }

            // Duration check
            var durScore = 0.0
            var allowSynced = !c.syncedLyrics.isEmpty
            if duration > 10 && c.duration > 10 {
                let diff = abs(c.duration - duration)
                if diff > 26 {
                    continue
                } else if diff <= 3.5 {
                    durScore = 32
                } else if diff <= 8.0 {
                    durScore = 18
                } else if diff <= 14.0 {
                    durScore = 6
                } else {
                    durScore = -10
                    allowSynced = false
                }
            }

            let syncScore = (allowSynced && !c.syncedLyrics.isEmpty) ? 38.0 : 10.0
            let total = titleScore + artistScore + durScore + syncScore
            if total >= 65 && total > bestScore {
                bestScore = total
                bestResult = (c, allowSynced)
            }
        }

        return bestResult
    }

    private func cleanTrackTitle(_ raw: String) -> String {
        var s = raw
        let patterns = [
            #"\s*[\(\[]([^)\]]*(?:remix|edit|mix|version|ver\.|live|acoustic|remaster|slowed|reverb|speed\s*up|sped\s*up|speed\s*down|nightcore|feat\.?|ft\.?|prod\.?|radio|extended|instrumental|karaoke)[^)\]]*)[\)\]]"#,
            #"\s+[-–—]\s+(?:slowed|sped\s*up|speed\s*up|reverb|remix|live|acoustic|remaster|radio\s*edit|extended|nightcore).*$"#,
            #"\s+(?:feat\.?|ft\.?)\s+.*$"#,
            #"\s+[^\s\(\[]+\s+remix$"#
        ]
        for pat in patterns {
            if let rx = try? NSRegularExpression(pattern: pat, options: [.caseInsensitive]) {
                let range = NSRange(s.startIndex..<s.endIndex, in: s)
                s = rx.stringByReplacingMatches(in: s, options: [], range: range, withTemplate: "")
            }
        }
        let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? raw.trimmingCharacters(in: .whitespacesAndNewlines) : trimmed
    }

    private func firstArtistGroup(_ raw: String) -> String {
        let parts = raw.components(separatedBy: CharacterSet(charactersIn: ",;"))
        return (parts.first ?? raw).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func firstSingleArtist(_ raw: String) -> String {
        let group = firstArtistGroup(raw)
        if let rx = try? NSRegularExpression(pattern: #"\s+(?:feat\.?|ft\.?|&|x|×)\s+"#, options: [.caseInsensitive]) {
            let range = NSRange(group.startIndex..<group.endIndex, in: group)
            if let m = rx.firstMatch(in: group, options: [], range: range),
               let r = Range(m.range, in: group) {
                return String(group[..<r.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
        return group
    }

    private func isUsefulArtist(_ s: String) -> Bool {
        let low = s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if low.isEmpty { return false }
        return !["resonance", "на этом mac", "яндекс музыка", "soundcloud", "spotify", "unknown", "unknown artist"].contains(low)
    }

    private func normalize(_ s: String) -> String {
        let lowered = s.lowercased().replacingOccurrences(of: "ё", with: "е")
        var out = ""
        var prevSpace = false
        for scalar in lowered.unicodeScalars {
            if CharacterSet.alphanumerics.contains(scalar) {
                out.unicodeScalars.append(scalar)
                prevSpace = false
            } else if !prevSpace && !out.isEmpty {
                out.append(" ")
                prevSpace = true
            }
        }
        return out.trimmingCharacters(in: .whitespaces)
    }

    private func tokenizeArtist(_ s: String) -> Set<String> {
        let stop: Set<String> = ["feat", "ft", "and", "the", "x", "with", "prod"]
        let parts = normalize(s).split(separator: " ").map(String.init)
        let filtered = parts.filter { !stop.contains($0) && ($0.count >= 2 || parts.count == 1) }
        return Set(filtered)
    }

    private func hasLRCTimestamps(_ text: String) -> Bool {
        text.range(of: #"\[\d{1,3}:\d{2}(?:[.,]\d{1,3})?\]"#, options: .regularExpression) != nil
    }

    private func stripLRCTimestamps(_ text: String) -> String {
        guard let rx = try? NSRegularExpression(pattern: #"\[[^\]]+\]"#, options: []) else { return text }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return rx.stringByReplacingMatches(in: text, options: [], range: range, withTemplate: "")
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .joined(separator: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
