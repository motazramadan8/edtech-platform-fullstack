import { describe, expect, it } from 'vitest'
import { formatClock } from './format'

describe('formatClock', () => {
  it('m:ss under an hour, h:mm:ss from an hour; never negative', () => {
    expect([0, 5, 60, 61, 599, 1919.6, 3600, 3725, -3, Number.NaN].map(formatClock))
      .toEqual(['0:00', '0:05', '1:00', '1:01', '9:59', '32:00', '1:00:00', '1:02:05', '0:00', '0:00'])
  })
})
