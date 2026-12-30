import { useRef, useState } from 'react'
import { t } from '@/i18n'

/**
 * A question's photo. Its link ends after a while, and the question can be shown long after the page got it: when
 * the photo does not load, the page is asked once for a fresh link (`renew`); if that does not load either, a short
 * note stands in its place. The staff screens' copy of the student app's.
 */
export function QuestionPhoto({ src, alt, className, noteClassName, renew }: {
  src: string
  alt: string
  className?: string
  noteClassName?: string
  renew?: () => Promise<string | null | undefined>
}) {
  const [renewed, setRenewed] = useState<{ from: string; url: string } | null>(null)
  const [bad, setBad] = useState<{ url: string; final: boolean } | null>(null)
  // asked already and nothing has loaded since: never a second ask, so a missing file cannot loop
  const asked = useRef(false)
  const url = renewed?.from === src ? renewed.url : src

  function failed() {
    if (asked.current || !renew) { setBad({ url, final: true }); return }
    asked.current = true
    setBad({ url, final: false })
    renew().then(
      (fresh) => { if (fresh && fresh !== url) setRenewed({ from: src, url: fresh }); else setBad({ url, final: true }) },
      () => setBad({ url, final: true }),
    )
  }

  if (bad?.url === url) {
    return bad.final
      ? <p role="note" data-photo-failed className={noteClassName ?? 'm-0 text-xs text-ui-ink-muted'}>{t('questionImage.loadFailed')}</p>
      : <div aria-busy="true" className={className} />
  }
  return <img src={url} alt={alt} className={className} onError={failed} onLoad={() => { asked.current = false }} />
}
