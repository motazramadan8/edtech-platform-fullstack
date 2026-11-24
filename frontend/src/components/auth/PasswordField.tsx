import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormField } from '@/components/auth/FormField'
import type { FormKey } from '@/lib/registerValidation'
import { useTranslation } from 'react-i18next'

interface PasswordFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  name?: FormKey
}

export function PasswordField({ label, value, onChange, placeholder = '••••••••', disabled, name }: PasswordFieldProps) {
  const [show, setShow] = useState(false)
  const { t } = useTranslation()

  return (
    <FormField label={label} required name={name}>
      <div className="relative">
        <Input
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          className="pe-20"
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setShow((v) => !v)}
          className="absolute end-2 top-1/2 -translate-y-1/2 h-7 text-xs text-maya/45 hover:text-maya px-2"
        >
          {show ? t('common.hide') : t('common.show')}
        </Button>
      </div>
    </FormField>
  )
}
