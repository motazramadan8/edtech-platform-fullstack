/** Any recording or audio file the browser can play -> the WAV the server takes (16 kHz, mono, PCM16, up to 2 MiB). The same
 *  code as the student app (frontend/src/lib/speaking.ts), but nothing is trimmed: what the teacher recorded is kept. */
/** 16-bit mono PCM WAV. */
export function encodeWav(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const v = new DataView(buf)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true)
  str(36, 'data'); v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([buf], { type: 'audio/wav' })
}

export const WAV_RATE = 16000
/** The service takes WAV only, 16 kHz mono PCM, at most 2 MiB. */
export const MAX_WAV_BYTES = 2 * 1024 * 1024

/** Average the channels into one. */
export function toMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]
  const out = new Float32Array(channels[0].length)
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length
  return out
}

/** Linear-interpolation resample (with a box average when going down, so high tones do not alias). */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples
  const n = Math.max(1, Math.floor((samples.length * to) / from))
  const out = new Float32Array(n)
  const ratio = from / to
  for (let i = 0; i < n; i++) {
    const start = i * ratio
    const end = Math.min(samples.length, Math.max(start + 1, (i + 1) * ratio))
    let sum = 0
    let count = 0
    for (let j = Math.floor(start); j < Math.ceil(end) && j < samples.length; j++) { sum += samples[j]; count++ }
    out[i] = count ? sum / count : 0
  }
  return out
}

export class EncodeError extends Error {}

export const MAX_SECONDS = 30;

export const WORD_MAX_SECONDS = 5;

export async function toWav(file: Blob, maxSeconds = MAX_SECONDS): Promise<{ blob: Blob; seconds: number }> {
  const Ctx: typeof AudioContext | undefined = window.AudioContext;
  if (!Ctx) throw new EncodeError("no AudioContext");
  const ctx = new Ctx();
  try {
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    // a recorder stops a moment after its limit: a hair over 30 s is cut, a longer file is refused
    if (decoded.duration > maxSeconds + 0.5) throw new EncodeError("too long");
    const mono = toMono(Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i)));
    const pcm = resample(mono, decoded.sampleRate, WAV_RATE).slice(0, maxSeconds * WAV_RATE);
    const blob = encodeWav(pcm, WAV_RATE);
    if (blob.size > MAX_WAV_BYTES) throw new EncodeError("too large");
    return { blob, seconds: pcm.length / WAV_RATE };
  } catch (e) {
    throw e instanceof EncodeError ? e : new EncodeError("not audio");
  } finally {
    void ctx.close();
  }
}
