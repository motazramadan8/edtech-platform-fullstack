import { useMemo, useRef, useEffect, type ReactNode } from 'react'
import { useSendWatchBeatMutation } from '@/services/coursesApi'
import type { LectureProgressState } from '@/types/api'
import { WatchProgressContext, type Part } from './watchProgress'

/** Lets the lecture's player report the watching (watchProgress.ts). `progress` is absent for staff: nothing is sent. */
export function WatchProgressProvider({ courseId, lectureId, progress, children }: {
  courseId: number; lectureId: number; progress: LectureProgressState | undefined; children: ReactNode
}) {
  const [trigger] = useSendWatchBeatMutation()
  const latest = useRef(trigger)
  useEffect(() => { latest.current = trigger }, [trigger])
  const student = progress !== undefined
  const startAt = progress?.last_position_seconds ?? 0
  const sink = useMemo(() => (student ? {
    startAt,
    beat: async (position: number, parts: Part[], last: boolean) => !('error' in await latest.current({ courseId, lectureId, position, parts, last })),
  } : null), [student, startAt, courseId, lectureId])
  return <WatchProgressContext.Provider value={sink}>{children}</WatchProgressContext.Provider>
}
