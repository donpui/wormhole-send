import { Client, TransferType, receive, sendFile, sendText } from '../src/index.js'
import { chooseTarget, saveChunks } from './save.js'
import { currentServers, setupServers } from './servers.js'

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

function show(view) {
  document.body.dataset.view = view
  if (view !== 'home') $(`${view}-title`).focus({ preventScroll: true })
  window.scrollTo(0, 0)
}

function setSlip(stage, title, detail) {
  stage.querySelector('strong').textContent = title
  stage.querySelector('span').textContent = detail
}

// Moves the slip and updates the status at most once per frame.
function progressReporter(stage, status, total, verb) {
  let done = 0
  let frame = 0
  const draw = () => {
    frame = 0
    const ratio = total ? done / total : 1
    stage.style.setProperty('--progress', ratio)
    status.textContent = ratio < 1
      ? `${verb} ${Math.floor(ratio * 100)}% of ${formatSize(total)}`
      : 'Finishing'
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
  const stage = $(`${view}-stage`)
  stage.hidden = false
  stage.classList.remove('peek')
  stage.style.setProperty('--progress', 0)
  for (const id of ['share', 'message', 'save', 'copy-message']) $(id).hidden = true
  $(`${view}-back`).textContent = 'Cancel'
  show(view)
  return { stage, status: $(`${view}-status`), signal: cancel.signal }
}

function finish(view, message) {
  cancel = null
  incoming = null
  $(`${view}-status`).textContent = message
  $(`${view}-back`).textContent = view === 'send' ? 'Send something else' : 'Receive something else'
}

function goHome() {
  cancel?.abort(new Error('cancelled'))
  incoming?.reject().catch(() => {})
  cancel = null
  incoming = null
  show('home')
}

// ---- Send

async function send(title, detail, total, start) {
  const { stage, status, signal } = begin('send')
  setSlip(stage, title, detail)
  status.textContent = 'Getting a code'
  const progress = progressReporter(stage, status, total, 'Sending')

  const { result } = await start(makeClient(), {
    signal,
    onCode(code) {
      if (signal.aborted) return
      $('code').textContent = code
      $('share').hidden = false
      status.textContent = 'Waiting for the other person'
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
  if (result.OK) {
    stage.style.setProperty('--progress', 1)
    finish('send', `Sent ${title}`)
  } else {
    stage.style.setProperty('--progress', 0)
    finish('send', explain(result.Error))
  }
}

function sendChosenFile(file) {
  return send(file.name, formatSize(file.size), file.size, (client, options) => sendFile(client, file, options))
}

$('file').addEventListener('change', event => {
  const [file] = event.target.files
  event.target.value = ''
  if (file) sendChosenFile(file)
})

$('text-form').addEventListener('submit', event => {
  event.preventDefault()
  const text = $('text').value
  $('text').value = ''
  send('your message', '', 0, (client, options) => sendText(client, text, options))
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
    $('send-stage').hidden = true
    finish('send', 'Drop one file at a time. To send a folder or several files, zip them first.')
    return
  }
  sendChosenFile(event.dataTransfer.files[0])
})

// ---- Receive

// Accepts a typed code, one with spaces, or a whole pasted link.
function parseCode(input) {
  let text = input.trim()
  if (text.includes('#')) text = text.slice(text.indexOf('#') + 1)
  try { text = decodeURIComponent(text) } catch {}
  text = text.toLowerCase().replace(/[\s-]+/g, '-')
  return CODE.test(text) ? text : null
}

$('receive-form').addEventListener('submit', async event => {
  event.preventDefault()
  const code = parseCode($('code-input').value)
  $('code-error').textContent = code ? '' : 'Codes start with a number, like 7-guitar-revenge.'
  if (!code) return $('code-input').focus()
  $('code-input').value = ''

  const { stage, status, signal } = begin('receive')
  setSlip(stage, '', '')
  status.textContent = 'Connecting to the other person'
  try {
    const offer = await receive(makeClient(), code, { signal })
    if (signal.aborted) return
    if (offer.Type === TransferType.TransferText) {
      stage.hidden = true
      $('message').textContent = offer.textData
      $('message').hidden = false
      $('copy-message').hidden = false
      finish('receive', 'You got a message')
      return
    }
    incoming = offer
    setSlip(stage, offer.Name, formatSize(offer.TransferBytes))
    stage.classList.add('peek')
    status.textContent = `${offer.Name}, ${formatSize(offer.TransferBytes)}`
    $('save').hidden = false
    $('receive-back').textContent = 'Decline'
  } catch (error) {
    if (!signal.aborted) finish('receive', explain(error))
  }
})

$('save').addEventListener('click', async () => {
  const offer = incoming
  const { signal } = cancel
  const stage = $('receive-stage')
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
  $('receive-status').textContent = 'Connecting to the other person'
  stage.classList.remove('peek')
  const progress = progressReporter(stage, $('receive-status'), offer.TransferBytes, 'Receiving')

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
    stage.style.setProperty('--progress', 1)
    finish('receive', `Received ${offer.Name}`)
  } catch (error) {
    offer.reject().catch(() => {}) // only matters if saving failed before the transfer began
    progress.stop()
    if (signal.aborted) return
    stage.style.setProperty('--progress', 0)
    finish('receive', explain(error))
  }
})

// ---- Buttons shared by both rooms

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
setupCopy('copy-link', () => `${location.origin}${location.pathname}#${encodeURIComponent($('code').textContent)}`)
setupCopy('copy-message', () => $('message').textContent)
$('send-back').addEventListener('click', goHome)
$('receive-back').addEventListener('click', goHome)
addEventListener('beforeunload', event => { if (cancel) event.preventDefault() })

// A shared link fills in the code but waits for a click, because opening the
// link (or previewing it) must not use the code up.
function readLink() {
  const code = location.hash.length > 1 && parseCode(location.hash)
  if (!code || !atHome()) return
  history.replaceState(null, '', location.pathname + location.search)
  $('code-input').value = code
  $('receive-form').querySelector('button').focus()
  $('receive').scrollIntoView()
}
addEventListener('hashchange', readLink)

setupServers()
readLink()
