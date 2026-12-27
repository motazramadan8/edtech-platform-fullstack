import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import i18n from '@/i18n'
import { DetailsHidden } from './DetailsHidden'

afterEach(cleanup)

it('says when the answer details open, or that the teacher opens them', async () => {
  await i18n.changeLanguage('en')
  const { rerender } = render(<DetailsHidden openAt="2027-01-05T10:00:00Z" className="" />)
  expect(screen.getByRole('note')).toHaveTextContent(/open on .*2027.*only the grade/)
  rerender(<DetailsHidden openAt={null} className="" />)
  expect(screen.getByRole('note')).toHaveTextContent('when the teacher shows them')
})
