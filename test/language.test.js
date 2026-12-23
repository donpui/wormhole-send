import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { LT } from '../web/language.js'

const read = name => readFileSync(new URL(`../web/${name}`, import.meta.url), 'utf8')

test('every text used by the scripts has a Lithuanian version', () => {
  let count = 0
  for (const file of ['main.js', 'servers.js']) {
    for (const [, single, double] of read(file).matchAll(/\bt\((?:'([^']+)'|"([^"]+)")/g)) {
      assert.ok(Object.hasOwn(LT, single || double), single || double)
      count++
    }
  }
  assert.ok(count > 30)
})

test('every text in the page is marked for translation', () => {
  const html = read('index.html').replace(/<(script|style|svg|title)[\s\S]*?<\/\1>/g, '')
  const body = html.slice(html.indexOf('<body'))
  for (const [, tag, text] of body.matchAll(/<(p|h2|h3|dd|button|label|legend)(?![^>]*data-t)[^>]*>([^<]*[a-z]{2}[^<]*)</g)) {
    // These are written by main.js.
    assert.ok(['Receive', 'Cancel'].includes(text.trim()), `<${tag}> ${text}`)
  }
})

test('translations keep their placeholders and are not empty', () => {
  const names = text => (text.match(/\{\w+\}/g) || []).sort().join()
  for (const [english, lithuanian] of Object.entries(LT)) {
    assert.ok(lithuanian.trim(), english)
    assert.equal(names(lithuanian), names(english), english)
  }
})

test('every marked text has a Lithuanian version', () => {
  let count = 0
  for (const [, , text] of read('index.html').matchAll(/<(\w+)(?=[^>]* data-t>)[^>]*>([\s\S]*?)<\/\1>/g)) {
    // Skips texts with a nested tag of the same name; the page tests cover those.
    if (Object.hasOwn(LT, text)) count++
    else assert.match(text, /<span/, text)
  }
  assert.ok(count > 50)
})
