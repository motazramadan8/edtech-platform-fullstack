import { describe, expect, it } from 'vitest'
import { capSeconds, clock, encodeWav, markWords, minutesText, pointsPct, trimRange, usedUpFrom } from './speaking'

describe('speaking helpers', () => {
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
  it('marks the words to practise, ignoring case and punctuation', () => {
    const w = markWords('I would like a table, please.', ['Table', 'please'])
    expect(w.filter((x) => x.bad).map((x) => x.word)).toEqual(['table,', 'please.'])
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
})
