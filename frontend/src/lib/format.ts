const API_URL = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return path.startsWith('http') ? path : `${API_URL}${path}`
}

/** Format an EGP price. Backend sends decimals as strings, e.g. "250.00". */
export function formatPrice(price: string | number | null | undefined): string {
  const value = Number(price ?? 0)
  const formatted = new Intl.NumberFormat('ar-EG', {
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value)
  return `${formatted} ج.م`
}

export function isFreePrice(price: string | number | null | undefined): boolean {
  return Number(price ?? 0) <= 0
}
