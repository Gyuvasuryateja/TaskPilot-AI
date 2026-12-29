class TaskPilotCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0]
    if (channel) {
      const samples = channel.slice()
      this.port.postMessage(samples, [samples.buffer])
    }
    return true
  }
}

// Continuous ring-buffer playback processor with jitter cushion and micro-fades
// to prevent chunk-boundary clicks, gaps, and resampling artifacts.
class TaskPilotPlayback extends AudioWorkletProcessor {
  constructor() {
    super()
    this.capacity = Math.max(24000, Math.round(sampleRate * 4))
    this.buffer = new Float32Array(this.capacity)
    this.readPos = 0
    this.writePos = 0
    this.queued = 0
    this.started = false
    this.prebufferFrames = Math.round(sampleRate * 0.12)
    this.fadeFrames = Math.max(32, Math.round(sampleRate * 0.005))
    this.fadeInRemaining = 0
    this.lastSample = 0
    this.clearing = false
    this.clearFadeRemaining = 0

    this.port.onmessage = event => {
      const data = event.data
      if (data && data.type === 'clear') {
        if (this.queued > 0 || this.started) {
          this.clearing = true
          this.clearFadeRemaining = Math.max(32, Math.round(sampleRate * 0.004))
        }
        return
      }
      if (data instanceof Float32Array && data.length > 0) {
        this.push(data)
      }
    }
  }

  push(samples) {
    if (this.clearing) {
      this.readPos = 0
      this.writePos = 0
      this.queued = 0
      this.started = false
      this.clearing = false
      this.clearFadeRemaining = 0
    }
    const len = samples.length
    // If ring buffer overflows, advance readPos to drop oldest samples cleanly.
    if (len >= this.capacity) {
      const offset = len - this.capacity + 1
      this.buffer.set(samples.subarray(offset), 0)
      this.readPos = 0
      this.writePos = this.capacity - 1
      this.queued = this.capacity - 1
      return
    }
    const overflow = this.queued + len - this.capacity
    if (overflow > 0) {
      this.readPos = (this.readPos + overflow) % this.capacity
      this.queued -= overflow
    }
    const firstPart = Math.min(len, this.capacity - this.writePos)
    this.buffer.set(samples.subarray(0, firstPart), this.writePos)
    if (firstPart < len) {
      this.buffer.set(samples.subarray(firstPart), 0)
    }
    this.writePos = (this.writePos + len) % this.capacity
    this.queued += len
  }

  process(_inputs, outputs) {
    const out = outputs[0]?.[0]
    if (!out) return true

    if (this.clearing) {
      const total = Math.max(1, Math.round(sampleRate * 0.004))
      for (let i = 0; i < out.length; i++) {
        if (this.clearFadeRemaining > 0) {
          const gain = this.clearFadeRemaining / total
          out[i] = this.lastSample * gain
          this.clearFadeRemaining--
        } else {
          out[i] = 0
        }
      }
      if (this.clearFadeRemaining <= 0) {
        this.readPos = 0
        this.writePos = 0
        this.queued = 0
        this.started = false
        this.clearing = false
        this.lastSample = 0
      }
      return true
    }

    if (!this.started) {
      if (this.queued >= this.prebufferFrames) {
        this.started = true
        this.fadeInRemaining = this.fadeFrames
      } else {
        out.fill(0)
        return true
      }
    }

    for (let i = 0; i < out.length; i++) {
      if (this.queued > 0) {
        let sample = this.buffer[this.readPos]
        this.readPos = (this.readPos + 1) % this.capacity
        this.queued--
        if (this.fadeInRemaining > 0) {
          const gain = 1 - this.fadeInRemaining / this.fadeFrames
          sample *= gain
          this.fadeInRemaining--
        }
        out[i] = sample
        this.lastSample = sample
      } else {
        // Gentle decay to zero on underrun to avoid audible pops/clicks.
        this.lastSample *= 0.85
        out[i] = Math.abs(this.lastSample) > 1e-4 ? this.lastSample : 0
        if (out[i] === 0) {
          this.started = false
        }
      }
    }
    return true
  }
}

registerProcessor('taskpilot-capture', TaskPilotCapture)
registerProcessor('taskpilot-playback', TaskPilotPlayback)
