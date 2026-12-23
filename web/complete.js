// Completes the words of a code as they are typed. The lists ship with the page,
// so nothing typed here is sent anywhere.
import { ENGLISH_WORDS } from '../src/wordlist.js'
import { LITHUANIAN_WORDS } from '../src/wordlist-lt.js'
import { PGP_WORDS } from './wordlist-pgp.js'

const LISTS = [ENGLISH_WORDS, LITHUANIAN_WORDS, PGP_WORDS]
const LIMIT = 5
const CODE_WORDS = 2

// Returns { start, words }: words that could replace the text from `start` on.
// Words in `preferred` come first.
export function suggest(value, preferred = []) {
  const none = { start: 0, words: [] }
  const match = /^(\s*\d+[\s-]+(?:\p{L}+[\s-]+)*)(\p{L}+)$/u.exec(value)
  if (!match) return none
  const [, before, typed] = match
  const previous = before.toLowerCase().match(/\p{L}+/gu) || []
  if (previous.length >= CODE_WORDS) return none
  // The second word comes from the same list as the first.
  const sameList = LISTS.filter(list => list.includes(previous[0]))
  const prefix = typed.toLowerCase()
  const found = new Set((sameList.length ? sameList : LISTS).flat().filter(word => word.startsWith(prefix)))
  // A word that is already complete leads, then the page's language, then short words.
  const rank = word => (word === prefix ? 0 : preferred.includes(word) ? 100 : 200) + word.length
  const words = [...found].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, LIMIT)
  return { start: before.length, words: words.length === 1 && words[0] === prefix ? [] : words }
}

// An editable combobox: arrows choose, Enter or a tap accepts, Tab completes the
// first match, Escape closes. Enter without a choice submits what was typed.
export function setupCompletion(input, list, getPreferred) {
  let current = { start: 0, words: [] }
  let active = -1

  const setActive = index => {
    active = index
    for (const [i, option] of [...list.children].entries()) option.setAttribute('aria-selected', i === index)
    if (index < 0) input.removeAttribute('aria-activedescendant')
    else input.setAttribute('aria-activedescendant', list.children[index].id)
  }
  const show = next => {
    current = next
    list.replaceChildren(...next.words.map((word, i) => {
      const option = document.createElement('li')
      option.id = `${list.id}-${i}`
      option.role = 'option'
      option.textContent = word
      return option
    }))
    list.hidden = !next.words.length
    input.setAttribute('aria-expanded', !list.hidden)
    setActive(-1)
  }
  const close = () => show({ start: 0, words: [] })
  const accept = index => {
    const before = input.value.slice(0, current.start)
    const last = /\p{L}/u.test(before)
    input.value = before + current.words[index] + (last ? '' : '-')
    close()
  }

  input.addEventListener('input', () => show(suggest(input.value, getPreferred())))
  input.addEventListener('blur', close)
  input.form.addEventListener('submit', close)
  input.addEventListener('keydown', event => {
    if (list.hidden || event.isComposing) return
    const count = current.words.length
    const typed = input.value.slice(current.start).toLowerCase()
    if (event.key === 'ArrowDown') setActive((active + 1) % count)
    else if (event.key === 'ArrowUp') setActive(active < 1 ? count - 1 : active - 1)
    else if (event.key === 'Escape') close()
    else if (event.key === 'Enter' && active >= 0) accept(active)
    else if (event.key === 'Tab' && !event.shiftKey && (active >= 0 || !current.words.includes(typed))) accept(Math.max(active, 0))
    else return
    event.preventDefault()
  })
  list.addEventListener('pointerdown', event => event.preventDefault()) // keeps the field focused
  list.addEventListener('click', event => {
    const index = [...list.children].indexOf(event.target)
    if (index >= 0) accept(index)
  })
}
