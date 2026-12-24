import { useLayoutEffect, useRef } from 'react'
import { BLANK } from '../../shared/cloze'

const SCROLLS = ['overflow-x-auto', 'overflow-y-hidden']

/**
 * Math as MathML, which the browser draws with its own fonts. KaTeX is large, so it loads with the first formula.
 * While it loads, when it cannot load, and when the LaTeX is wrong, the source is shown.
 */
export function MathText({ text, source, block }: { text: string; source: string; block: boolean }) {
  const element = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = element.current!
    let live = true
    el.textContent = source
    import('katex')
      .then(({ default: katex }) => {
        if (!live) return
        // It builds elements, not HTML from a string. Without `trust`, links and images are refused.
        katex.render(text.replaceAll(BLANK, '{\\_\\_\\_\\_}'), el, {
          output: 'mathml',
          displayMode: block,
          throwOnError: true,
          strict: 'ignore',
          trust: false,
          maxExpand: 200,
        })
        fit()
        window.addEventListener('resize', fit)
      })
      .catch(() => {
        if (live) el.textContent = source
      })

    const reset = () => {
      el.classList.remove(...SCROLLS)
      el.removeAttribute('tabindex')
    }
    // A formula cannot wrap, so one that is too wide scrolls, also by keyboard, except inside a choice. Only then:
    // a box that scrolls no longer sits on the baseline of the text around it.
    function fit() {
      reset()
      if (el.scrollWidth <= el.clientWidth) return
      el.classList.add(...SCROLLS)
      if (!el.closest('button')) el.tabIndex = 0
    }
    return () => {
      live = false
      window.removeEventListener('resize', fit)
      reset()
    }
  }, [text, source, block])
  // No children: the effect owns the content, so React never touches it.
  return (
    <span
      ref={element}
      dir="ltr"
      className={block ? 'my-2 block max-w-full' : 'inline-block max-w-full'}
    />
  )
}
