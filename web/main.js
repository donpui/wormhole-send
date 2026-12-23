import { Client, TransferType, receive, sendFile, sendText } from '../src/index.js'
import { chooseTarget, saveChunks } from './save.js'
import { currentServers, forgetServersFromLink, serversForLink, setupServers, useServersFromLink } from './servers.js'

const $ = id => document.getElementById(id)
const CODE = /^\d+(-[\p{L}\p{N}]+)+$/u

let cancel = null // AbortController of the running transfer
let incoming = null // file offer waiting for a decision

function makeClient() {
  const { mailbox, relay, tcp } = currentServers()
  return new Client({ rendezvousURL: mailbox, transitRelayURL: relay, transitRelayAddress: tcp })
}

function formatSize(bytes) {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB']
  let unit = 0
  while (bytes >= 1000 && unit < units.length - 1) { bytes /= 1000; unit++ }
  return `${unit && bytes < 10 ? bytes.toFixed(1) : Math.round(bytes)} ${units[unit]}`
}

function explain(error) {
  const message = error?.message || String(error)
  if (/decrypt message failed/.test(message)) return "The code didn't match. Each code works once, so start again with a new one."
  if (/crowded/.test(message)) return 'This code was already used. Ask for a new one.'
  if (/transfer rejected/.test(message)) return 'The other person declined the file.'
  if (/transfer cancelled/.test(message)) return 'The other person cancelled.'
  if (/mailbox connection|rendezvous connection|connection timeout/.test(message)) {
    return "Can't reach the server. It may be limiting connections, so wait a minute and try again."
  }
  if (/timeout waiting for the peer/.test(message)) return "Couldn't connect to the other person. Check that you both use the same servers."
  if (/transit relay/.test(message)) return 'The connection dropped before the file was complete. Start again with a new code.'
  if (/only text and single files/.test(message)) return 'The other person is sending a folder, which this page can’t receive. Ask them to zip it.'
  if (error?.name === 'NotReadableError' || /size changed/.test(message)) return "The file changed or can't be read. Choose it again."
  return `Something went wrong: ${message.replace(/^TransferError: /, '')}`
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
  $('receive-title').textContent = fromLink ? 'Someone wants to send you something private' : 'Receive'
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
function progressReporter(view, total, verb, name) {
  let done = 0
  let frame = 0
  const percent = $(`${view}-percent`)
  const draw = () => {
    frame = 0
    const ratio = total ? done / total : 1
    if (document.body.dataset.state !== 'moving') {
      setState(view, 'moving')
      setStatus(view, `${verb} ${name}`, total && formatSize(total))
    }
    $(`${view}-stage`).style.setProperty('--progress', ratio)
    percent.textContent = `${Math.floor(ratio * 100)}%`
    percent.setAttribute('aria-valuenow', Math.floor(ratio * 100))
  }
  return {
    update(value) {
      done = value
      frame ||= requestAnimationFrame(draw)
    },
    stop: () => cancelAnimationFrame(frame)
  }
}

function begin(view) {
  cancel = new AbortController()
  incoming = null
  for (const id of ['share', 'message', 'save', 'copy-message']) $(id).hidden = true
  $(`${view}-back`).textContent = 'Cancel'
  setState(view, 'waiting')
  show(view)
  return cancel.signal
}

function end(view, state, ...status) {
  cancel = null
  incoming = null
  setState(view, state)
  setStatus(view, ...status)
  $(`${view}-back`).textContent = view === 'send' ? 'Send something else' : 'Receive something else'
}

function fail(view, message) {
  const [, what, advice] = /^(.+?\.)(?: (.+))?$/s.exec(message) || [null, message]
  end(view, 'failed', what, advice)
}

function goHome() {
  cancel?.abort(new Error('cancelled'))
  incoming?.reject().catch(() => {})
  cancel = null
  incoming = null
  history.replaceState(null, '', location.pathname + location.search)
  forgetServersFromLink()
  show('home')
}

// ---- Send

async function send(name, size, total, start) {
  const signal = begin('send')
  setStatus('send', 'Getting a code')
  const progress = progressReporter('send', total, 'Sending', name)

  const { result } = await start(makeClient(), {
    signal,
    onCode(code) {
      if (signal.aborted) return
      $('code').textContent = code
      $('share').hidden = false
      setStatus('send', 'Waiting for the other person', [name, size].filter(Boolean).join(', '))
    },
    progressFunc(sent) {
      if (signal.aborted) return
      $('share').hidden = true
      progress.update(Number(sent))
    }
  })

  progress.stop()
  if (signal.aborted) return
  $('share').hidden = true
  if (result.OK) end('send', 'done', 'Sent', name, size)
  else fail('send', explain(result.Error))
  return result.OK
}

function sendChosenFile(file) {
  return send(file.name, formatSize(file.size), file.size, (client, options) => sendFile(client, file, options))
}

$('file').addEventListener('change', event => {
  const [file] = event.target.files
  event.target.value = ''
  if (file) sendChosenFile(file)
})

$('text-form').addEventListener('submit', async event => {
  event.preventDefault()
  const text = $('text').value
  const sent = await send('your message', '', 0, (client, options) => sendText(client, text, options))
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
    fail('send', 'Drop one file at a time. To send a folder or several files, zip them first.')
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
  $('code-error').textContent = code ? '' : 'Codes start with a number, like 7-guitar-revenge.'
  if (!code) return $('code-input').focus()
  $('code-input').value = ''

  const signal = begin('receive')
  setStatus('receive', 'Connecting to the other person')
  try {
    const offer = await receive(makeClient(), code, { signal })
    if (signal.aborted) return
    if (offer.Type === TransferType.TransferText) {
      $('message').textContent = offer.textData
      $('message').hidden = false
      $('copy-message').hidden = false
      end('receive', 'message', 'You got a message')
      return
    }
    incoming = offer
    setState('receive', 'offer')
    setStatus('receive', 'Someone wants to send you', offer.Name, formatSize(offer.TransferBytes))
    $('save').hidden = false
    $('receive-back').textContent = 'Decline'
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
  $('receive-back').textContent = 'Cancel'
  setState('receive', 'waiting')
  setStatus('receive', 'Connecting to the other person')
  const progress = progressReporter('receive', offer.TransferBytes, 'Receiving', offer.Name)

  async function* tracked() {
    let received = 0
    for await (const chunk of offer.chunks()) {
      received += chunk.length
      progress.update(received)
      yield chunk
    }
  }

  try {
    await saveChunks(target, offer.Name, tracked())
    progress.stop()
    end('receive', 'done', 'Received', offer.Name, formatSize(offer.TransferBytes))
  } catch (error) {
    offer.reject().catch(() => {}) // only matters if saving failed before the transfer began
    progress.stop()
    if (signal.aborted) return
    fail('receive', explain(error))
  }
})

// ---- Buttons shared by both sides

function setupCopy(id, getText) {
  const button = $(id)
  const label = button.textContent
  let timer
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(getText())
      button.textContent = 'Copied'
    } catch {
      button.textContent = "Couldn't copy"
    }
    clearTimeout(timer)
    timer = setTimeout(() => { button.textContent = label }, 2000)
  })
}

setupCopy('copy-code', () => $('code').textContent)
setupCopy('copy-link', () => `${location.origin}${location.pathname}#${encodeURIComponent($('code').textContent)}&${serversForLink()}`)
setupCopy('copy-message', () => $('message').textContent)
$('send-back').addEventListener('click', goHome)
$('receive-back').addEventListener('click', goHome)
addEventListener('beforeunload', event => { if (cancel) event.preventDefault() })

// Handles a shared link, opened or pasted. It starts receiving by itself, except
// when it names custom servers: a stranger's link must not make this browser
// connect to an address of their choice without a click.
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
  $('code-error').textContent = servers === 'invalid' ? "This link's servers can't be used here. Ask the sender which servers they use." : ''
  if (servers === 'custom') {
    const { mailbox, relay } = currentServers()
    const hosts = [...new Set([mailbox, relay].map(url => new URL(url).host))].join(' and ')
    $('link-note').textContent = `This link uses the sender's own servers: ${hosts}. Continue only if you trust the sender.`
    $('link-note').hidden = false
  }
  $('receive-form').querySelector('button').focus({ preventScroll: true })
  if (servers === 'known') whenVisible(() => $('receive-form').requestSubmit())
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

setupServers()
readLink()
