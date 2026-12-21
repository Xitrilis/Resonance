[Русский](../README.md) · [Download for Mac](https://github.com/Xitrilis/Resonance/releases/download/v3.0/Resonance-3.0-macOS-arm64.zip) · [Release notes](https://github.com/Xitrilis/Resonance/releases/tag/v3.0)

# Resonance for Mac

Queue an album from Yandex Music, a SoundCloud remix, a track from Spotify and a recording from your Mac. One set of media controls handles all four sources.

[Download the original film with sound · 1080p at 60 fps · 83.7 MB](https://github.com/Xitrilis/Resonance/releases/download/v3.0/Resonance-Promo-v6.2.mp4)

https://github.com/user-attachments/assets/27b49b4d-6ff7-4c8b-8970-97fb4cf112fa

## Get started

Resonance 3.0 (build 6) runs on Apple Silicon Macs with macOS 12 or later. The interface is in Russian. This build is ad hoc signed and has not been notarized by Apple. macOS may warn you when opening it. You can also build it locally.

1. Unzip the download and drag **Resonance.app** to Applications.
2. Press **⌘O** to import a file or folder. Local playback works without a streaming account.
3. Open **Сервисы** to sign in to a music service. Press **⌘R** to refresh the library.
4. Press **⌘F** to search your collection. Press **Enter** to search service catalogs.
5. Press **L** to show lyrics. Click a timed line to jump to it. For local tracks, keep a matching file such as `Song.lrc` alongside `Song.flac`.

![The light theme as shown in the film](light.jpg)

The six-band equalizer changes playback for local files. For streaming tracks, the bands affect the visualization. Service availability and full playback depend on your account, region and the service’s web player. Some tracks may only play a preview. Resonance is an independent project.

## Data and access

The library, history, queue, local paths and caches live under `~/Library/Application Support/Resonance`. WebKit keeps service sessions. Use **Настройки → Сервисы и данные → Выйти** to sign out. Lyrics lookup can send song titles, artist names and duration to LRCLIB, including for local tracks.

The interface runs on the Mac’s loopback address. Live streaming visuals on macOS 14.2 or later can use the system-wide audio output, including sound from other apps. You can decline this permission. Avoid sharing your state file, session data or local audio URLs.

## Build and test

Use an Apple Silicon Mac with current Xcode Command Line Tools and Python 3. Tests also require Node.js (tested with version 24).

```sh
git clone https://github.com/Xitrilis/Resonance.git
cd Resonance
make build
make test
```

The app is created at `outputs/Resonance/Resonance.app`. The test suite uses simulated service responses and does not require a music account.
