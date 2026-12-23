// Which mailbox and relay to use, remembered in this browser.
const KEY = 'wormhole-send-servers'

const PRESETS = {
  'least-authority': {
    name: 'Least Authority',
    mailbox: 'wss://mailbox.mw.leastauthority.com/v1',
    relay: 'wss://relay.mw.leastauthority.com',
    tcp: 'relay.mw.leastauthority.com:4001'
  },
  // The project's own relay only speaks TCP, which browsers can't use. Peers on
  // the `wormhole` command join this relay through the TCP address.
  'magic-wormhole': {
    name: 'Magic Wormhole',
    mailbox: 'wss://relay.magic-wormhole.io/v1',
    relay: 'wss://relay.mw.leastauthority.com',
    tcp: 'relay.mw.leastauthority.com:4001'
  },
  local: {
    name: 'This computer',
    mailbox: 'ws://localhost:4000/v1',
    relay: 'ws://localhost:4002',
    tcp: '127.0.0.1:4001'
  }
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    if (saved?.preset === 'custom' || PRESETS[saved?.preset]) return saved
  } catch {}
  return { preset: 'least-authority' }
}

let selection = load()
let linked = null // servers named by a shared link, used for that transfer only
let showServers = () => {}

export function currentServers() {
  const { preset, custom } = linked || selection
  return PRESETS[preset] || { name: 'Custom', ...custom }
}

// What a shared link needs so the other person ends up on the same servers.
export function serversForLink() {
  const { preset, custom } = linked || selection
  return new URLSearchParams(PRESETS[preset] ? { servers: preset } : { servers: 'custom', ...custom }).toString()
}

// Returns 'known', 'custom', or 'invalid'. A link without servers keeps ours.
export function useServersFromLink(params) {
  const preset = params.get('servers')
  if (!preset) return 'known'
  if (Object.hasOwn(PRESETS, preset)) {
    linked = { preset }
  } else {
    if (preset !== 'custom') return 'invalid'
    const custom = Object.fromEntries(['mailbox', 'relay', 'tcp'].map(field => [field, params.get(field) || '']))
    try { checkCustom(custom) } catch { return 'invalid' }
    linked = { preset, custom }
  }
  showServers()
  return PRESETS[preset] ? 'known' : 'custom'
}

export function forgetServersFromLink() {
  linked = null
  showServers()
}

function checkURL(value, label) {
  let url
  try { url = new URL(value) } catch {}
  if (!url || !/^wss?:$/.test(url.protocol)) throw new Error(`${label} must be an address starting with wss:// or ws://`)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (location.protocol === 'https:' && url.protocol === 'ws:' && !local) {
    throw new Error(`${label} must start with wss:// because this page uses HTTPS`)
  }
}

function checkCustom({ mailbox, relay, tcp }) {
  checkURL(mailbox, 'Mailbox')
  checkURL(relay, 'Transit relay')
  if (tcp && !/^[^\s/]+:\d+$/.test(tcp)) throw new Error('Relay TCP address must look like host:port')
}

export function setupServers() {
  const $ = id => document.getElementById(id)
  const form = $('servers-form')
  showServers = () => {
    const { name, mailbox, relay } = currentServers()
    for (const element of document.querySelectorAll('.server-name')) element.textContent = name
    $('mailbox-host').textContent = new URL(mailbox).host
    $('relay-host').textContent = new URL(relay).host
  }
  const syncCustom = () => { $('custom').disabled = form.elements.preset.value !== 'custom' }

  $('open-servers').addEventListener('click', () => {
    const { preset, custom } = linked || selection
    form.elements.preset.value = preset
    for (const field of ['mailbox', 'relay', 'tcp']) form.elements[field].value = (custom || selection.custom)?.[field] || ''
    $('servers-error').textContent = ''
    syncCustom()
    $('servers').showModal()
  })
  $('close-servers').addEventListener('click', () => $('servers').close())
  form.addEventListener('change', syncCustom)
  form.addEventListener('submit', event => {
    const next = { ...selection, preset: form.elements.preset.value }
    if (next.preset === 'custom') {
      const value = field => form.elements[field].value.trim()
      next.custom = { mailbox: value('mailbox'), relay: value('relay'), tcp: value('tcp') }
      try {
        checkCustom(next.custom)
      } catch (error) {
        event.preventDefault()
        $('servers-error').textContent = error.message
        return
      }
    }
    selection = next
    linked = null
    try { localStorage.setItem(KEY, JSON.stringify(selection)) } catch {}
    showServers()
  })
  showServers()
}
