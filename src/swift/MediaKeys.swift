import Cocoa
import MediaPlayer

final class MediaKeyController {
    var onCommand: ((String, [String: Any]) -> Void)?

    private var lastArtURL: String = ""
    private var cachedArtwork: MPMediaItemArtwork?
    private var artworkRequest: URLSessionDataTask?

    init() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            self?.onCommand?("play", [:])
            return .success
        }

        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            self?.onCommand?("pause", [:])
            return .success
        }

        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.onCommand?("toggle", [:])
            return .success
        }

        center.nextTrackCommand.isEnabled = true
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.onCommand?("next", [:])
            return .success
        }

        center.previousTrackCommand.isEnabled = true
        center.previousTrackCommand.addTarget { [weak self] _ in
            self?.onCommand?("prev", [:])
            return .success
        }

        center.changePlaybackPositionCommand.isEnabled = true
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let posEvent = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            self?.onCommand?("seek", ["value": posEvent.positionTime])
            return .success
        }
    }

    func updateNowPlaying(
        title: String,
        artist: String,
        duration: Double,
        elapsed: Double,
        playing: Bool,
        artURL: String?
    ) {
        let center = MPNowPlayingInfoCenter.default()
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: artist,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: max(0, elapsed)
        ]
        if duration > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = duration
        }
        let art = artURL.flatMap(URL.init(string:)).flatMap { url -> URL? in
            url.scheme == "https" || (url.scheme == "http" && url.host == "127.0.0.1") ? url : nil
        }
        let artAddress = art?.absoluteString ?? ""
        if lastArtURL != artAddress {
            artworkRequest?.cancel()
            artworkRequest = nil
            lastArtURL = artAddress
            cachedArtwork = nil
        }
        if let artwork = cachedArtwork {
            info[MPMediaItemPropertyArtwork] = artwork
        }

        center.nowPlayingInfo = info
        center.playbackState = playing ? .playing : .paused

        if let url = art, artworkRequest == nil, cachedArtwork == nil {
            let request = URLRequest(url: url, timeoutInterval: 12)
            artworkRequest = URLSession.shared.dataTask(with: request) { [weak self] data, _, error in
                guard error == nil, let self = self, let data = data, let img = NSImage(data: data),
                      img.size.width > 0, img.size.height > 0 else { return }
                let artwork = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
                DispatchQueue.main.async {
                    guard self.lastArtURL == artAddress else { return }
                    self.cachedArtwork = artwork
                    var current = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
                    current[MPMediaItemPropertyArtwork] = artwork
                    MPNowPlayingInfoCenter.default().nowPlayingInfo = current
                }
            }
            artworkRequest?.resume()
        }
    }

    func clear() {
        artworkRequest?.cancel()
        artworkRequest = nil
        lastArtURL = ""
        cachedArtwork = nil
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        MPNowPlayingInfoCenter.default().playbackState = .stopped
    }
}
