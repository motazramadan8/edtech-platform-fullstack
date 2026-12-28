import { expect, it } from 'vitest'
import { deviceClass } from './deviceClass'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'

it.each([
  ['an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', 5, 'phone'],
  ['an Android phone', 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36', 5, 'phone'],
  ['an Android tablet', 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36', 5, 'tablet'],
  ['an iPad, which says it is a Mac', MAC, 5, 'tablet'],
  ['a Mac', MAC, 0, 'laptop'],
  ['a Windows laptop with a touch screen', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36', 10, 'laptop'],
])('%s', (_name, ua, touch, expected) => {
  expect(deviceClass(ua, touch)).toBe(expected)
})
