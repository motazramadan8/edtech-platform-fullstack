import { Link } from 'react-router-dom'
import { BRAND } from '@client/brand'

interface AuthLogoProps {
  size?: 'sm' | 'md'
}

export function AuthLogo({ size = 'md' }: AuthLogoProps) {
  return (
    <Link to="/" className="flex flex-col items-center mb-8 group">
      <img
        src={BRAND.assets.iconmark}
        alt={`${BRAND.name.primary} ${BRAND.name.accent}`}
        className={`${size === 'sm' ? 'h-12 w-12' : 'h-14 w-14'} object-contain mb-3 group-hover:scale-105 transition-transform`}
      />
      <h1 className={`font-display font-bold ${size === 'sm' ? 'text-xl' : 'text-2xl'} text-foreground`}>
        {BRAND.name.primary} <span className="text-gold">{BRAND.name.accent}</span>
      </h1>
    </Link>
  )
}
