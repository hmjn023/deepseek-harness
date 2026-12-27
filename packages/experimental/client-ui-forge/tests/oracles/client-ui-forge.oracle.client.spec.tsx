// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { de, en, es, fr, ja, pt, ru, zh } from '../../src/client/locales.ts'
import css from '../../src/client/review-page/ReviewPage.module.css'
import { StatusSkeleton } from '../../src/client/review-page/ReviewSkeleton.tsx'

afterEach(cleanup)

it('includes a nonblank message for each Forge key in all eight languages', () => {
  const keys = Object.keys(zh).sort()
  for (const [language, dictionary] of Object.entries({ zh, en, ja, es, fr, de, ru, pt })) {
    expect(Object.keys(dictionary).sort(), language).toEqual(keys)
    const blank = Object.entries(dictionary).filter(([, message]) => message.trim() === '').map(([key]) => key)
    expect(blank, language).toEqual([])
  }
})

it('reserves the headless spacing only for status skeleton blocks without a caption', () => {
  const { container } = render(<StatusSkeleton />)
  const sections = [...container.querySelectorAll('.' + css.statusSection)]
  expect(sections).toHaveLength(4)
  for (const section of sections) {
    const hasCaption = section.querySelector('.' + css.statusHead) !== null
    expect(section.querySelector('.' + css.statusList)?.classList.contains(css.skeletonHeadless ?? '')).toBe(!hasCaption)
  }
})
