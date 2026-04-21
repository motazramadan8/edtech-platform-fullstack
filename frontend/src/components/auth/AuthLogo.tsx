import { Link } from 'react-router-dom'

interface AuthLogoProps {
  size?: 'sm' | 'md'
}

export function AuthLogo({ size = 'md' }: AuthLogoProps) {
  return (
    <Link to="/" className="flex flex-col items-center mb-8 group">
      <img
        src="/logos/iconmark.png"
        alt="Captain English"
        className={`${size === 'sm' ? 'h-12 w-12' : 'h-14 w-14'} object-contain mb-3 group-hover:scale-105 transition-transform`}
      />
      <h1 className={`font-display font-bold ${size === 'sm' ? 'text-xl' : 'text-2xl'} text-foreground`}>
        Captain <span className="text-gold">English</span>
      </h1>
    </Link>
  )
}
