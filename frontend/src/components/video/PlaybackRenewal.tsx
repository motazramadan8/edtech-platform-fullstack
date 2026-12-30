import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import type { EarlyTicket } from './earlyTicket'
import { useLazyGetLecturePlaybackQuery, useLazyGetVStreamTicketQuery } from '@/services/coursesApi'
import { PlaybackRenewalContext, VStreamTicketContext } from './sourceRenewal'
import { isHlsUrl } from './externalHls'

/**
 * Lets the lecture's player renew its signed video URLs while the student watches (components/video/sourceRenewal.ts).
 * Renders nothing of its own. The renewal goes through its own request (no cache), so the page's lecture data and
 * the player around the <video> never change: no remount, the watermark layer stays where it is.
 */
export function PlaybackRenewal({ courseId, lectureId, early, children }: {
  courseId: number
  lectureId: number
  /** the first player address, asked for before the lecture's data came (earlyTicket.ts) */
  early?: EarlyTicket
  children: ReactNode
}) {
  const [trigger] = useLazyGetLecturePlaybackQuery()
  const latest = useRef(trigger)
  useEffect(() => { latest.current = trigger }, [trigger])
  const fetchSource = useCallback(async () => {
    const { video } = await latest.current({ courseId, lectureId }, false).unwrap()
    if (video.source === 'UPLOAD') return { hls: video.hls ?? null, url: video.url }
    // an external HLS playlist: the server's current URL (unchanged today: the player then stops renewing; a fresh
    // URL once the server signs a provider's streams)
    if (video.source === 'EXTERNAL' && isHlsUrl(video.url)) return { hls: video.url, url: null }
    return null
  }, [courseId, lectureId])
  const [ticket] = useLazyGetVStreamTicketQuery()
  const latestTicket = useRef(ticket)
  useEffect(() => { latestTicket.current = ticket }, [ticket])
  const fetchTicket = useCallback(async () => {
    const first = await early?.take(courseId, lectureId)
    return first ?? latestTicket.current({ courseId, lectureId }, false).unwrap()
  }, [courseId, lectureId, early])
  return (
    <PlaybackRenewalContext.Provider value={fetchSource}>
      <VStreamTicketContext.Provider value={fetchTicket}>{children}</VStreamTicketContext.Provider>
    </PlaybackRenewalContext.Provider>
  )
}
