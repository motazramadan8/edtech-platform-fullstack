import { createContext } from 'react'

/** Asks the server again for a question's photo link (they end); resolves to the fresh one, if there is one. */
export const RenewQuestionPhoto = createContext<((questionId: number) => Promise<string | null | undefined>) | undefined>(undefined)
