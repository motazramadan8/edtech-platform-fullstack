import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import type { SpeakingPauses } from '@/types/api'
import { PauseCheck } from './PauseCheck'
import { SpeakingFeedback } from './SpeakingFeedback'

const words = 'I would like to book a table for two, please.'.split(' ')
const board: SpeakingPauses = { words, marks: [
  { after: 2, mark: 'short_pause', ok: true }, { after: 6, mark: 'link', ok: false }, { after: 8, mark: 'long_pause', ok: false },
  { after: 9, mark: 'end', ok: null },
] }

const rows = () => screen.getAllByRole('listitem').map((li) => li.textContent)
const badges = () => [...document.querySelectorAll('[data-pause-mark]')].map((e) => e.getAttribute('data-pause-mark'))

afterEach(async () => { cleanup(); await i18n.changeLanguage('en') })

describe('rhythm and pauses on a result (board 68)', () => {
  it('counts the judged marks and says what to do about each', async () => {
    await i18n.changeLanguage('en')
    render(<PauseCheck pauses={board} />)
    expect(screen.getByText('1 of 3 pauses right')).toBeInTheDocument()
    expect(badges()).toEqual(['good', 'warn', 'warn'])   // the end of the last word is not judged
    expect(rows()).toEqual([
      '✓You paused correctly after like.',
      '!You paused between table and for. Join them: table‿for.',
      '!You did not pause after two. Take a longer pause before please.',
    ])
  })

  it('reads in Egyptian Arabic', async () => {
    await i18n.changeLanguage('ar')
    render(<PauseCheck pauses={board} />)
    expect(screen.getByText('وقفة واحدة صح من 3')).toBeInTheDocument()
    expect(rows()[1]).toBe('!وقفت بين table و for. المفروض توصلهم: table‿for.')
  })

  it('says the right thing for every mark, kept or missed', async () => {
    await i18n.changeLanguage('en')
    const two = ['Go.', 'Now']
    for (const [mark, ok, text] of [
      ['short_pause', false, 'You did not pause after Go. Take a short breath before Now.'],
      ['end', false, 'You did not stop after Go. Finish the sentence, then start Now.'],
      ['end', true, 'You stopped correctly after Go.'],
      ['link', true, 'You joined Go and Now correctly.'],
    ] as const) {
      const { unmount } = render(<PauseCheck pauses={{ words: two, marks: [{ after: 0, mark, ok }] }} />)
      expect(rows()[0]).toBe(`${ok ? '✓' : '!'}${text}`)
      unmount()
    }
  })

  it('is not drawn without a verdict, and stands in the result only when the server sends it', () => {
    const { container, unmount } = render(<PauseCheck pauses={{ words, marks: [{ after: 9, mark: 'end', ok: null }] }} />)
    expect(container).toBeEmptyDOMElement()
    unmount()
    const answer = { evaluation: 'ok', transcript: words.join(' '), reference_text: words.join(' ') }
    const without = render(<SpeakingFeedback speaking={answer} />)
    expect(document.querySelector('[data-pause-check]')).toBeNull()
    without.unmount()
    render(<SpeakingFeedback speaking={{ ...answer, pauses: board }} />)
    expect(document.querySelector('[data-pause-check]')).not.toBeNull()
  })
})
