export function FieldErrorText({ id, message }: { id?: string; message?: string }) {
  if (!message) return null
  return (
    <p id={id} role="alert" className="mt-1.5 text-xs leading-relaxed text-destructive">
      {message}
    </p>
  )
}
