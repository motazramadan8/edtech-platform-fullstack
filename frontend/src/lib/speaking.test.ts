import { describe, expect, it } from 'vitest'
import { WAV_RATE, capSeconds, clock, encodeWav, resample, toMono, markTranscript, minutesText, pointsPct, pointsText, trimRange, usedUpFrom } from './speaking'

describe('speaking helpers', () => {
  it('shows points with at most one decimal and no trailing zero', () => {
    expect([3.68, 9.23, 4, 2.55, 0].map(pointsText)).toEqual(['3.7', '9.2', '4', '2.6', '0'])
  })
  it('caps a recording to 5..30 seconds', () => {
    expect(capSeconds(30)).toBe(30)
    expect(capSeconds(12)).toBe(12)
    expect(capSeconds(2)).toBe(5)
    expect(capSeconds(90)).toBe(30)
    expect(capSeconds(undefined)).toBe(30)
  })
  it('formats the clock and minutes', () => {
    expect(clock(14)).toBe('0:14')
    expect(clock(75.9)).toBe('1:15')
    expect(minutesText(12)).toBe('12')
    expect(minutesText(8.46)).toBe('8.5')
  })
  const marked = (...args: Parameters<typeof markTranscript>) =>
    markTranscript(...args).map((w) => (w.missing ? `-${w.word}` : w.error ? `*${w.word}` : w.word)).join(' ')
  it('marks the wrong words in what was heard, ignoring case and punctuation', () => {
    expect(marked('I would like a table, please.', 'i would like a table please', [{ word: 'Table' }, { word: 'please' }])).toBe('i would like a *table *please')
  })
  it('marks only the listed position when the error carries an index', () => {
    expect(marked('the table and the table', 'the table and the table', [{ word: 'table', index: 4 }])).toBe('the table and the *table')
  })
  it('shows what was said in place of a wrong word, and a word left out where it belongs', () => {
    expect(marked('Practising English every day makes you a more confident speaker.', 'Practicing English every day make you more confidence speaker.',
      [{ word: 'makes', index: 4 }, { word: 'a', type: 'omission', index: 6 }, { word: 'confident', index: 8 }]))
      .toBe('Practicing English every day *make you -a more *confidence speaker.')
  })
  it('an extra word is marked by its text; an index that points elsewhere is not trusted', () => {
    expect(marked('I like tea', 'I really like tea', [{ word: 'really', type: 'insertion', index: 1 }])).toBe('I *really like tea')
  })
  it('without a transcript the reference text is shown, without a reference the transcript', () => {
    expect(marked('I like tea', '', [{ word: 'tea', index: 2 }])).toBe('I like *tea')
    expect(marked('', 'I like tea', [{ word: 'tea', index: 2 }])).toBe('I like *tea')
    expect(marked('', '', undefined)).toBe('')
  })
  it('points to a percentage', () => {
    expect(pointsPct(3, 4)).toBe(75)
    expect(pointsPct(1, 0)).toBe(0)
  })
  it('reads the minutes-used-up refusal', () => {
    expect(usedUpFrom({ status: 403, data: { code: 'minutes_used_up', resets_on: '2027-01-14' } })).toEqual({ resets_on: '2027-01-14', out_of_minutes_policy: undefined })
    expect(usedUpFrom({ status: 403, data: { code: 'other' } })).toBeNull()
    expect(usedUpFrom({ status: 500 })).toBeNull()
  })
  it('trims leading and trailing silence but keeps a pad', () => {
    const rate = 1000
    const s = new Float32Array(3000)
    for (let i = 1000; i < 2000; i++) s[i] = 0.5
    const [a, b] = trimRange(s, rate)
    expect(a).toBe(850)
    expect(b).toBe(2150)
    expect(trimRange(new Float32Array(3000), rate)).toEqual([0, 3000])
  })
  it('encodes a WAV with the right size', () => {
    expect(encodeWav(new Float32Array(10), 8000).size).toBe(44 + 20)
  })
  it('the WAV header: RIFF/WAVE, PCM, mono, 16000 Hz, 16 bit, data length', async () => {
    const wav = encodeWav(new Float32Array(16000).fill(0.5), WAV_RATE)
    const buf = await new Promise<ArrayBuffer>((res) => { const r = new FileReader(); r.onload = () => res(r.result as ArrayBuffer); r.readAsArrayBuffer(wav) })
    const v = new DataView(buf)
    const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3))
    expect(wav.type).toBe('audio/wav')
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data'])
    expect(v.getUint32(4, true)).toBe(wav.size - 8)
    expect(v.getUint16(20, true)).toBe(1) // PCM
    expect(v.getUint16(22, true)).toBe(1) // mono
    expect(v.getUint32(24, true)).toBe(16000)
    expect(v.getUint32(28, true)).toBe(32000) // byte rate
    expect(v.getUint16(34, true)).toBe(16)
    expect(v.getUint32(40, true)).toBe(32000)
    expect(wav.size).toBe(44 + 32000) // one second is 32 KB: 30 s is about 1 MB, under 2 MiB
    expect(v.getInt16(44, true)).toBe(Math.trunc(0.5 * 0x7fff))
  })
  it('downmixes to mono and resamples 48 kHz to 16 kHz', () => {
    const l = new Float32Array(48000).fill(1)
    const r = new Float32Array(48000).fill(-1)
    expect(toMono([l, r]).every((x) => x === 0)).toBe(true)
    const out = resample(new Float32Array(48000).fill(0.25), 48000, 16000)
    expect(out.length).toBe(16000)
    expect(out[100]).toBeCloseTo(0.25)
  })
})
