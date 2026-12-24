import { ENGLISH_WORDS, LITHUANIAN_WORDS, Client, TransferType, receive, sendFile, sendText } from '../src/index.js'
import { keepAwake } from './awake.js'
import { setupCompletion } from './complete.js'
import { MAX_LENGTH, qrCode } from './qr.js'
import { chooseTarget, safeName, saveChunks, shortName } from './save.js'
import { speedometer } from './speed.js'
import { language, setupLanguage, t } from './language.js'
import { createPeerConnection, currentServers, directEnabled, forgetServersFromLink, refreshServers, serversForLink, setupServers, useServersFromLink } from './servers.js'

const $ = id => document.getElementById(id)
const CODE = /^\d+(-[\p{L}\p{N}]+)+$/u

const WORDS = { en: ENGLISH_WORDS, lt: LITHUANIAN_WORDS }

// Another site could lay its own content over a framed page to steal clicks.
// GitHub Pages can't send the header that forbids framing, so refuse here.
if (window.top !== window.self) {
  const warning = document.createElement('p')
  warning.textContent = t('Another website is showing this page inside its own. Open it directly to use it safely.')
  const link = document.createElement('a')
  link.href = location.origin + location.pathname
  link.target = '_blank'
  link.rel = 'noopener'
  link.textContent = t('Open Wormhole Send')
  document.body.replaceChildren(warning, link)
  throw new Error('refusing to run inside another page')
}

let waitingLink = null // a link to start once this tab is visible
let cancel = null // AbortController of the running transfer
let incoming = null // file offer waiting for a decision
let route = null // how the file being received arrives

function makeClient() {
  const { mailbox, relay, tcp } = currentServers()
  return new Client({ rendezvousURL: mailbox, transitRelayURL: relay, transitRelayAddress: tcp, words: WORDS[language()], createPeerConnection: directEnabled() ? createPeerConnection : null })
}

function formatSize(bytes) {
  const units = [language() === 'lt' ? 'B' : 'bytes', 'KB', 'MB', 'GB', 'TB']
  let unit = 0
  while (bytes >= 1000 && unit < units.length - 1) { bytes /= 1000; unit++ }
  const digits = unit && bytes < 10 ? 1 : 0
  const number = bytes.toLocaleString(language(), { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return `${number} ${units[unit]}`
}

function explain(error) {
  const message = error?.message || String(error)
  if (/decrypt message failed/.test(message)) return t("The code didn't match. Each code works once, so start again with a new one.")
  if (/crowded/.test(message)) return t('This code was already used. Ask for a new one.')
  if (/transfer rejected/.test(message)) return t('The other person declined the file.')
  if (/transfer cancelled/.test(message)) return t('The other person cancelled.')
  if (/mailbox connection|rendezvous connection|connection timeout/.test(message)) {
    return t("Can't reach the server. It may be limiting connections, so wait a minute and try again.")
  }
  if (/timeout waiting for the peer/.test(message)) return t("Couldn't connect to the other person. Check that you both use the same servers.")
  if (/transit relay|direct connection/.test(message)) return t('The connection dropped before the file was complete. Start again with a new code.')
  if (/only text and single files/.test(message)) return t("The other person is sending a folder, which this page can't receive. Ask them to zip it.")
  if (error?.name === 'NotReadableError' || /size changed/.test(message)) return t("The file changed or can't be read. Choose it again.")
  return t('Something went wrong: {message}', { message: message.replace(/^TransferError: /, '').slice(0, 200) })
}

// The browser's own bar and the header take the colour of the panel on screen.
function setPanel(panel) {
  document.body.dataset.panel = panel
  tintBrowser()
}

function tintBrowser() {
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor
}

// Someone who opened a shared link is here to receive, so Receive comes first.
function setFromLink(fromLink) {
  document.body.classList.toggle('from-link', fromLink)
  $('link-note').hidden = true
  $('receive-title').textContent = fromLink ? t('Someone wants to send you something private') : t('Receive')
}

function show(view) {
  if (view === 'send' || view === 'receive') setFromLink(false)
  document.body.dataset.view = view
  const first = document.body.classList.contains('from-link') ? 'receive' : 'send'
  setPanel(view === 'home' ? first : view)
  if (view !== 'home') $(`${view}-title`).focus({ preventScroll: true })
  window.scrollTo({ top: 0, behavior: 'instant' })
}

// Each part of a status gets its own size: what happened, to what, and details.
function setStatus(view, ...parts) {
  $(`${view}-status`).replaceChildren(...parts.filter(Boolean).flatMap((part, i) => {
    const span = document.createElement('span')
    span.textContent = part
    return i ? [' ', span] : [span]
  }))
}

// waiting, offer, moving, done or failed; CSS does the rest.
function setState(view, state) {
  document.body.dataset.state = state
  $(`${view}-stage`).style.setProperty('--progress', 0)
  tintBrowser()
}

// Fills the screen with the lining, at most once per frame.
function progressReporter(view, total, sentence, name) {
  let done = 0
  let frame = 0
  let timer = 0
  let route
  const speed = $(`${view}-speed`)
  speed.textContent = ''
  const percent = $(`${view}-percent`)
  const draw = () => {
    frame = 0
    const ratio = total ? done / total : 1
    if (document.body.dataset.state !== 'moving') {
      setState(view, 'moving')
      setStatus(view, t(sentence, { name }), total && formatSize(total))
    }
    $(`${view}-stage`).style.setProperty('--progress', ratio)
    percent.textContent = `${Math.floor(ratio * 100)}%`
    percent.setAttribute('aria-valuenow', Math.floor(ratio * 100))
  }
  const measure = () => {
    const rate = meter.add(done, performance.now())
    if (rate === null) return
    const text = `${formatSize(rate)}/s`
    // Only worth saying to those who asked for direct transfers.
    speed.textContent = !directEnabled() ? text : t(route === 'direct' ? '{speed}, directly' : '{speed}, through the relay', { speed: text })
  }
  const meter = speedometer()
  return {
    setRoute(value) { route = value },
    update(value) {
      done = value
      if (!timer) {
        timer = setInterval(measure, 500)
        measure()
      }
      frame ||= requestAnimationFrame(draw)
    },
    stop() {
      cancelAnimationFrame(frame)
      clearInterval(timer)
    }
  }
}

// The code is used up or gone, and so is its QR code.
function hideShare() {
  $('share').hidden = true
  $('code').textContent = ''
  $('qr-image').firstElementChild.removeAttribute('d')
  $('qr').close()
}

function begin(view) {
  waitingLink = null
  cancel = new AbortController()
  keepAwake(true)
  incoming = null
  hideShare()
  for (const id of ['message', 'save', 'copy-message']) $(id).hidden = true
  $(`${view}-back`).textContent = t('Cancel')
  setState(view, 'waiting')
  show(view)
  return cancel.signal
}

function end(view, state, ...status) {
  keepAwake(false)
  cancel = null
  incoming = null
  setState(view, state)
  setStatus(view, ...status)
  $(`${view}-back`).textContent = view === 'send' ? t('Send something else') : t('Receive something else')
}

function fail(view, message) {
  const [, what, advice] = /^(.+?\.)(?: (.+))?$/s.exec(message) || [null, message]
  end(view, 'failed', what, advice)
}

function goHome() {
  keepAwake(false)
  cancel?.abort(new Error('cancelled'))
  incoming?.reject().catch(() => {})
  cancel = null
  incoming = null
  hideShare()
  for (const id of ['message', 'send-status', 'receive-status']) $(id).textContent = ''
  history.replaceState(null, '', location.pathname + location.search)
  forgetServersFromLink()
  show('home')
}

// ---- Send

async function send(name, size, total, start) {
  forgetServersFromLink() // they are for receiving that link, not for our own files
  name = shortName(name)
  const signal = begin('send')
  setStatus('send', t('Getting a code'))
  const progress = progressReporter('send', total, 'Sending {name}', name)

  const { result } = await start(makeClient(), {
    signal,
    onCode(code) {
      if (signal.aborted) return
      $('code').textContent = code
      $('open-qr').hidden = shareLink().length > MAX_LENGTH // very long server addresses
      $('share').hidden = false
      setStatus('send', t('Waiting for the other person'), [name, size].filter(Boolean).join(', '))
    },
    onRoute: progress.setRoute,
    progressFunc(sent) {
      if (signal.aborted) return
      hideShare()
      progress.update(Number(sent))
    }
  })

  progress.stop()
  if (signal.aborted) return
  hideShare()
  if (result.OK) end('send', 'done', t('Sent'), name, size)
  else fail('send', explain(result.Error))
  return result.OK
}

function sendChosenFile(file) {
  return send(file.name, formatSize(file.size), file.size, (client, options) => sendFile(client, file, options))
}

// Choosing a file can take longer than iPhones allow between a tap and asking to
// keep the screen on, so ask before the picker opens.
$('file').addEventListener('click', () => keepAwake(true))
$('file').addEventListener('cancel', () => keepAwake(false))
$('file').addEventListener('change', event => {
  const [file] = event.target.files
  event.target.value = ''
  if (file) sendChosenFile(file)
  else keepAwake(false)
})

$('text-form').addEventListener('submit', async event => {
  event.preventDefault()
  const text = $('text').value
  const sent = await send(t('your message'), '', 0, (client, options) => sendText(client, text, options))
  if (sent) $('text').value = '' // kept after a failure, so it can be sent again
})

const atHome = () => document.body.dataset.view === 'home'
const hasFiles = event => event.dataTransfer?.types.includes('Files')

addEventListener('dragover', event => {
  if (!hasFiles(event)) return
  event.preventDefault() // also stops the browser from opening the file
  document.body.classList.toggle('dragging', atHome())
})
addEventListener('dragleave', event => {
  if (!event.relatedTarget) document.body.classList.remove('dragging')
})
addEventListener('drop', event => {
  if (!hasFiles(event)) return
  event.preventDefault()
  document.body.classList.remove('dragging')
  if (!atHome()) return
  const items = [...event.dataTransfer.items].filter(item => item.kind === 'file')
  if (items.length !== 1 || items[0].webkitGetAsEntry?.()?.isDirectory) {
    begin('send')
    fail('send', t('Drop one file at a time. To send a folder or several files, zip them first.'))
    return
  }
  sendChosenFile(event.dataTransfer.files[0])
})

// ---- Receive

// Accepts a typed code, also one with spaces instead of dashes.
function parseCode(input) {
  let text = input.trim()
  try { text = decodeURIComponent(text) } catch {}
  text = text.toLowerCase().replace(/[\s-]+/g, '-')
  return CODE.test(text) ? text : null
}

$('receive-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (cancel) return
  if ($('code-input').value.includes('#') && openLink($('code-input').value)) return
  const code = parseCode($('code-input').value)
  $('code-input').setAttribute('aria-invalid', !code)
  $('code-error').textContent = code ? '' : t('Codes start with a number, like {example}.', { example: $('code-input').placeholder })
  if (!code) return $('code-input').focus()
  $('code-input').value = ''

  const signal = begin('receive')
  setStatus('receive', t('Connecting to the other person'))
  try {
    const offer = await receive(makeClient(), code, { signal, onRoute: value => { route = value } })
    if (signal.aborted) return
    if (offer.Type === TransferType.TransferText) {
      $('message').textContent = offer.textData
      $('message').hidden = false
      $('copy-message').hidden = false
      end('receive', 'message', t('You got a message'))
      return
    }
    offer.Name = safeName(offer.Name)
    incoming = offer
    setState('receive', 'offer')
    setStatus('receive', t('Someone wants to send you'), shortName(offer.Name), formatSize(offer.TransferBytes))
    $('save').hidden = false
    $('receive-back').textContent = t('Decline')
  } catch (error) {
    if (!signal.aborted) fail('receive', explain(error))
  }
})

// A pasted link starts too. Typing arrives one character at a time and does not.
$('code-input').addEventListener('input', event => {
  if (event.data?.length !== 1 && event.target.value.includes('#')) openLink(event.target.value)
})

$('save').addEventListener('click', async () => {
  const offer = incoming
  const { signal } = cancel
  let target
  try {
    target = await chooseTarget(offer.Name)
  } catch {
    return // the user closed the save dialog; the offer still stands
  }
  if (signal.aborted) return

  incoming = null
  $('save').hidden = true
  $('receive-back').textContent = t('Cancel')
  setState('receive', 'waiting')
  setStatus('receive', t('Connecting to the other person'))
  const progress = progressReporter('receive', offer.TransferBytes, 'Receiving {name}', shortName(offer.Name))

  async function* tracked(chunks) {
    let received = 0
    for await (const chunk of chunks) {
      received += chunk.length
      progress.setRoute(route)
      progress.update(received)
      yield chunk
    }
  }

  try {
    await offer.save(chunks => saveChunks(target, offer.Name, tracked(chunks)))
    progress.stop()
    end('receive', 'done', t('Received'), shortName(offer.Name), formatSize(offer.TransferBytes))
  } catch (error) {
    progress.stop()
    if (signal.aborted) return
    fail('receive', explain(error))
  }
})

// ---- Buttons shared by both sides

function setupCopy(id, getText) {
  const button = $(id)
  let label
  let timer
  button.addEventListener('click', async () => {
    clearTimeout(timer)
    label ??= button.textContent
    try {
      await navigator.clipboard.writeText(getText())
      button.textContent = t('Copied')
    } catch {
      button.textContent = t("Couldn't copy")
    }
    timer = setTimeout(() => { button.textContent = label; label = null }, 2000)
  })
}

const shareLink = () =>
  `${location.origin}${location.pathname}#${encodeURIComponent($('code').textContent)}&${serversForLink()}`

$('open-qr').addEventListener('click', () => {
  const rows = qrCode(shareLink())
  const size = rows.length + 8 // with the light border of four modules
  const dark = rows.flatMap((row, y) => row.map((on, x) => on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))
  $('qr-image').setAttribute('viewBox', `0 0 ${size} ${size}`)
  $('qr-image').setAttribute('shape-rendering', 'crispEdges')
  $('qr-image').firstElementChild.setAttribute('d', dark.join(''))
  $('qr').showModal()
})
setupCopy('copy-code', () => $('code').textContent)
setupCopy('copy-link', shareLink)
setupCopy('copy-message', () => $('message').textContent)
$('send-back').addEventListener('click', goHome)
$('receive-back').addEventListener('click', goHome)
addEventListener('beforeunload', event => { if (cancel) event.preventDefault() })

function showLinkNote() {
  const { mailbox, relay } = currentServers()
  const hosts = [...new Set([mailbox, relay].map(url => new URL(url).host))].join(', ')
  $('link-note').textContent = t("This link uses the sender's own servers: {hosts}. Continue only if you trust the sender.", { hosts })
  $('link-note').hidden = false
}

// Handles a shared link, opened or pasted. It starts receiving by itself, except
// when it names custom servers or this computer: a stranger's link must not make
// this browser connect to an address of their choice without a click.
function openLink(link) {
  const [code, ...rest] = link.slice(link.indexOf('#') + 1).split('&')
  const parsed = parseCode(code)
  if (!parsed) return false
  if (!atHome()) show('home')
  forgetServersFromLink()
  const servers = useServersFromLink(new URLSearchParams(rest.join('&')))
  setFromLink(true)
  setPanel('receive')
  window.scrollTo({ top: 0, behavior: 'instant' })
  $('code-input').value = parsed
  $('code-error').textContent = servers === 'invalid' ? t("This link's servers can't be used here. Ask the sender which servers they use.") : ''
  if (servers === 'ask') showLinkNote()
  $('receive-form').querySelector('button').focus({ preventScroll: true })
  // Only the newest link may start by itself, and only if nothing else has begun.
  const waiting = waitingLink = servers === 'known' ? {} : null
  if (waiting) whenVisible(() => { if (waitingLink === waiting) $('receive-form').requestSubmit() })
  return true
}

// A tab opened in the background must not use the code up before anyone looks.
function whenVisible(action) {
  if (document.visibilityState === 'visible') return action()
  document.addEventListener('visibilitychange', () => whenVisible(action), { once: true })
}

function readLink() {
  if (cancel || !['home', 'privacy'].includes(document.body.dataset.view)) return
  if (location.hash === '#privacy') return show('privacy')
  if (!atHome()) show('home')
  const { hash } = location
  if (hash.length < 2) return
  history.replaceState(null, '', location.pathname + location.search) // a reload must not reuse the code
  openLink(hash)
}
addEventListener('hashchange', readLink)

setupCompletion($('code-input'), $('code-words'), () => WORDS[language()])
setupServers()
// The switch is only there between transfers, so transfer texts need no update.
setupLanguage(() => {
  const noted = !$('link-note').hidden
  setFromLink(document.body.classList.contains('from-link'))
  if (noted) showLinkNote()
  $('code-error').textContent = ''
  refreshServers()
})
readLink()
