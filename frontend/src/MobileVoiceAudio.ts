import { BrowserAudioInterface } from '@sarvam/voice-agents-sdk/browser'

// Keep capture and playback on the same context, unlocked by the Start tap.
export class MobileVoiceAudio extends BrowserAudioInterface {
  private context?: AudioContext
  private stream?: Promise<MediaStream>
  private microphone?: MediaStream
  private source?: MediaStreamAudioSourceNode
  private highpass?: BiquadFilterNode
  private lowpass?: BiquadFilterNode
  private capture?: AudioWorkletNode | ScriptProcessorNode
  private playbackNode?: AudioWorkletNode
  private silent?: GainNode
  private playing = new Set<AudioBufferSourceNode>()
  private nextTime = 0
  private stopped = false
  private inputQueue = Promise.resolve()
  private queuedPackets = 0

  // Capture resampling state (phase-continuous linear interpolation -> 16 kHz)
  private inPhase = 0
  private prevInSample = 0
  private hasPrevIn = false
  private packet: number[] = []

  // Output resampling state (phase-continuous linear interpolation -> context.sampleRate)
  private outPhase = 0
  private prevOutSample = 0
  private lastOutRate = 0
  private hasPrevOut = false

  constructor() { super(16000) }

  prepare() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access requires HTTPS and a supported browser.')
    }
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) throw new Error('Web Audio is unavailable in this browser.')
    this.context = new AudioCtor({ latencyHint: 'interactive' })
    // Resume synchronously during the user gesture, before any network request.
    void this.context.resume().catch(() => undefined)
    this.stream = navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    }).then(stream => {
      if (this.stopped) { stream.getTracks().forEach(track => track.stop()); throw new Error('Voice session stopped.') }
      this.microphone = stream
      return stream
    })
    void this.stream.catch(() => undefined)
  }

  async ready() {
    if (!this.stream || !this.context) throw new Error('Start voice using the microphone button.')
    await this.stream
    if (this.context.state !== 'running') await this.context.resume()
    if (this.context.state !== 'running') throw new Error('Audio is blocked. Tap Start voice session again.')
  }

  private resampleOutput(pcm: Float32Array, srcRate: number, dstRate: number): Float32Array {
    if (!pcm.length) return pcm
    if (srcRate === dstRate) {
      this.prevOutSample = pcm[pcm.length - 1]
      this.hasPrevOut = true
      this.lastOutRate = srcRate
      this.outPhase = 0
      return pcm
    }
    if (this.lastOutRate !== srcRate) {
      this.outPhase = 0
      this.prevOutSample = pcm[0]
      this.hasPrevOut = true
      this.lastOutRate = srcRate
    }
    const step = srcRate / dstRate
    const maxLen = Math.ceil((pcm.length + 1) / step) + 2
    const out = new Float32Array(maxLen)
    let written = 0
    let pos = this.outPhase
    while (pos < pcm.length) {
      const idx = Math.floor(pos)
      const frac = pos - idx
      const s0 = idx < 0 ? (this.hasPrevOut ? this.prevOutSample : pcm[0]) : pcm[idx]
      const s1 = idx + 1 < pcm.length ? pcm[idx + 1] : pcm[pcm.length - 1]
      out[written++] = s0 + (s1 - s0) * frac
      pos += step
    }
    this.outPhase = pos - pcm.length
    this.prevOutSample = pcm[pcm.length - 1]
    this.hasPrevOut = true
    return out.subarray(0, written)
  }

  override async start(callback: (data: Uint8Array, frames: number) => Promise<void>) {
    if (!this.context || !this.stream) throw new Error('Start voice using the microphone button.')
    const context = this.context
    const stream = await this.stream
    if (this.stopped) throw new Error('Voice session stopped.')
    if (context.state !== 'running') await context.resume()
    if (context.state !== 'running') throw new Error('Audio is blocked. Tap Start voice session again.')

    this.source = context.createMediaStreamSource(stream)
    // Remove sub-bass rumble and anti-alias above 7.2 kHz before 16 kHz downsampling.
    this.highpass = context.createBiquadFilter()
    this.highpass.type = 'highpass'
    this.highpass.frequency.value = 80
    this.highpass.Q.value = 0.707

    this.lowpass = context.createBiquadFilter()
    this.lowpass.type = 'lowpass'
    this.lowpass.frequency.value = 7200
    this.lowpass.Q.value = 0.707

    const step = context.sampleRate / 16000
    const consume = (samples: Float32Array) => {
      if (this.stopped || !samples.length) return
      if (step === 1) {
        for (let i = 0; i < samples.length; i++) {
          this.packet.push(Math.max(-1, Math.min(1, samples[i])))
        }
      } else {
        let pos = this.inPhase
        while (pos < samples.length) {
          const idx = Math.floor(pos)
          const frac = pos - idx
          const s0 = idx < 0 ? (this.hasPrevIn ? this.prevInSample : samples[0]) : samples[idx]
          const s1 = idx + 1 < samples.length ? samples[idx + 1] : samples[samples.length - 1]
          const value = s0 + (s1 - s0) * frac
          this.packet.push(Math.max(-1, Math.min(1, value)))
          pos += step
        }
        this.inPhase = pos - samples.length
        this.prevInSample = samples[samples.length - 1]
        this.hasPrevIn = true
      }

      while (this.packet.length >= 320) {
        const values = this.packet.splice(0, 320)
        // Drop stale frames only if uplink stalls behind by >500ms to prevent lag buildup.
        if (this.queuedPackets > 25) continue
        const bytes = new Uint8Array(values.length * 2)
        const view = new DataView(bytes.buffer)
        for (let i = 0; i < values.length; i++) {
          const v = values[i]
          view.setInt16(i * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true)
        }
        this.queuedPackets++
        this.inputQueue = this.inputQueue
          .then(() => (this.stopped ? undefined : callback(bytes, values.length)))
          .catch(() => undefined)
          .finally(() => { this.queuedPackets = Math.max(0, this.queuedPackets - 1) })
      }
    }

    if (context.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await context.audioWorklet.addModule(import.meta.env.BASE_URL + 'capture-worklet.js')
        if (this.stopped) throw new Error('Voice session stopped.')
        const captureNode = new AudioWorkletNode(context, 'taskpilot-capture')
        captureNode.port.onmessage = event => consume(event.data as Float32Array)
        this.capture = captureNode

        const playbackNode = new AudioWorkletNode(context, 'taskpilot-playback', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        })
        playbackNode.connect(context.destination)
        this.playbackNode = playbackNode
      } catch {
        if (this.stopped) throw new Error('Voice session stopped.')
      }
    }
    if (!this.capture) {
      const node = context.createScriptProcessor(1024, 1, 1)
      node.onaudioprocess = event => consume(event.inputBuffer.getChannelData(0))
      this.capture = node
    }
    this.silent = context.createGain()
    this.silent.gain.value = 0
    this.source.connect(this.highpass)
    this.highpass.connect(this.lowpass)
    this.lowpass.connect(this.capture)
    this.capture.connect(this.silent)
    this.silent.connect(context.destination)
  }

  override async output(audio: Uint8Array, sampleRate = 16000) {
    const context = this.context
    if (!context || this.stopped || audio.byteLength < 2) return
    if (context.state === 'suspended') await context.resume()
    if (this.stopped || context.state !== 'running') return

    const count = Math.floor(audio.byteLength / 2)
    const pcm = new Float32Array(count)
    const view = new DataView(audio.buffer, audio.byteOffset, count * 2)
    for (let i = 0; i < count; i++) {
      pcm[i] = Math.max(-1, Math.min(1, view.getInt16(i * 2, true) / 32768))
    }

    // Resample continuously into context.sampleRate so chunk edges stay phase-locked.
    const resampled = this.resampleOutput(pcm, sampleRate, context.sampleRate)
    if (!resampled.length) return

    if (this.playbackNode) {
      const copy = new Float32Array(resampled.length)
      copy.set(resampled)
      this.playbackNode.port.postMessage(copy, [copy.buffer])
      return
    }

    // Fallback path when AudioWorklet is unavailable: schedule already-resampled buffers
    // with a small fade ramp on edges and a 120ms jitter cushion.
    const fade = Math.min(Math.floor(resampled.length / 4), Math.round(context.sampleRate * 0.003))
    for (let i = 0; i < fade; i++) {
      const gain = i / fade
      resampled[i] *= gain
      resampled[resampled.length - 1 - i] *= gain
    }
    const buffer = context.createBuffer(1, resampled.length, context.sampleRate)
    buffer.copyToChannel(resampled as Float32Array<ArrayBuffer>, 0)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    this.playing.add(source)
    source.onended = () => { this.playing.delete(source); source.disconnect() }
    const now = context.currentTime
    if (this.nextTime < now + 0.01) {
      this.nextTime = now + 0.12
    }
    source.start(this.nextTime)
    this.nextTime += buffer.duration
  }

  override interrupt() {
    this.outPhase = 0
    this.prevOutSample = 0
    this.hasPrevOut = false
    if (this.playbackNode) {
      this.playbackNode.port.postMessage({ type: 'clear' })
    }
    for (const source of this.playing) { try { source.stop() } catch { /* already ended */ } }
    this.playing.clear()
    this.nextTime = 0
  }

  override async stop() {
    this.stopped = true
    this.microphone?.getTracks().forEach(track => track.stop())
    this.source?.disconnect()
    this.highpass?.disconnect()
    this.lowpass?.disconnect()
    this.capture?.disconnect()
    this.silent?.disconnect()
    this.interrupt()
    this.playbackNode?.disconnect()
    this.playbackNode = undefined
    const context = this.context
    this.context = undefined
    if (context && context.state !== 'closed') await context.close().catch(() => undefined)
  }
}
