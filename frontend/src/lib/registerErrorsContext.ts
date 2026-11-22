import { createContext, useContext } from 'react'
import type { FieldErrors, FormKey } from '@/lib/registerValidation'

/** Per-field registration errors, read by FormField / FileField / PasswordField via their `name`. */
export const RegisterErrorsContext = createContext<FieldErrors>({})

export function useFieldError(name?: FormKey): string | undefined {
  const errors = useContext(RegisterErrorsContext)
  return name ? errors[name] : undefined
}
