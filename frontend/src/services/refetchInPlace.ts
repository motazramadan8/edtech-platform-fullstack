import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit'
import type { RootState } from '@/store'
import { baseApi } from './baseApi'

/** Player addresses: they hold no words, and asking for one issues it. */
const NOT_ASKED_AGAIN = ['getVStreamTicket', 'getLecturePlayback']

type Initiate = (arg: unknown, options: { forceRefetch: boolean; subscribe: boolean }) => ThunkAction<Promise<{ error?: unknown }>, RootState, unknown, UnknownAction>

/** Asks for every cached answer again and shows the old one until the new one is there. A request on its way still carries
 *  the old language: it is waited for, then asked again. When something that was shown is now refused (403, 404: the access
 *  ended meanwhile), the cache is emptied after all: old content must not stay beside the notice. Any other failure (no
 *  network, 429, 500) says nothing about the content: the old answer is put back, so no page shows an error over it. */
export function refetchInPlace(): ThunkAction<void, RootState, unknown, UnknownAction> {
  return (dispatch, getState) => {
    let emptied = false
    const refused = (error: unknown) => [403, 404].includes((error as { status?: unknown } | undefined)?.status as number)
    const endpoints = baseApi.endpoints as unknown as Record<string, { initiate: Initiate } | undefined>
    for (const [key, entry] of Object.entries(getState().api.queries)) {
      const name = entry?.endpointName
      if (!entry || !name || NOT_ASKED_AGAIN.includes(name)) continue
      const again = async () => {
        const { error } = await dispatch(endpoints[name]!.initiate(entry.originalArgs, { forceRefetch: true, subscribe: false }))
        const shown = getState().api.queries[key]?.data   // as it is now: the first answer may have come after the switch
        if (emptied || error === undefined || shown === undefined) return
        if (!refused(error)) {
          await dispatch(baseApi.util.upsertQueryData(name as never, entry.originalArgs as never, shown as never))
          return
        }
        emptied = true
        dispatch(baseApi.util.resetApiState())
      }
      const running = dispatch(baseApi.util.getRunningQueryThunk(name as never, entry.originalArgs as never)) as Promise<unknown> | undefined
      if (running) void running.then(again, again)
      else void again()
    }
  }
}
