class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.fftSize = 4096
    this.hop = 1024
    this.mask = this.fftSize - 1
    this.ring = new Float32Array(this.fftSize)
    this.write = 0
    this.seen = 0
    this.sinceHop = 0
    this.frame = new Float32Array(this.fftSize)
  }

  process(inputs) {
    const input = inputs[0] && inputs[0][0]
    if (!input) return true

    for (let i = 0; i < input.length; i++) {
      this.ring[this.write] = input[i]
      this.write = (this.write + 1) & this.mask
      this.seen += 1
      this.sinceHop += 1

      if (this.seen >= this.fftSize && this.sinceHop >= this.hop) {
        this.sinceHop = 0
        let idx = this.write
        for (let k = 0; k < this.fftSize; k++) {
          this.frame[k] = this.ring[idx]
          idx = (idx + 1) & this.mask
        }
        const copy = this.frame.slice()
        this.port.postMessage(copy, [copy.buffer])
      }
    }

    return true
  }
}

registerProcessor('capture-processor', CaptureProcessor)
