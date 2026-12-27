import { BrowserAudioInterface } from '@sarvam/voice-agents-sdk/browser'

// Keep capture and playback on the same context, unlocked by the Start tap.
export class MobileVoiceAudio extends BrowserAudioInterface {
  private context?: AudioContext
  private stream?: Promise<MediaStream>
  private microphone?: MediaStream
  private source?: MediaStreamAudioSourceNode
  private capture?: AudioWorkletNode | ScriptProcessorNode
  private silent?: GainNode
  private playing = new Set<AudioBufferSourceNode>()
  private nextTime = 0
  private stopped = false
  private inputQueue = Promise.resolve()
  private sampleWeight = 0
  private sampleSum = 0
  private packet: number[] = []

  constructor() { super(16000) }

  prepare() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access requires HTTPS and a supported browser.')
    }
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) throw new Error('Web Audio is unavailable in this browser.')
    this.context = new AudioCtor()
    // Resume synchronously during the user gesture, before any network request.
    void this.context.resume().catch(() => undefined)
    this.stream = navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false,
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

  override async start(callback: (data: Uint8Array, frames: number) => Promise<void>) {
    if (!this.context || !this.stream) throw new Error('Start voice using the microphone button.')
    const context = this.context
    const stream = await this.stream
    if (this.stopped) throw new Error('Voice session stopped.')
    if (context.state !== 'running') await context.resume()
    if (context.state !== 'running') throw new Error('Audio is blocked. Tap Start voice session again.')
    this.source = context.createMediaStreamSource(stream)
    const consume = (samples: Float32Array) => {
      if (this.stopped) return
      // Integrate input samples into 16 kHz bins, including fractional rates such as 44.1 kHz.
      const weight = 16000 / context.sampleRate
      for (const sample of samples) {
        let remaining = weight
        while (remaining > 0) {
          const portion = Math.min(1 - this.sampleWeight, remaining)
          this.sampleSum += sample * portion
          this.sampleWeight += portion
          remaining -= portion
          if (this.sampleWeight >= 0.999999) {
            this.packet.push(Math.max(-1, Math.min(1, this.sampleSum)))
            this.sampleWeight = 0
            this.sampleSum = 0
          }
        }
      }
      while (this.packet.length >= 320) {
        const values = this.packet.splice(0, 320)
        const bytes = new Uint8Array(values.length * 2)
        const view = new DataView(bytes.buffer)
        values.forEach((value, index) => view.setInt16(index * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true))
        this.inputQueue = this.inputQueue.then(() => this.stopped ? undefined : callback(bytes, values.length)).catch(() => undefined)
      }
    }
    if (context.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await context.audioWorklet.addModule(import.meta.env.BASE_URL + 'capture-worklet.js')
        if (this.stopped) throw new Error('Voice session stopped.')
        const node = new AudioWorkletNode(context, 'taskpilot-capture')
        node.port.onmessage = event => consume(event.data as Float32Array)
        this.capture = node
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
    this.source.connect(this.capture)
    this.capture.connect(this.silent)
    this.silent.connect(context.destination)
  }

  override async output(audio: Uint8Array, sampleRate = 16000) {
    const context = this.context
    if (!context || this.stopped || audio.byteLength < 2) return
    if (context.state === 'suspended') await context.resume()
    if (this.stopped || context.state !== 'running') return
    const count = Math.floor(audio.byteLength / 2)
    const buffer = context.createBuffer(1, count, sampleRate)
    const channel = buffer.getChannelData(0)
    const view = new DataView(audio.buffer, audio.byteOffset, count * 2)
    for (let i = 0; i < count; i++) channel[i] = view.getInt16(i * 2, true) / 32768
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    this.playing.add(source)
    source.onended = () => { this.playing.delete(source); source.disconnect() }
    const now = context.currentTime
    this.nextTime = this.nextTime > now ? this.nextTime : now + 0.08
    source.start(this.nextTime)
    this.nextTime += buffer.duration
  }

  override interrupt() {
    for (const source of this.playing) { try { source.stop() } catch { /* already ended */ } }
    this.playing.clear()
    this.nextTime = 0
  }

  override async stop() {
    this.stopped = true
    this.microphone?.getTracks().forEach(track => track.stop())
    this.source?.disconnect()
    this.capture?.disconnect()
    this.silent?.disconnect()
    this.interrupt()
    const context = this.context
    this.context = undefined
    if (context && context.state !== 'closed') await context.close().catch(() => undefined)
  }
}

