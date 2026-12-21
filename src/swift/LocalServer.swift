import Foundation
import Network

final class LocalServer {
    let webRoot: URL
    let stateStore: AppStateStore
    let token: String
    private(set) var port: UInt16 = 0

    private var listener: NWListener?
    private let queue = DispatchQueue(label: "local.resonance.http", qos: .userInitiated, attributes: .concurrent)

    init(webRoot: URL, stateStore: AppStateStore) {
        self.webRoot = webRoot
        self.stateStore = stateStore
        self.token = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
    }

    func start(onFailure: ((Error) -> Void)? = nil, onReady: @escaping (UInt16) -> Void) {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: .any)
        params.allowLocalEndpointReuse = true

        do {
            let listener = try NWListener(using: params)
            self.listener = listener
            listener.stateUpdateHandler = { [weak self, weak listener] state in
                DispatchQueue.main.async {
                    guard let self = self, let listener = listener, self.listener === listener else { return }
                    switch state {
                    case .ready:
                        if let p = listener.port?.rawValue, self.port == 0 {
                            self.port = p
                            onReady(p)
                        }
                    case .failed(let error):
                        onFailure?(error)
                    default: break
                    }
                }
            }
            listener.newConnectionHandler = { [weak self] conn in
                self?.handle(connection: conn)
            }
            listener.start(queue: queue)
        } catch {
            onFailure?(error)
        }
    }

    func stop() {
        listener?.cancel()
        listener = nil
        port = 0
    }

    private func handle(connection: NWConnection) {
        connection.start(queue: queue)
        receiveRequest(connection: connection, buffer: Data())
    }

    private func receiveRequest(connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
            guard let self = self else { connection.cancel(); return }
            if error != nil { connection.cancel(); return }
            var buf = buffer
            if let data = data { buf.append(data) }

            let headerEnd = Data("\r\n\r\n".utf8)
            if let range = buf.range(of: headerEnd) {
                let headerData = buf.subdata(in: 0..<range.lowerBound)
                self.dispatchRequest(headerData: headerData, connection: connection)
            } else if isComplete || buf.count > 131072 {
                connection.cancel()
            } else {
                self.receiveRequest(connection: connection, buffer: buf)
            }
        }
    }

    private func dispatchRequest(headerData: Data, connection: NWConnection) {
        guard let headerText = String(data: headerData, encoding: .utf8) else {
            sendSimple(connection, status: "400 Bad Request", body: Data())
            return
        }
        let lines = headerText.components(separatedBy: "\r\n")
        guard let requestLine = lines.first else {
            sendSimple(connection, status: "400 Bad Request", body: Data())
            return
        }
        let parts = requestLine.split(separator: " ", maxSplits: 2)
        guard parts.count >= 2 else {
            sendSimple(connection, status: "400 Bad Request", body: Data())
            return
        }
        let method = String(parts[0]).uppercased()
        guard method == "GET" || method == "HEAD" else {
            sendSimple(connection, status: "405 Method Not Allowed", body: Data())
            return
        }

        let rawTarget = String(parts[1])
        guard let comps = URLComponents(string: "http://127.0.0.1" + rawTarget) else {
            sendSimple(connection, status: "400 Bad Request", body: Data())
            return
        }
        let path = comps.path
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            if let idx = line.firstIndex(of: ":") {
                let k = line[..<idx].trimmingCharacters(in: .whitespaces).lowercased()
                let v = line[line.index(after: idx)...].trimmingCharacters(in: .whitespaces)
                headers[k] = v
            }
        }

        // Local audio streaming with HTTP Range support
        if path.hasPrefix("/local-audio/") {
            let queryToken = comps.queryItems?.first(where: { $0.name == "token" })?.value
            guard queryToken == token else {
                sendSimple(connection, status: "403 Forbidden", body: Data())
                return
            }
            let id = String(path.dropFirst("/local-audio/".count))
            guard let fileURL = stateStore.localFileURL(for: id) else {
                sendSimple(connection, status: "404 Not Found", body: Data())
                return
            }
            serveFile(connection, fileURL: fileURL, method: method, rangeHeader: headers["range"])
            return
        }

        // Local album cover art
        if path.hasPrefix("/local-art/") {
            let queryToken = comps.queryItems?.first(where: { $0.name == "token" })?.value
            guard queryToken == token else {
                sendSimple(connection, status: "403 Forbidden", body: Data())
                return
            }
            let id = String(path.dropFirst("/local-art/".count))
            guard let fileURL = stateStore.coverFileURL(for: id) else {
                sendSimple(connection, status: "404 Not Found", body: Data())
                return
            }
            serveFile(connection, fileURL: fileURL, method: method, rangeHeader: nil, cacheControl: "public, max-age=86400")
            return
        }

        // Static bundled UI assets
        let cleanRel = (path == "/" ? "studio.html" : String(path.dropFirst()))
        if cleanRel.contains("..") || cleanRel.contains("\\") {
            sendSimple(connection, status: "403 Forbidden", body: Data())
            return
        }
        let targetURL = webRoot.appendingPathComponent(cleanRel).resolvingSymlinksInPath()
        let rootPath = webRoot.resolvingSymlinksInPath().path
        let allowedPrefix = rootPath.hasSuffix("/") ? rootPath : rootPath + "/"
        var isDir: ObjCBool = false
        guard targetURL.path.hasPrefix(allowedPrefix),
              FileManager.default.fileExists(atPath: targetURL.path, isDirectory: &isDir),
              !isDir.boolValue else {
            sendSimple(connection, status: "404 Not Found", body: Data())
            return
        }
        serveFile(connection, fileURL: targetURL, method: method, rangeHeader: headers["range"], cacheControl: "no-store")
    }

    private func serveFile(
        _ connection: NWConnection,
        fileURL: URL,
        method: String,
        rangeHeader: String?,
        cacheControl: String = "no-cache"
    ) {
        let resolvedFile = fileURL.resolvingSymlinksInPath()
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: resolvedFile.path),
              attrs[.type] as? FileAttributeType == .typeRegular,
              let totalSize = (attrs[.size] as? NSNumber)?.int64Value else {
            sendSimple(connection, status: "404 Not Found", body: Data())
            return
        }

        let mime = mimeType(for: fileURL.pathExtension.lowercased())

        var start: Int64 = 0
        var end = totalSize - 1
        var isPartial = false
        if let header = rangeHeader, header.lowercased().hasPrefix("bytes=") {
            let spec = header.dropFirst(6)
            let bounds = spec.split(separator: "-", omittingEmptySubsequences: false)
            // Unsupported multi-range requests fall back to the full representation.
            if !spec.contains(","), bounds.count == 2 {
                if bounds[0].isEmpty, let suffix = Int64(bounds[1]), suffix >= 0 {
                    start = max(0, totalSize - suffix)
                    isPartial = true
                } else if let first = Int64(bounds[0]), first >= 0 {
                    if bounds[1].isEmpty {
                        start = first
                        isPartial = true
                    } else if let last = Int64(bounds[1]), last >= 0 {
                        start = first
                        end = min(last, end)
                        isPartial = true
                    }
                }
            }
            if isPartial && (start >= totalSize || start > end) {
                let resp = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */\(totalSize)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                connection.send(content: Data(resp.utf8), completion: .contentProcessed { _ in connection.cancel() })
                return
            }
        }

        let contentLength = totalSize == 0 ? 0 : (end - start + 1)
        var header = isPartial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n"
        header += "Content-Type: \(mime)\r\n"
        header += "Accept-Ranges: bytes\r\n"
        header += "Cache-Control: \(cacheControl)\r\n"
        header += "Content-Length: \(contentLength)\r\n"
        if isPartial {
            header += "Content-Range: bytes \(start)-\(end)/\(totalSize)\r\n"
        }
        header += "Connection: close\r\n\r\n"

        if method == "HEAD" || contentLength == 0 {
            connection.send(content: Data(header.utf8), completion: .contentProcessed { _ in connection.cancel() })
            return
        }

        guard let fh = try? FileHandle(forReadingFrom: resolvedFile) else {
            sendSimple(connection, status: "500 Internal Server Error", body: Data())
            return
        }
        do {
            try fh.seek(toOffset: UInt64(start))
            connection.send(content: Data(header.utf8), completion: .contentProcessed { error in
                if error == nil {
                    self.sendFileBody(fh, remaining: contentLength, connection: connection)
                } else {
                    try? fh.close()
                    connection.cancel()
                }
            })
        } catch {
            try? fh.close()
            sendSimple(connection, status: "500 Internal Server Error", body: Data())
        }
    }

    private func sendFileBody(_ file: FileHandle, remaining: Int64, connection: NWConnection) {
        guard remaining > 0,
              let data = try? file.read(upToCount: Int(min(remaining, 256 * 1024))),
              !data.isEmpty else {
            try? file.close()
            connection.cancel()
            return
        }
        connection.send(content: data, completion: .contentProcessed { error in
            self.sendFileBody(file, remaining: error == nil ? remaining - Int64(data.count) : 0, connection: connection)
        })
    }

    private func sendSimple(_ connection: NWConnection, status: String, body: Data) {
        let header = "HTTP/1.1 \(status)\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
        var payload = Data(header.utf8)
        payload.append(body)
        connection.send(content: payload, completion: .contentProcessed { _ in connection.cancel() })
    }

    private func mimeType(for ext: String) -> String {
        switch ext {
        case "html": return "text/html; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "js": return "application/javascript; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "svg": return "image/svg+xml"
        case "mp3": return "audio/mpeg"
        case "aac": return "audio/aac"
        case "m4a", "alac", "mp4": return "audio/mp4"
        case "flac": return "audio/flac"
        case "wav": return "audio/wav"
        case "aif", "aiff": return "audio/aiff"
        case "ogg", "opus": return "audio/ogg"
        case "caf": return "audio/x-caf"
        default: return "application/octet-stream"
        }
    }
}
