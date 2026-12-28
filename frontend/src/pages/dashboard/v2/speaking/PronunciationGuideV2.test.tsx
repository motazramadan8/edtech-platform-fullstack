import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import i18n from '@/i18n'
import { PronunciationGuideV2 } from './PronunciationGuideV2'
import type { PronunciationGuide } from '@/types/api'

const TEXT = 'I would like to book a table for two, please.'
const guide = (over: Partial<PronunciationGuide> = {}): PronunciationGuide => ({
  rhythm: { marks: [{ after: 2, mark: 'short_pause' }, { after: 9, mark: 'end' }],
    notes: [{ index: 6, hint: 'TAY-bul', ipa: 'ˈteɪ.bəl', syllables: ['ta', 'ble'], stress: 0 }] },
  audio_url: '/x.wav', audio_seconds: 4, ...over,
})
const show = (g: PronunciationGuide) => render(<PronunciationGuideV2 text={TEXT} lang="en-US" rtl={false} guide={g} />)

beforeAll(async () => { await i18n.changeLanguage('en') })
afterEach(cleanup)

it('draws the marks after their words, and explains only the marks that are used', () => {
  show(guide())
  const line = document.querySelector('[data-speaking-reference]')!
  expect(line.textContent).toBe('Iwouldlike|tobookatablefortwo,please.•')
  expect(screen.getByRole('list')).toHaveTextContent('Short pause')
  expect(screen.getByRole('list')).not.toHaveTextContent('Longer pause')
})

it('a word with a note opens and closes it; its stressed syllable is underlined', () => {
  show(guide())
  const word = screen.getByRole('button', { name: 'Pronunciation of table' })
  expect(word.querySelector('.underline')).toHaveTextContent(/^ta$/)
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.click(word)
  expect(screen.getByRole('status')).toHaveTextContent('tableTAY-bul/ˈteɪ.bəl/')
  fireEvent.click(word)
  expect(screen.queryByRole('status')).toBeNull()
})

it('without a recording there is no player; with one, a failed load says so', () => {
  const { unmount } = show(guide({ audio_url: null, audio_seconds: null }))
  expect(document.querySelector('audio')).toBeNull()
  unmount()
  show(guide())
  fireEvent.error(document.querySelector('audio')!)
  expect(screen.getByRole('alert')).toHaveTextContent("couldn't be played")
})
