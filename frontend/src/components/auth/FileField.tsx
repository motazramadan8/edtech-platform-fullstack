import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { IMAGE_TYPES, MAX_IMAGE_MB, type FormKey } from '@/lib/registerValidation'
import { FieldErrorText } from '@/components/auth/RegisterErrors'
import { useFieldError } from '@/lib/registerErrorsContext'
import { useTranslation } from 'react-i18next'

interface FileFieldProps {
  label: string
  file: File | null
  onFileChange: (file: File | null) => void
  name?: FormKey
}

export function FileField({ label, file, onFileChange, name }: FileFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const error = useFieldError(name)
  const { t } = useTranslation()

  return (
    <div>
      <Label>
        {label} <span className="text-gold-light">*</span>
      </Label>
      <div
        className={cn(
          'flex items-center gap-3 rounded-xl border bg-input px-4 py-2',
          error ? 'border-destructive' : 'border-atlantic/60',
        )}
      >
        <span className="flex-1 truncate text-sm text-foreground/40">
          {file ? file.name : t('register.file.pick')}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => inputRef.current?.click()}
          className="shrink-0 h-7 text-xs px-3 rounded-lg border border-atlantic/50 hover:border-astral/50"
        >
          {file ? t('register.file.change') : t('register.file.upload')}
        </Button>
        <Input
          ref={inputRef}
          type="file"
          accept={IMAGE_TYPES.join(',')}
          onChange={(e) => {
            onFileChange(e.target.files?.[0] ?? null)
            e.target.value = ''
          }}
          className="hidden"
        />
      </div>
      {error ? (
        <FieldErrorText message={error} />
      ) : (
        <p className="mt-1 text-[11px] text-maya/40">{t('register.file.hint', { mb: MAX_IMAGE_MB })}</p>
      )}
    </div>
  )
}
