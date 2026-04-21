import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface FileFieldProps {
  label: string
  file: File | null
  onFileChange: (file: File | null) => void
}

export function FileField({ label, file, onFileChange }: FileFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  return (
    <div>
      <Label>
        {label} <span className="text-gold-light">*</span>
      </Label>
      <div className="flex items-center gap-3 rounded-xl border border-atlantic/60 bg-input px-4 py-2">
        <span className="flex-1 truncate text-sm text-foreground/40">
          {file ? file.name : 'انقر لرفع الملف...'}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => inputRef.current?.click()}
          className="shrink-0 h-7 text-xs px-3 rounded-lg border border-atlantic/50 hover:border-astral/50"
        >
          رفع
        </Button>
        <Input
          ref={inputRef}
          type="file"
          accept="image/*,.pdf"
          onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
          className="hidden"
        />
      </div>
    </div>
  )
}
