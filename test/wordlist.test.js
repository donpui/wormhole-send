import assert from 'node:assert/strict'
import test from 'node:test'
import { ENGLISH_WORDS, chooseWords } from '../src/wordlist.js'
import { LITHUANIAN_WORDS } from '../src/wordlist-lt.js'
import { suggest } from '../web/complete.js'

test('word lists hold unique, plain words that any keyboard can type', () => {
  for (const list of [ENGLISH_WORDS, LITHUANIAN_WORDS]) {
    assert.equal(new Set(list).size, list.length)
    assert.ok(list.length >= 512)
    for (const word of list) assert.match(word, /^[a-z]+$/)
  }
})

test('chooseWords uses the given list', () => {
  for (const word of chooseWords(20, LITHUANIAN_WORDS).split('-')) assert.ok(LITHUANIAN_WORDS.includes(word))
  for (const word of chooseWords(20).split('-')) assert.ok(ENGLISH_WORDS.includes(word))
})

test('suggest completes only the word being typed', () => {
  assert.deepEqual(suggest('7'), { start: 0, words: [] })
  assert.deepEqual(suggest('7-'), { start: 0, words: [] })
  assert.ok(suggest('7-GUIT').words.includes('guitar'))
  assert.ok(suggest('7 gint').words.includes('gintaras'))
  assert.ok(suggest('7-aard').words.includes('aardvark')) // from the wormhole command's list
  assert.equal(suggest('7-guitar').words[0], 'guitar') // before the longer guitarist
  assert.deepEqual(suggest('7-gintaras').words, [])
  assert.deepEqual(suggest('7-guitar-revenge-a').words, [])
  assert.deepEqual(suggest('7-xqz').words, [])
})

test('suggest keeps the second word in the language of the first', () => {
  const { start, words } = suggest('7-gintaras-ka')
  assert.equal(start, '7-gintaras-'.length)
  assert.ok(words.length && words.every(word => LITHUANIAN_WORDS.includes(word)))
})
