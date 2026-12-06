import type { ButtonHTMLAttributes } from 'react'
import { buttonClass, iconButtonClass, type ButtonVariant } from './styles'

export function Button({ variant = 'primary', className, type = 'button', ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return <button type={type} className={buttonClass(variant, className)} {...props} />
}

/** Square 48 px icon button. `aria-label` is required: an icon alone has no accessible name. */
export function IconButton({ className, type = 'button', ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { 'aria-label': string }) {
  return <button type={type} className={iconButtonClass(className)} {...props} />
}
