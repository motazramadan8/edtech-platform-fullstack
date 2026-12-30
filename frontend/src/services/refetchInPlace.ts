import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit'
import type { RootState } from '@/store'
import { baseApi } from './baseApi'

/** Player addresses: they hold no words, and asking for one issues it. */
const NOT_ASKED_AGAIN = ['getVStreamTicket', 'getLecturePlayback']

type Initiate = (arg: unknown, options: { forceRefetch: boolean; subscribe: boolean }) => ThunkAction<Promise<{ error?: unknown }>, RootState, unknown, UnknownAction>

/** Asks for every cached answer again and shows the old one until the new one is there. A request on its way still carries
 *  the old language: it is waited for, then asked again. When something that was shown is now refused (403, 404: the access
 *  ended meanwhile), the cache is emptied after all: old content must not stay beside the notice. */
export function refetchInPlace(): ThunkAction<void, RootState, unknown, UnknownAction> {
  return (dispatch, getState) => {
    let emptied = false
    const refused = (error: unknown) => [403, 404].includes((error as { status?: unknown } | undefined)?.status as number)
    const endpoints = baseApi.endpoints as unknown as Record<string, { initiate: Initiate } | undefined>
    for (const entry of Object.values(getState().api.queries)) {
      const name = entry?.endpointName
      if (!entry || !name || NOT_ASKED_AGAIN.includes(name)) continue
      const again = async () => {
        const { error } = await dispatch(endpoints[name]!.initiate(entry.originalArgs, { forceRefetch: true, subscribe: false }))
        if (emptied || entry.data === undefined || !refused(error)) return
        emptied = true
        dispatch(baseApi.util.resetApiState())
      }
      const running = dispatch(baseApi.util.getRunningQueryThunk(name as never, entry.originalArgs as never)) as Promise<unknown> | undefined
      if (running) void running.then(again, again)
      else void again()
    }
  }
}
