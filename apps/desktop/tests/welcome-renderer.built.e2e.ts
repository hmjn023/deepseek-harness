import { existsSync, readFileSync } from 'node:fs'
import { runInContext } from 'node:vm'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { resolveDesktopLocale } from '../src/locale.ts'

const assets = new URL('../lib/welcome/', import.meta.url)

// The sandboxed renderer loads a classic script from disk, without a module loader or Node globals.
describe.skipIf(!existsSync(new URL('../lib/main.js', import.meta.url)))('built Desktop welcome', () => {
  it.each(['en', 'zh-CN'])('mounts the %s entry, opens key setup and unsubscribes on pagehide', async (language) => {
    const html = readFileSync(new URL('../renderer/welcome.html', import.meta.url), 'utf8')
    const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true })
    const { document } = dom.window
    const locale = resolveDesktopLocale(language)
    const stop = vi.fn()
    Object.assign(dom.window, { dshWelcome: { ...locale, takeNotice: async () => undefined, onAccountState: () => stop } })
    try {
      expect(document.querySelector('script[src="../lib/welcome/welcome.js"][defer]')).not.toBeNull()
      expect(readFileSync(new URL('welcome.css', assets), 'utf8').length).toBeGreaterThan(0)
      runInContext(readFileSync(new URL('welcome.js', assets), 'utf8'), dom.getInternalVMContext())
      const key = document.getElementById('api-key')
      expect(key?.textContent).toBe(locale.messages.welcomeApiKey)
      key?.click()
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('key-input'))
      expect(document.getElementById('key-title')?.textContent).toBe(locale.messages.welcomeKeyTitle)
      dom.window.dispatchEvent(new dom.window.Event('pagehide'))
      expect(stop).toHaveBeenCalledOnce()
      expect(document.getElementById('root')?.childElementCount).toBe(0)
    } finally {
      dom.window.close()
    }
  })
})
