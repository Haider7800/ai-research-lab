export const SPEED_OF_SOUND_M_S = 343
export const FFT_SIZE = 4096
export const HOP_SIZE = 1024
export const DEFAULT_CARRIER_HZ = 18500
export const MIN_CARRIER_HZ = 17000
export const MAX_CARRIER_HZ = 20000
export const SIDEBAND_HZ = 300
export const DEMO_SAMPLE_RATE = 48000

/** Radial velocity from a monostatic CW Doppler shift: v = c · Δf / (2 f0). */
export function dopplerToVelocityCmS(deltaFHz: number, carrierHz: number): number {
  if (carrierHz <= 0) return 0
  const metersPerSecond = (SPEED_OF_SOUND_M_S * deltaFHz) / (2 * carrierHz)
  return metersPerSecond * 100
}

export function velocityToDopplerHz(velocityCmS: number, carrierHz: number): number {
  const metersPerSecond = velocityCmS / 100
  return (2 * metersPerSecond * carrierHz) / SPEED_OF_SOUND_M_S
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function hzToBin(hz: number, sampleRate: number, fftSize: number): number {
  return (hz * fftSize) / sampleRate
}

export function binToHz(bin: number, sampleRate: number, fftSize: number): number {
  return (bin * sampleRate) / fftSize
}
