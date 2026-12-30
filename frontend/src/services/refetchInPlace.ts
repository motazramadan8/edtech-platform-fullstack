import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit'
import type { RootState } from '@/store'
import { baseApi } from './baseApi'

/** Player addresses: they hold no words, and asking for one issues it. */
const NOT_ASKED_AGAIN = ['getVStreamTicket', 'getLecturePlayback']

type Initiate = (arg: unknown, options: { forceRefetch: boolean; subscribe: boolean }) => ThunkAction<Promise<{ error?: unknown }>, RootState, unknown, UnknownAction>

/** Per cached answer: the repeats of quick switches run one after the other (a request made while one runs is dropped). */
const turns = new Map<string, Promise<void>>()

/** 403 or 404, also when the body was no JSON (a proxy's page). */
function refused(error: unknown): boolean {
  const { status, originalStatus } = (error ?? {}) as { status?: unknown; originalStatus?: unknown }
  return [status, originalStatus].some((code) => code === 403 || code === 404)
}

/** Asks for every cached answer again and shows the old one until the new one is there. A request on its way still carries
 *  the old language: it is waited for, then asked again. When something that was shown is now refused (403, 404: the access
 *  ended meanwhile), the cache is emptied after all: old content must not stay beside the notice. Any other failure (no
 *  network, 429, 500) says nothing about the content: the old answer is put back, so no page shows an error over it. An
 *  answer that was already an error stays one: a refusal is never taken back by a failed request. */
export function refetchInPlace(): ThunkAction<void, RootState, unknown, UnknownAction> {
  return (dispatch, getState) => {
    let emptied = false
    const endpoints = baseApi.endpoints as unknown as Record<string, { initiate: Initiate } | undefined>
    for (const [key, entry] of Object.entries(getState().api.queries)) {
      const name = entry?.endpointName
      if (!entry || !name || NOT_ASKED_AGAIN.includes(name)) continue
      const again = async () => {
        await (dispatch(baseApi.util.getRunningQueryThunk(name as never, entry.originalArgs as never)) as Promise<unknown> | undefined)
        const before = getState().api.queries[key]
        if (emptied || !before) return   // emptied meanwhile: the page asks by itself
        const { error } = await dispatch(endpoints[name]!.initiate(entry.originalArgs, { forceRefetch: true, subscribe: false }))
        const shown = getState().api.queries[key]?.data   // as it is now: the page may have written to it meanwhile (progress)
        if (emptied || error === undefined || shown === undefined) return
        if (refused(error)) {
          emptied = true
          dispatch(baseApi.util.resetApiState())
        } else if (before.status === 'fulfilled') {
          await dispatch(baseApi.util.upsertQueryData(name as never, entry.originalArgs as never, shown as never))
        }
      }
      const turn = (turns.get(key) ?? Promise.resolve()).then(again).catch(() => {}).finally(() => {
        if (turns.get(key) === turn) turns.delete(key)
      })
      turns.set(key, turn)
    }
  }
}
