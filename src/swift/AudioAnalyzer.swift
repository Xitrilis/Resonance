import Cocoa
import CoreAudio
import Accelerate
import AVFoundation
import CryptoKit
import os

// MARK: - Real-Time CoreAudio Process Tap + Accelerate vDSP FFT Beat Analyzer

final class CoreAudioTapAnalyzer {
    // Emits: (bands32 [0..100], wave128 [-100..100], bass 0..1, mid 0..1, high 0..1, rms 0..1, beat 0..1, liveSignal Bool, ioFresh Bool)
    var onFrame: (([Int], [Int], Double, Double, Double, Double, Double, Bool, Bool) -> Void)?
    var onStatusChange: ((String) -> Void)?

    private let statusLock = NSLock()
    private var currentStatus = "idle"
    var status: String {
        statusLock.lock()
        defer { statusLock.unlock() }
        return currentStatus
    } // idle | starting | active | silent | denied | unsupported

    private var tapID: AudioObjectID = kAudioObjectUnknown
    private var aggregateID: AudioObjectID = kAudioObjectUnknown
    private var ioProcID: AudioDeviceIOProcID?
    private var sampleRate: Double = 48000.0
    private var running = false
    private var hasReceivedNonZero = false
    private var silentTicks = 0
    private var startedAt: Date?

    // Ring buffer shared between CoreAudio IO thread and DSP timer thread
    private let ringSize = 4096
    private var ringBuffer: [Float]
    private var ringWritePos = 0
    private var lastIODataTime: CFAbsoluteTime = 0
    private var ringLock = os_unfair_lock()

    // DSP / FFT state: 1024-sample Hann window (10.6ms center latency!) zero-padded to 2048-pt FFT (23.4 Hz crisp bass resolution!)
    private let windowSize = 1024
    private let fftSize = 2048
    private let log2n: vDSP_Length = 11
    private var fftSetup: FFTSetup?
    private var hannWindow: [Float]
    private var analysisBuf: [Float]
    private var paddedBuf: [Float]
    private var realBuf: [Float]
    private var imagBuf: [Float]
    private var magnitudes: [Float]
    private var smoothedBands: [Float] = [Float](repeating: 0, count: 32)
    private var prevSpectrum: [Float] = [Float](repeating: 0, count: 1024)

    // Zero-lag beat-locked kick & snare transient tracker
    private var slowAGC: Float = 0.14
    private var kickFloor: Float = 0.04
    private var snareFloor: Float = 0.03
    private var beatEnv: Float = 0
    private var bassEnv: Float = 0
    private var midEnv: Float = 0
    private var highEnv: Float = 0
    private var rmsEnv: Float = 0

    private var timer: DispatchSourceTimer?
    private let dspQueue = DispatchQueue(label: "local.resonance.dsp", qos: .userInteractive)
    private let dspQueueKey = DispatchSpecificKey<Bool>()
    private var deviceListenerBlock: AudioObjectPropertyListenerBlock?
    private var outputRestart: DispatchWorkItem?

    init() {
        dspQueue.setSpecific(key: dspQueueKey, value: true)
        ringBuffer = [Float](repeating: 0, count: 4096)
        hannWindow = [Float](repeating: 0, count: 1024)
        analysisBuf = [Float](repeating: 0, count: 1024)
        paddedBuf = [Float](repeating: 0, count: 2048)
        realBuf = [Float](repeating: 0, count: 1024)
        imagBuf = [Float](repeating: 0, count: 1024)
        magnitudes = [Float](repeating: 0, count: 1024)
        vDSP_hann_window(&hannWindow, vDSP_Length(windowSize), Int32(vDSP_HANN_NORM))
        fftSetup = vDSP_create_fftsetup(log2n, FFTRadix(kFFTRadix2))
    }

    deinit {
        stop()
        if let setup = fftSetup {
            vDSP_destroy_fftsetup(setup)
        }
    }

    private func setStatus(_ next: String) {
        statusLock.lock()
        let changed = currentStatus != next
        currentStatus = next
        statusLock.unlock()
        if changed {
            DispatchQueue.main.async { [weak self] in
                guard let self = self, self.status == next else { return }
                self.onStatusChange?(next)
            }
        }
    }

    func start() -> [String: Any] {
        if running {
            // Self-heal if CoreAudio IOProc stopped delivering callbacks (or never delivered any after 2s)
            os_unfair_lock_lock(&ringLock)
            let lastIO = lastIODataTime
            os_unfair_lock_unlock(&ringLock)
            let staleIO = (lastIO > 0 && (CFAbsoluteTimeGetCurrent() - lastIO) > 1.8)
                || (lastIO == 0 && startedAt.map { Date().timeIntervalSince($0) > 2.0 } == true)
            if !staleIO {
                return ["ok": true, "status": status]
            }
            stop()
        }
        guard #available(macOS 14.2, *) else {
            setStatus("unsupported")
            return ["ok": false, "status": "unsupported", "error": "Требуется macOS 14.2 или новее"]
        }

        hasReceivedNonZero = false
        silentTicks = 0
        startedAt = Date()
        setStatus("starting")

        let ok = setupTapAndAggregate()
        if !ok {
            teardownTapAndAggregate()
            setStatus("denied")
            return ["ok": false, "status": "denied"]
        }

        running = true
        installOutputDeviceListener()
        startDSPTimer()
        return ["ok": true, "status": status]
    }

    func restart() -> [String: Any] {
        stop()
        return start()
    }

    func stop() {
        running = false
        outputRestart?.cancel()
        outputRestart = nil
        stopDSPTimer()
        removeOutputDeviceListener()
        teardownTapAndAggregate()
        hasReceivedNonZero = false
        silentTicks = 0
        beatEnv = 0
        bassEnv = 0
        midEnv = 0
        highEnv = 0
        rmsEnv = 0
        kickFloor = 0.04
        snareFloor = 0.03
        os_unfair_lock_lock(&ringLock)
        lastIODataTime = 0
        for i in 0..<ringBuffer.count { ringBuffer[i] = 0 }
        os_unfair_lock_unlock(&ringLock)
        for i in 0..<smoothedBands.count { smoothedBands[i] = 0 }
        setStatus("idle")
    }

    func openSystemSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture") {
            NSWorkspace.shared.open(url)
        }
    }

    @available(macOS 14.2, *)
    private func setupTapAndAggregate() -> Bool {
        let tapDesc = CATapDescription(monoGlobalTapButExcludeProcesses: [])
        tapDesc.name = "Resonance Live Audio"
        tapDesc.isPrivate = true
        tapDesc.muteBehavior = .unmuted

        var newTapID: AudioObjectID = kAudioObjectUnknown
        let tapStatus = AudioHardwareCreateProcessTap(tapDesc, &newTapID)
        guard tapStatus == noErr, newTapID != kAudioObjectUnknown else {
            NSLog("Resonance CoreAudioTap: AudioHardwareCreateProcessTap failed (%d)", tapStatus)
            return false
        }
        tapID = newTapID

        // Query tap stream format for exact sample rate
        var tapFormat = AudioStreamBasicDescription()
        var fmtSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        var fmtAddr = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyFormat,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        if AudioObjectGetPropertyData(tapID, &fmtAddr, 0, nil, &fmtSize, &tapFormat) == noErr, tapFormat.mSampleRate > 8000 {
            sampleRate = tapFormat.mSampleRate
        } else {
            sampleRate = 48000.0
        }

        // Build private tap-only Aggregate Device (tapAutoStart = false so IOProc never stalls across track switches!)
        let tapEntry: [String: Any] = [
            kAudioSubTapUIDKey: tapDesc.uuid.uuidString,
            kAudioSubTapDriftCompensationKey: true
        ]
        var aggDesc: [String: Any] = [
            kAudioAggregateDeviceNameKey: "ResonanceAudioTap",
            kAudioAggregateDeviceUIDKey: "local.resonance.tap.\(UUID().uuidString)",
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: false,
            kAudioAggregateDeviceTapListKey: [tapEntry]
        ]

        var newAggID: AudioObjectID = kAudioObjectUnknown
        var aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &newAggID)
        if aggStatus != noErr || newAggID == kAudioObjectUnknown {
            // Fallback: bind to default output device clock if tap-only aggregate isn't accepted
            if let outUID = defaultOutputDeviceUID() {
                aggDesc[kAudioAggregateDeviceMainSubDeviceKey] = outUID
                aggDesc[kAudioAggregateDeviceClockDeviceKey] = outUID
                aggDesc[kAudioAggregateDeviceSubDeviceListKey] = [[kAudioSubDeviceUIDKey: outUID]]
                aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &newAggID)
            }
        }
        guard aggStatus == noErr, newAggID != kAudioObjectUnknown else {
            NSLog("Resonance CoreAudioTap: AudioHardwareCreateAggregateDevice failed (%d)", aggStatus)
            return false
        }
        aggregateID = newAggID

        // Register real-time IOProc block
        var procID: AudioDeviceIOProcID?
        let ioStatus = AudioDeviceCreateIOProcIDWithBlock(&procID, aggregateID, nil) { [weak self] _, inInputData, _, _, _ in
            guard let self = self else { return }
            let bufList = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inInputData))
            guard !bufList.isEmpty else { return }

            // Use the last buffer containing float audio (tap stream is always last if subdevice exists, or index 0 for tap-only)
            let targetBuf = bufList[bufList.count - 1]
            guard let rawPtr = targetBuf.mData, targetBuf.mDataByteSize >= 4 else { return }
            let channels = max(1, Int(targetBuf.mNumberChannels))
            let totalFloats = Int(targetBuf.mDataByteSize) / MemoryLayout<Float>.size
            let frameCount = totalFloats / channels
            guard frameCount > 0 else { return }

            let floats = rawPtr.assumingMemoryBound(to: Float.self)
            os_unfair_lock_lock(&self.ringLock)
            let mask = self.ringSize - 1
            var wp = self.ringWritePos
            if channels == 1 {
                for i in 0..<frameCount {
                    self.ringBuffer[wp] = floats[i]
                    wp = (wp + 1) & mask
                }
            } else {
                let invCh = 1.0 / Float(channels)
                for i in 0..<frameCount {
                    var sum: Float = 0
                    let base = i * channels
                    for c in 0..<channels {
                        sum += floats[base + c]
                    }
                    self.ringBuffer[wp] = sum * invCh
                    wp = (wp + 1) & mask
                }
            }
            self.ringWritePos = wp
            self.lastIODataTime = CFAbsoluteTimeGetCurrent()
            os_unfair_lock_unlock(&self.ringLock)
        }

        guard ioStatus == noErr, let validProcID = procID else {
            NSLog("Resonance CoreAudioTap: AudioDeviceCreateIOProcIDWithBlock failed (%d)", ioStatus)
            return false
        }
        ioProcID = validProcID

        let startStatus = AudioDeviceStart(aggregateID, validProcID)
        guard startStatus == noErr else {
            NSLog("Resonance CoreAudioTap: AudioDeviceStart failed (%d)", startStatus)
            return false
        }
        return true
    }

    private func teardownTapAndAggregate() {
        if aggregateID != kAudioObjectUnknown {
            if let procID = ioProcID {
                AudioDeviceStop(aggregateID, procID)
                AudioDeviceDestroyIOProcID(aggregateID, procID)
                ioProcID = nil
            }
            AudioHardwareDestroyAggregateDevice(aggregateID)
            aggregateID = kAudioObjectUnknown
        }
        if tapID != kAudioObjectUnknown {
            if #available(macOS 14.2, *) {
                AudioHardwareDestroyProcessTap(tapID)
            }
            tapID = kAudioObjectUnknown
        }
    }

    private func defaultOutputDeviceUID() -> String? {
        var devID: AudioDeviceID = kAudioObjectUnknown
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &devID) == noErr,
              devID != kAudioObjectUnknown else { return nil }

        var uidRef: Unmanaged<CFString>?
        var uidSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        var uidAddr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceUID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        guard AudioObjectGetPropertyData(devID, &uidAddr, 0, nil, &uidSize, &uidRef) == noErr,
              let uid = uidRef?.takeRetainedValue() as String? else { return nil }
        return uid
    }

    private func installOutputDeviceListener() {
        removeOutputDeviceListener()
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let block: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            guard let self = self, self.running else { return }
            self.outputRestart?.cancel()
            let restart = DispatchWorkItem { [weak self] in
                guard let self = self, self.running else { return }
                self.outputRestart = nil
                _ = self.restart()
            }
            self.outputRestart = restart
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35, execute: restart)
        }
        deviceListenerBlock = block
        AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, DispatchQueue.main, block)
    }

    private func removeOutputDeviceListener() {
        guard let block = deviceListenerBlock else { return }
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, DispatchQueue.main, block)
        deviceListenerBlock = nil
    }

    private func startDSPTimer() {
        stopDSPTimer()
        let t = DispatchSource.makeTimerSource(queue: dspQueue)
        // Tight 60 fps (~16ms) dispatch for crisp beat-locked response
        t.schedule(deadline: .now() + 0.016, repeating: .milliseconds(16), leeway: .milliseconds(2))
        t.setEventHandler { [weak self] in
            self?.processDSPFrame()
        }
        timer = t
        t.resume()
    }

    private func stopDSPTimer() {
        guard let timer = timer else { return }
        timer.cancel()
        self.timer = nil
        if DispatchQueue.getSpecific(key: dspQueueKey) == nil { dspQueue.sync {} }
    }

    private func processDSPFrame() {
        guard let setup = fftSetup else { return }

        // Copy latest 1024 PCM samples from ring buffer (zero out if IOProc hasn't delivered fresh audio recently)
        let nowCheck = CFAbsoluteTimeGetCurrent()
        os_unfair_lock_lock(&ringLock)
        let freshAudio = (nowCheck - lastIODataTime) < 0.14
        if freshAudio {
            let mask = ringSize - 1
            let startPos = (ringWritePos - windowSize + ringSize) & mask
            for i in 0..<windowSize {
                analysisBuf[i] = ringBuffer[(startPos + i) & mask]
            }
        } else {
            for i in 0..<windowSize {
                analysisBuf[i] = 0
            }
        }
        os_unfair_lock_unlock(&ringLock)

        for i in 0..<windowSize {
            let sample = analysisBuf[i]
            analysisBuf[i] = sample.isFinite ? max(-1, min(1, sample)) : 0
        }

        // Compute RMS & peak
        var rmsVal: Float = 0
        vDSP_rmsqv(analysisBuf, 1, &rmsVal, vDSP_Length(windowSize))

        var maxAbs: Float = 0
        vDSP_maxmgv(analysisBuf, 1, &maxAbs, vDSP_Length(windowSize))

        if maxAbs > 0.00008 {
            hasReceivedNonZero = true
            silentTicks = 0
            setStatus("active")
        } else {
            silentTicks += 1
            if !hasReceivedNonZero, let started = startedAt, Date().timeIntervalSince(started) > 2.2 {
                setStatus("silent")
            }
        }

        // Slow musical AGC (~2.5s decay, gentle rise) so kick transients ALWAYS stand out cleanly above average loudness
        if rmsVal > 0.002 {
            if rmsVal > slowAGC {
                slowAGC = slowAGC * 0.90 + rmsVal * 0.10
            } else {
                slowAGC = slowAGC * 0.996 + rmsVal * 0.004
            }
            slowAGC = max(0.045, min(0.65, slowAGC))
        } else {
            slowAGC = max(0.08, slowAGC * 0.995)
        }

        // Downsample 128 real time-domain PCM samples (-100..100) for continuous silk oscilloscope
        var wave128 = [Int](repeating: 0, count: 128)
        let waveStep = windowSize / 128
        let waveScale = max(0.07, slowAGC * 1.6)
        for i in 0..<128 {
            let s = analysisBuf[i * waveStep] / waveScale
            let clamped = max(-1.0, min(1.0, s))
            wave128[i] = Int(clamped * 100.0)
        }

        // Apply Hann window to latest 1024 samples and zero-pad into 2048-point FFT (23.4Hz crisp bass resolution, 10.6ms latency!)
        vDSP_vmul(analysisBuf, 1, hannWindow, 1, &paddedBuf, 1, vDSP_Length(windowSize))
        for i in windowSize..<fftSize {
            paddedBuf[i] = 0
        }

        let halfN = fftSize / 2
        realBuf.withUnsafeMutableBufferPointer { rPtr in
            imagBuf.withUnsafeMutableBufferPointer { iPtr in
                var split = DSPSplitComplex(realp: rPtr.baseAddress!, imagp: iPtr.baseAddress!)
                paddedBuf.withUnsafeBytes { rawBytes in
                    let complexPtr = rawBytes.bindMemory(to: DSPComplex.self)
                    vDSP_ctoz(complexPtr.baseAddress!, 2, &split, 1, vDSP_Length(halfN))
                }
                vDSP_fft_zrip(setup, &split, 1, log2n, FFTDirection(FFT_FORWARD))
                vDSP_zvabs(&split, 1, &magnitudes, 1, vDSP_Length(halfN))
            }
        }

        // Normalize FFT magnitudes
        var scale = Float(1.0 / Float(windowSize))
        vDSP_vsmul(magnitudes, 1, &scale, &magnitudes, 1, vDSP_Length(halfN))

        // Helper: linearly interpolated magnitude at exact frequency (Hz) so bass bins NEVER repeat flatly
        let binHz = Float(sampleRate) / Float(fftSize)
        func magAtFreq(_ hz: Float) -> Float {
            let fBin = hz / binHz
            let i0 = max(1, min(halfN - 2, Int(floorf(fBin))))
            let frac = max(0.0, min(1.0, fBin - Float(i0)))
            return magnitudes[i0] * (1.0 - frac) + magnitudes[i0 + 1] * frac
        }

        // 1. Dedicated Kick Drum (36..115 Hz) & Snare (165..420 Hz) rhythmic swell — balanced sweet-spot sensitivity!
        let refLevel = max(0.018, slowAGC * 0.58)
        let kickLo = max(1, Int(floorf(36.0 / binHz)))
        let kickHi = min(halfN - 1, max(kickLo + 1, Int(ceilf(115.0 / binHz))))
        var kickEnergy: Float = 0
        var kickFlux: Float = 0
        for k in kickLo...kickHi {
            let m = magnitudes[k]
            kickEnergy += m
            let d = m - prevSpectrum[k]
            if d > 0 { kickFlux += d }
        }
        kickEnergy /= Float(kickHi - kickLo + 1)
        let kickNorm = kickEnergy / refLevel
        let kickFluxNorm = kickFlux / (refLevel * 1.8)

        let snareLo = max(kickHi + 1, Int(floorf(165.0 / binHz)))
        let snareHi = min(halfN - 1, Int(ceilf(440.0 / binHz)))
        var snareFlux: Float = 0
        for k in snareLo...snareHi {
            let d = magnitudes[k] - prevSpectrum[k]
            if d > 0 { snareFlux += d }
        }
        let snareFluxNorm = (snareFlux / Float(max(1, snareHi - snareLo + 1))) / (refLevel * 0.78)

        for k in 0..<halfN {
            prevSpectrum[k] = magnitudes[k]
        }

        kickFloor = kickFloor * 0.93 + kickNorm * 0.07
        snareFloor = snareFloor * 0.91 + snareFluxNorm * 0.09

        let kickPunch = max(0.0, (kickNorm - kickFloor * 0.64) * 1.05) + kickFluxNorm * 0.56
        let snarePunch = max(0.0, (snareFluxNorm - snareFloor * 0.86) * 0.52)
        let rawBeat = rmsVal > 0.0022 ? tanhf(max(0.0, max(kickPunch, snarePunch * 0.72)) * 1.05) : 0.0

        // Responsive on-beat rise (58%) + silky fluid release (85%)
        if rawBeat > beatEnv {
            beatEnv = beatEnv * 0.42 + rawBeat * 0.58
        } else {
            beatEnv *= 0.85
            if beatEnv < 0.006 { beatEnv = 0 }
        }

        // 2. Map 32 smooth logarithmic bands (38 Hz .. 13.5 kHz) — expressive sweet spot
        let minFreq: Float = 38.0
        let maxFreq: Float = min(13500.0, Float(sampleRate) * 0.44)
        let bandRatio = powf(maxFreq / minFreq, 1.0 / 32.0)

        var bandsOut = [Int](repeating: 0, count: 32)
        var bassSum: Float = 0
        var midSum: Float = 0
        var highSum: Float = 0

        for b in 0..<32 {
            let fLo = minFreq * powf(bandRatio, Float(b))
            let fHi = fLo * bandRatio
            let fMid = sqrtf(fLo * fHi)

            let iLo = max(1, min(halfN - 1, Int(floorf(fLo / binHz))))
            let iHi = max(iLo, min(halfN - 1, Int(ceilf(fHi / binHz))))

            var val: Float
            if iHi - iLo <= 1 {
                val = magAtFreq(fMid)
            } else {
                var peak: Float = 0
                var avg: Float = 0
                for k in iLo...iHi {
                    let m = magnitudes[k]
                    if m > peak { peak = m }
                    avg += m
                }
                avg /= Float(iHi - iLo + 1)
                val = peak * 0.52 + avg * 0.48
            }

            let tilt = 1.0 + Float(b) * 0.068
            let linear = (val * tilt) / max(0.018, refLevel * 1.24)
            let shaped = tanhf(powf(max(0.0, linear), 1.18) * 1.12)

            // Lively smooth rise (48%) & silky liquid fall (82%)
            let prev = smoothedBands[b]
            let next = shaped > prev ? (prev * 0.52 + shaped * 0.48) : (prev * 0.82 + shaped * 0.18)
            smoothedBands[b] = next
            bandsOut[b] = Int(next * 100.0)

            if b < 8 { bassSum += next }
            else if b < 20 { midSum += next }
            else { highSum += next }
        }

        let rawBass = bassSum / 8.0
        let rawMid = midSum / 12.0
        let rawHigh = highSum / 12.0
        let rawRMS = tanhf(rmsVal / max(0.05, slowAGC * 1.32))

        bassEnv = bassEnv * 0.72 + rawBass * 0.28
        midEnv = midEnv * 0.75 + rawMid * 0.25
        highEnv = highEnv * 0.74 + rawHigh * 0.26
        rmsEnv = rmsEnv * 0.78 + rawRMS * 0.22

        let live = freshAudio && maxAbs > 0.00008
        onFrame?(bandsOut, wave128, Double(bassEnv), Double(midEnv), Double(highEnv), Double(rmsEnv), Double(beatEnv), live, freshAudio)
    }
}

// MARK: - Real Track Waveform Loader (SoundCloud JSON + Local AVAssetReader + Cache)

final class WaveformLoader {
    private let waveformsDir: URL
    private let queue = DispatchQueue(label: "local.resonance.waveform", qos: .utility)

    init(waveformsDir: URL) {
        self.waveformsDir = waveformsDir
        try? FileManager.default.createDirectory(at: waveformsDir, withIntermediateDirectories: true)
    }

    private func cacheFile(for key: String) -> URL {
        let digest = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return waveformsDir.appendingPathComponent("\(String(digest.prefix(24))).json")
    }

    func loadCached(key: String) -> [Double]? {
        let file = cacheFile(for: key)
        guard let data = try? Data(contentsOf: file),
              let arr = try? JSONDecoder().decode([Double].self, from: data),
              arr.count >= 32 else { return nil }
        return arr
    }

    func saveCached(key: String, peaks: [Double]) {
        guard peaks.count >= 32 else { return }
        let file = cacheFile(for: key)
        queue.async {
            if let data = try? JSONEncoder().encode(peaks) {
                try? data.write(to: file, options: .atomic)
            }
        }
    }

    func localCacheKey(trackKey: String, fileURL: URL?) -> String? {
        guard let file = fileURL?.resolvingSymlinksInPath(),
              let props = try? file.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey]),
              let size = props.fileSize, let updated = props.contentModificationDate else { return nil }
        return "\(trackKey)|\(size)|\(updated.timeIntervalSinceReferenceDate)"
    }

    func loadWaveform(
        key: String,
        source: String,
        trackUrl: String?,
        waveformUrl: String?,
        localFileURL: URL?,
        barCount: Int = 112,
        completion: @escaping ([Double]?, String) -> Void
    ) {
        let cacheKey = source == "local" ? localCacheKey(trackKey: key, fileURL: localFileURL) : key
        // 1. Check on-disk cache first
        if let cacheKey = cacheKey, let cached = loadCached(key: cacheKey) {
            let kind = (source == "sc" || source == "local") ? "real" : "recorded"
            DispatchQueue.main.async { completion(cached, kind) }
            return
        }

        // 2. SoundCloud: fetch real waveform JSON from wave.sndcdn.com (auto-resolving from track page if needed)
        if source == "sc" {
            let fetchWaveJSON: (String) -> Void = { [weak self] wfStr in
                guard let self = self, let url = URL(string: wfStr), url.scheme == "https" else {
                    DispatchQueue.main.async { completion(nil, "none") }
                    return
                }
                URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
                    guard let self = self,
                          let data = data,
                          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          let rawSamples = obj["samples"] as? [NSNumber],
                          !rawSamples.isEmpty else {
                        DispatchQueue.main.async { completion(nil, "none") }
                        return
                    }
                    let height = (obj["height"] as? NSNumber)?.doubleValue ?? 140.0
                    let peaks = self.resample(samples: rawSamples.map { $0.doubleValue / max(1.0, height) }, to: barCount)
                    if let cacheKey = cacheKey { self.saveCached(key: cacheKey, peaks: peaks) }
                    DispatchQueue.main.async { completion(peaks, "real") }
                }.resume()
            }

            if let wf = waveformUrl, !wf.isEmpty {
                fetchWaveJSON(wf)
                return
            }
            if let pageStr = trackUrl, let pageURL = URL(string: pageStr), pageURL.host == "soundcloud.com" {
                var req = URLRequest(url: pageURL)
                req.setValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", forHTTPHeaderField: "User-Agent")
                URLSession.shared.dataTask(with: req) { data, _, _ in
                    guard let data = data, let html = String(data: data, encoding: .utf8),
                          let range = html.range(of: #"https://wave\.sndcdn\.com/[A-Za-z0-9_\-]+\.json"#, options: .regularExpression) else {
                        DispatchQueue.main.async { completion(nil, "none") }
                        return
                    }
                    fetchWaveJSON(String(html[range]))
                }.resume()
                return
            }
            DispatchQueue.main.async { completion(nil, "none") }
            return
        }

        // 3. Local file: decode real PCM RMS envelope via AVAssetReader
        if source == "local", let fileURL = localFileURL {
            queue.async { [weak self] in
                guard let self = self else { return }
                if let peaks = self.extractLocalPeaks(fileURL: fileURL, barCount: barCount) {
                    if let cacheKey = cacheKey { self.saveCached(key: cacheKey, peaks: peaks) }
                    DispatchQueue.main.async { completion(peaks, "real") }
                } else {
                    DispatchQueue.main.async { completion(nil, "none") }
                }
            }
            return
        }

        DispatchQueue.main.async { completion(nil, "none") }
    }

    private func resample(samples: [Double], to count: Int) -> [Double] {
        guard !samples.isEmpty, count > 0 else { return [] }
        var out = [Double](repeating: 0.1, count: count)
        let bucket = Double(samples.count) / Double(count)
        var maxVal = 0.001
        for i in 0..<count {
            let s = Int(floor(Double(i) * bucket))
            let e = max(s + 1, min(samples.count, Int(ceil(Double(i + 1) * bucket))))
            var sumSq = 0.0
            var peak = 0.0
            for j in s..<e {
                let v = max(0.0, samples[j])
                sumSq += v * v
                if v > peak { peak = v }
            }
            let rms = sqrt(sumSq / Double(e - s))
            let v = rms * 0.65 + peak * 0.35
            out[i] = v
            if v > maxVal { maxVal = v }
        }
        return out.map { v in
            let n = pow(min(1.0, max(0.0, v / maxVal)), 0.85)
            return ((max(0.07, n)) * 1000.0).rounded() / 1000.0
        }
    }

    private func filePeaks(_ file: AVAudioFile, barCount: Int) -> [Double]? {
        let length = file.length
        let channels = Int(file.processingFormat.channelCount)
        guard length > 0, channels > 0,
              let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 8192),
              let samples = buffer.floatChannelData else { return nil }

        var energy = [Double](repeating: 0, count: barCount)
        var counts = [Int](repeating: 0, count: barCount)
        var offset: Int64 = 0
        do {
            while offset < length {
                try file.read(into: buffer, frameCount: AVAudioFrameCount(min(8192, length - offset)))
                let count = Int(buffer.frameLength)
                guard count > 0 else { return nil }
                for i in 0..<count {
                    let bin = min(barCount - 1, Int(Double(offset + Int64(i)) / Double(length) * Double(barCount)))
                    for ch in 0..<channels {
                        let value = Double(samples[ch][i])
                        if value.isFinite { energy[bin] += value * value }
                    }
                    counts[bin] += channels
                }
                offset += Int64(count)
            }
        } catch { return nil }
        let rms = zip(energy, counts).map { sqrt($0.0 / Double(max(1, $0.1))) }
        return resample(samples: rms, to: barCount)
    }

    private func extractLocalPeaks(fileURL: URL, barCount: Int) -> [Double]? {
        if let file = try? AVAudioFile(forReading: fileURL, commonFormat: .pcmFormatFloat32, interleaved: false),
           let peaks = filePeaks(file, barCount: barCount) {
            return peaks
        }
        let asset = AVURLAsset(url: fileURL)
        guard let track = asset.tracks(withMediaType: .audio).first,
              let reader = try? AVAssetReader(asset: asset) else { return nil }

        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
            AVNumberOfChannelsKey: 1,
            AVSampleRateKey: 11025
        ]
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { return nil }
        reader.add(output)
        guard reader.startReading() else { return nil }

        let durationSec = CMTimeGetSeconds(asset.duration)
        guard durationSec.isFinite, durationSec > 0, durationSec < Double(Int.max) / 11025 else { return nil }
        let estTotalSamples = Int(durationSec * 11025.0)
        let strideStep = max(1, estTotalSamples / (barCount * 32))
        var envelope: [Double] = []
        envelope.reserveCapacity(barCount * 34)

        var accumSq: Double = 0
        var accumCnt = 0

        while reader.status == .reading, let sbuf = output.copyNextSampleBuffer() {
            if let block = CMSampleBufferGetDataBuffer(sbuf) {
                var len = 0
                var ptr: UnsafeMutablePointer<Int8>?
                if CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &len, dataPointerOut: &ptr) == kCMBlockBufferNoErr,
                   let base = ptr {
                    let count = len / MemoryLayout<Float>.size
                    let floats = UnsafeRawPointer(base).assumingMemoryBound(to: Float.self)
                    for i in 0..<count {
                        let f = Double(floats[i])
                        accumSq += f * f
                        accumCnt += 1
                        if accumCnt >= strideStep {
                            envelope.append(sqrt(accumSq / Double(accumCnt)))
                            accumSq = 0
                            accumCnt = 0
                        }
                    }
                }
            }
        }
        if accumCnt > 0 {
            envelope.append(sqrt(accumSq / Double(accumCnt)))
        }
        guard reader.status == .completed, !envelope.isEmpty else { return nil }
        return resample(samples: envelope, to: barCount)
    }
}

// MARK: - Album Artwork Dominant Palette Extractor (CORS-free, native Swift)

final class PaletteExtractor {
    private var cache: [String: [String: Any]] = [:]
    private let lock = NSLock()

    func extract(urlString: String, completion: @escaping ([String: Any]?) -> Void) {
        guard !urlString.isEmpty, let url = URL(string: urlString),
              url.scheme == "https" || (url.scheme == "http" && url.host == "127.0.0.1") else {
            DispatchQueue.main.async { completion(nil) }
            return
        }
        lock.lock()
        if let hit = cache[urlString] {
            lock.unlock()
            DispatchQueue.main.async { completion(hit) }
            return
        }
        lock.unlock()

        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let self = self,
                  let data = data,
                  let img = NSImage(data: data),
                  let palette = self.computePalette(image: img) else {
                DispatchQueue.main.async { completion(nil) }
                return
            }
            self.lock.lock()
            if self.cache.count > 120 { self.cache.removeAll() }
            self.cache[urlString] = palette
            self.lock.unlock()
            DispatchQueue.main.async { completion(palette) }
        }.resume()
    }

    private func computePalette(image: NSImage) -> [String: Any]? {
        var rect = CGRect(x: 0, y: 0, width: 24, height: 24)
        guard let cgImg = image.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { return nil }
        let w = 24, h = 24
        var pixels = [UInt8](repeating: 0, count: w * h * 4)
        guard let ctx = CGContext(
            data: &pixels,
            width: w,
            height: h,
            bitsPerComponent: 8,
            bytesPerRow: w * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }
        ctx.interpolationQuality = .low
        ctx.draw(cgImg, in: CGRect(x: 0, y: 0, width: w, height: h))

        // Bucket pixels into 12 hue slices weighted by saturation & pleasant luminance
        struct Bucket { var r: Double = 0; var g: Double = 0; var b: Double = 0; var w: Double = 0 }
        var buckets = [Bucket](repeating: Bucket(), count: 12)
        var fallbackR = 0.0, fallbackG = 0.0, fallbackB = 0.0, fallbackW = 0.0

        for i in stride(from: 0, to: pixels.count, by: 4) {
            let a = Double(pixels[i + 3]) / 255.0
            if a < 0.4 { continue }
            let invA = a < 0.99 ? (1.0 / a) : 1.0
            let r = min(1.0, (Double(pixels[i]) / 255.0) * invA)
            let g = min(1.0, (Double(pixels[i + 1]) / 255.0) * invA)
            let b = min(1.0, (Double(pixels[i + 2]) / 255.0) * invA)

            let mx = max(r, max(g, b))
            let mn = min(r, min(g, b))
            let d = mx - mn
            let l = (mx + mn) * 0.5
            let s = d == 0 ? 0 : d / (1.0 - abs(2.0 * l - 1.0))

            if l > 0.10 && l < 0.88 {
                let fw = 0.3 + s
                fallbackR += r * fw; fallbackG += g * fw; fallbackB += b * fw; fallbackW += fw
            }

            if s < 0.16 || l < 0.12 || l > 0.86 { continue }
            var hue = 0.0
            if d > 0 {
                if mx == r { hue = ((g - b) / d).truncatingRemainder(dividingBy: 6.0) }
                else if mx == g { hue = (b - r) / d + 2.0 }
                else { hue = (r - g) / d + 4.0 }
                hue /= 6.0
                if hue < 0 { hue += 1.0 }
            }
            let idx = min(11, Int(hue * 12.0))
            let weight = pow(s, 1.4) * (1.0 - abs(l - 0.52) * 1.2)
            if weight > 0 {
                buckets[idx].r += r * weight
                buckets[idx].g += g * weight
                buckets[idx].b += b * weight
                buckets[idx].w += weight
            }
        }

        let ranked = buckets.enumerated().filter { $0.element.w > 0.2 }.sorted { $0.element.w > $1.element.w }

        func normalizeTone(_ r: Double, _ g: Double, _ b: Double, minL: Double, maxL: Double, satBoost: Double) -> (Int, Int, Int) {
            let color = NSColor(calibratedRed: r, green: g, blue: b, alpha: 1.0)
            var hh: CGFloat = 0, ss: CGFloat = 0, bb: CGFloat = 0, aa: CGFloat = 0
            color.getHue(&hh, saturation: &ss, brightness: &bb, alpha: &aa)
            let newS = min(0.92, max(0.32, Double(ss) * satBoost))
            let newB = min(maxL, max(minL, Double(bb)))
            let out = NSColor(calibratedHue: hh, saturation: CGFloat(newS), brightness: CGFloat(newB), alpha: 1.0)
            let rgb = out.usingColorSpace(.sRGB) ?? out
            return (Int(round(rgb.redComponent * 255)), Int(round(rgb.greenComponent * 255)), Int(round(rgb.blueComponent * 255)))
        }

        let primaryRGB: (Int, Int, Int)
        let secondaryRGB: (Int, Int, Int)
        let deepRGB: (Int, Int, Int)

        if let best = ranked.first {
            let r1 = best.element.r / best.element.w
            let g1 = best.element.g / best.element.w
            let b1 = best.element.b / best.element.w
            primaryRGB = normalizeTone(r1, g1, b1, minL: 0.68, maxL: 0.96, satBoost: 1.15)
            deepRGB = normalizeTone(r1, g1, b1, minL: 0.24, maxL: 0.42, satBoost: 0.95)

            if let second = ranked.first(where: { abs($0.offset - best.offset) >= 2 && abs($0.offset - best.offset) <= 10 }) {
                let r2 = second.element.r / second.element.w
                let g2 = second.element.g / second.element.w
                let b2 = second.element.b / second.element.w
                secondaryRGB = normalizeTone(r2, g2, b2, minL: 0.64, maxL: 0.94, satBoost: 1.1)
            } else {
                // Shift hue slightly for harmonious gradient
                let shifted = NSColor(calibratedRed: r1, green: g1, blue: b1, alpha: 1.0)
                var hh: CGFloat = 0, ss: CGFloat = 0, bb: CGFloat = 0, aa: CGFloat = 0
                shifted.getHue(&hh, saturation: &ss, brightness: &bb, alpha: &aa)
                let h2 = (hh + 0.11).truncatingRemainder(dividingBy: 1.0)
                let c2Raw = NSColor(calibratedHue: h2, saturation: min(0.85, max(0.4, ss)), brightness: 0.86, alpha: 1.0)
                let c2 = c2Raw.usingColorSpace(.sRGB) ?? c2Raw
                secondaryRGB = (Int(round(c2.redComponent * 255)), Int(round(c2.greenComponent * 255)), Int(round(c2.blueComponent * 255)))
            }
        } else if fallbackW > 0 {
            let r1 = fallbackR / fallbackW, g1 = fallbackG / fallbackW, b1 = fallbackB / fallbackW
            primaryRGB = normalizeTone(r1, g1, b1, minL: 0.66, maxL: 0.92, satBoost: 1.0)
            secondaryRGB = (212, 252, 155)
            deepRGB = normalizeTone(r1, g1, b1, minL: 0.22, maxL: 0.36, satBoost: 0.85)
        } else {
            return nil
        }

        func hex(_ t: (Int, Int, Int)) -> String { String(format: "#%02x%02x%02x", t.0, t.1, t.2) }
        return [
            "primary": hex(primaryRGB),
            "secondary": hex(secondaryRGB),
            "deep": hex(deepRGB),
            "primaryRgb": "\(primaryRGB.0), \(primaryRGB.1), \(primaryRGB.2)",
            "secondaryRgb": "\(secondaryRGB.0), \(secondaryRGB.1), \(secondaryRGB.2)",
            "deepRgb": "\(deepRGB.0), \(deepRGB.1), \(deepRGB.2)"
        ]
    }
}
