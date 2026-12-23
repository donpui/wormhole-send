// Which mailbox and relay to use, remembered in this browser.
const KEY = 'wormhole-pass-servers'

const PRESETS = {
  public: {
    name: 'Least Authority',
    mailbox: 'wss://mailbox.mw.leastauthority.com/v1',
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
  return { preset: 'public' }
}

let selection = load()

export function currentServers() {
  return PRESETS[selection.preset] || { name: 'Custom', ...selection.custom }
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

export function setupServers() {
  const $ = id => document.getElementById(id)
  const form = $('servers-form')
  const showName = () => { $('server-name').textContent = currentServers().name }
  const syncCustom = () => { $('custom').disabled = form.elements.preset.value !== 'custom' }

  $('open-servers').addEventListener('click', () => {
    form.elements.preset.value = selection.preset
    for (const field of ['mailbox', 'relay', 'tcp']) form.elements[field].value = selection.custom?.[field] || ''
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
        checkURL(next.custom.mailbox, 'Mailbox')
        checkURL(next.custom.relay, 'Transit relay')
        if (next.custom.tcp && !/^[^\s/]+:\d+$/.test(next.custom.tcp)) throw new Error('Relay TCP address must look like host:port')
      } catch (error) {
        event.preventDefault()
        $('servers-error').textContent = error.message
        return
      }
    }
    selection = next
    try { localStorage.setItem(KEY, JSON.stringify(selection)) } catch {}
    showName()
  })
  showName()
}
