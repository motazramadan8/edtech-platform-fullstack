/** Phone, tablet or laptop, for the count of devices: nothing else about the device is kept. An iPad's browser calls itself
 *  a Mac, so the server cannot tell from the browser's name; no Mac has a touch screen. */
export type DeviceClass = 'phone' | 'tablet' | 'laptop'

export function deviceClass(ua: string, touchPoints: number): DeviceClass {
  if (/iPhone|iPod/.test(ua) || (/Android/.test(ua) && /Mobile/.test(ua))) return 'phone'
  if (/iPad|Tablet|Silk/.test(ua) || /Android/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'tablet'
  return /Mobi/.test(ua) ? 'phone' : 'laptop'
}
