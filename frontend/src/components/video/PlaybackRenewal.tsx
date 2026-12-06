import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useLazyGetLecturePlaybackQuery } from '@/services/coursesApi'
import { PlaybackRenewalContext } from './sourceRenewal'

/**
 * Lets the lecture's player renew its signed video URLs while the student watches (components/video/sourceRenewal.ts).
 * Renders nothing of its own. The renewal goes through its own request (no cache), so the page's lecture data and
 * the player around the <video> never change: no remount, the watermark layer stays where it is.
 */
export function PlaybackRenewal({ courseId, lectureId, children }: { courseId: number; lectureId: number; children: ReactNode }) {
  const [trigger] = useLazyGetLecturePlaybackQuery()
  const latest = useRef(trigger)
  useEffect(() => { latest.current = trigger }, [trigger])
  const fetchSource = useCallback(async () => {
    const { video } = await latest.current({ courseId, lectureId }, false).unwrap()
    return video.source === 'UPLOAD' ? { hls: video.hls ?? null, url: video.url } : null
  }, [courseId, lectureId])
  return <PlaybackRenewalContext.Provider value={fetchSource}>{children}</PlaybackRenewalContext.Provider>
}
