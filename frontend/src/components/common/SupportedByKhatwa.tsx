import { useTranslation } from 'react-i18next'
import { KHATWA_SIGNATURE_ENABLED, KHATWA_SITE_LIVE, KHATWA_SITE_URL } from '@/constants/khatwa'
import { previewVariant, useShowKhatwa } from '@/lib/khatwaSwitch'
import { cn } from '@/lib/utils'

// The brand's wordmark (brand-v1/khatwa-wordmark-carbon.svg), one path drawn in the surrounding text colour: the
// client footer signature is always monochrome.
const WORDMARK_PATH =
  "M0 0H18.7597V71.6279L0 89.5349V0ZM0 96.3566L62.2481 40.0775H89.5349L44.3411 83.5659H53.7209L89.5349 123.643H63.9535L34.1085 92.093L0 123.643V96.3566ZM92.093 14.4961L110 0V53.7209C118.527 43.4884 128.76 39.2248 140.698 39.2248C158.605 39.2248 170.543 52.8682 170.543 71.6279V122.791H152.636V73.3333C152.636 61.3953 144.961 56.2791 134.729 56.2791C120.233 56.2791 110 66.5116 110 80.155V122.791H92.093V14.4961ZM220 38.3721C231.085 38.3721 240.465 42.6357 247.287 52.0155V40.0775H266.047V122.791H247.287V110.853C240.465 120.233 231.085 124.496 220 124.496C196.124 124.496 177.364 105.736 177.364 81.8605C177.364 57.1318 196.124 38.3721 220 38.3721ZM220.853 55.4264C206.357 55.4264 195.271 66.5116 195.271 81.8605C195.271 96.3566 206.357 107.442 220.853 107.442C235.349 107.442 247.287 96.3566 247.287 81.8605C247.287 66.5116 235.349 55.4264 220.853 55.4264ZM277.132 23.876L294.186 9.37984V40.0775H310.388L318.915 56.2791H294.186V94.6512C294.186 103.178 299.302 106.589 306.977 106.589C312.946 106.589 318.062 104.884 322.326 102.326V121.085C318.062 123.643 311.24 124.496 305.271 124.496C287.364 124.496 277.132 112.558 277.132 94.6512V56.2791H272.016V40.0775H277.132V23.876ZM317.209 40.0775H338.527L359.845 78.4496L349.612 98.062L317.209 40.0775ZM353.876 104.884L393.101 40.0775L416.977 80.155L405.039 97.2093L397.364 84.4186L399.07 71.6279L395.659 72.4806L364.109 123.643L353.876 104.884ZM411.008 104.884L450.233 40.0775H471.55L421.24 123.643L411.008 104.884ZM503.953 38.3721C515.039 38.3721 524.419 42.6357 531.24 52.0155V40.0775H550V122.791H531.24V110.853C524.419 120.233 515.039 124.496 503.953 124.496C480.078 124.496 461.318 105.736 461.318 81.8605C461.318 57.1318 480.078 38.3721 503.953 38.3721ZM504.806 55.4264C490.31 55.4264 480.078 66.5116 480.078 81.8605C480.078 96.3566 490.31 107.442 504.806 107.442C519.302 107.442 531.24 96.3566 531.24 81.8605C531.24 66.5116 519.302 55.4264 504.806 55.4264Z";

function Wordmark({ className }: { className?: string }) {
  return (
    <svg role="img" aria-label="khatwa" width="49" height="11" viewBox="0 0 550 125" fill="currentColor" className={cn("shrink-0", className)} style={{ direction: 'ltr' }}>
      <path fillRule="evenodd" clipRule="evenodd" d={WORDMARK_PATH} />
    </svg>
  );
}

/**
 * "بدعم من khatwa" (docs: the board puts it at the bottom of the side nav): a quiet line in the dashboard shell's
 * foot. The caller sets the text colour (`className`); the wordmark takes it. Hidden when the signed
 * `powered_by_khatwa` switch is false (useShowKhatwa) or the global KHATWA_SIGNATURE_ENABLED is off; the dev
 * preview (?khatwaSig=...) shows it regardless, like the landing's signature.
 */
export function SupportedByKhatwa({ className, markClassName }: { className?: string; markClassName?: string }) {
  const { t } = useTranslation()
  const shown = useShowKhatwa()
  if (!(previewVariant() ? true : KHATWA_SIGNATURE_ENABLED && shown)) return null
  const content = (
    <>
      <span>{t('khatwa.supportedBy')}</span>
      <Wordmark className={markClassName} />
    </>
  )
  const cls = cn('flex items-center gap-1.5 text-[11px]', className)
  return KHATWA_SITE_LIVE
    ? <a data-khatwa-supported href={KHATWA_SITE_URL} target="_blank" rel="noopener" className={cn(cls, 'no-underline hover:underline')}>{content}</a>
    : <p data-khatwa-supported className={cls}>{content}</p>
}
