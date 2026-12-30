import { useEffect, useState } from 'react'
import { useLazyGetVStreamTicketQuery } from '@/services/coursesApi'
import { useFeature } from '@/lib/features'
import type { VStreamTicket } from './vstreamEngine'

const FRESH_MS = 60_000

/** The first player address of the lecture on the page: handed out once, while it is fresh. */
export class EarlyTicket {
  private asked: { key: string; at: number; answer: Promise<VStreamTicket | null> } | null = null

  ask(courseId: number, lectureId: number, answer: Promise<VStreamTicket>) {
    // a refusal (not a VStream lecture: 404) or an error says nothing here: the player then asks by itself
    this.asked = { key: `${courseId}/${lectureId}`, at: Date.now(), answer: answer.catch(() => null) }
  }

  async take(courseId: number, lectureId: number): Promise<VStreamTicket | null> {
    const asked = this.asked
    this.asked = null
    if (!asked || asked.key !== `${courseId}/${lectureId}` || Date.now() - asked.at > FRESH_MS) return null
    const ticket = await asked.answer
    return ticket?.status === 'READY' ? ticket : null
  }
}

/** Asks for the address together with the lecture's data instead of after it. Only where VStream is switched on. */
export function useEarlyTicket(courseId: number, lectureId: number): EarlyTicket {
  const on = useFeature('vstream_video')
  const [early] = useState(() => new EarlyTicket())
  const [ticket] = useLazyGetVStreamTicketQuery()
  useEffect(() => {
    if (on && courseId && lectureId) early.ask(courseId, lectureId, ticket({ courseId, lectureId }, false).unwrap())
  }, [on, courseId, lectureId, early, ticket])
  return early
}
