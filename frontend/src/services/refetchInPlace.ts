import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit'
import type { RootState } from '@/store'
import { baseApi } from './baseApi'

/** Player addresses: they hold no words, and asking for one issues it. */
const NOT_ASKED_AGAIN = ['getVStreamTicket', 'getLecturePlayback']

type Initiate = (arg: unknown, options: { forceRefetch: boolean; subscribe: boolean }) => ThunkAction<unknown, RootState, unknown, UnknownAction>

/** Asks for every cached answer again and shows the old one until the new one is there. A request on its way still carries
 *  the old language: it is waited for, then asked again. */
export function refetchInPlace(): ThunkAction<void, RootState, unknown, UnknownAction> {
  return (dispatch, getState) => {
    const endpoints = baseApi.endpoints as unknown as Record<string, { initiate: Initiate } | undefined>
    for (const entry of Object.values(getState().api.queries)) {
      const name = entry?.endpointName
      if (!entry || !name || NOT_ASKED_AGAIN.includes(name)) continue
      const again = () => { dispatch(endpoints[name]!.initiate(entry.originalArgs, { forceRefetch: true, subscribe: false })) }
      const running = dispatch(baseApi.util.getRunningQueryThunk(name as never, entry.originalArgs as never)) as Promise<unknown> | undefined
      if (running) void running.then(again, again)
      else again()
    }
  }
}
