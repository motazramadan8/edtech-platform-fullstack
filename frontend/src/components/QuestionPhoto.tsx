import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * A question's photo. Its link ends after a while, and the question can be shown long after the page got it: when
 * the photo does not load, the page is asked once for a fresh link (`renew`); if that does not load either, a short
 * note stands in its place. The question stays answerable throughout.
 */
export function QuestionPhoto({ src, alt, className, renew }: {
  src: string
  alt: string
  className?: string
  renew?: () => Promise<string | null | undefined>
}) {
  const { t } = useTranslation()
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
      ? <p role="note" data-photo-failed className="m-0 px-3 py-4 text-center text-sm opacity-80">{t('quiz.photoFailed')}</p>
      : <div aria-busy="true" className="h-24" />
  }
  return <img src={url} alt={alt} className={className} onError={failed} onLoad={() => { asked.current = false }} />
}
