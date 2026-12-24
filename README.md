# Wormhole Send

Send a file or a message to someone else, encrypted end to end, from a single
web page. It speaks the Magic Wormhole v1 protocol, so it also works with the
Python `wormhole` command. Everything runs in the browser; there is no backend
beyond a mailbox and a relay server that only see encrypted data.

## Web app

```sh
bun install
bun run dev      # development server
bun run build    # static site in dist/
```

The "Servers" button at the top of the page switches between Least Authority's public
servers (the default), Magic Wormhole's public mailbox, servers on this computer (`docker compose up -d`), and
custom addresses. Both people must use the same servers;
a copied link includes the choice. Opening a link starts receiving, except when
it names custom servers.

The page is in English and Lithuanian. It starts in the browser's language, and
EN | LT at the top changes it. New codes use words of the same language;
Lithuanian ones have no special letters. All texts are in `web/language.js`.
The Receive field completes words as they are
typed, from both lists and from the one the `wormhole` command uses.

The sender can also show the link as a QR code for a phone to scan. `web/qr.js`
makes it on the device.

The Magic Wormhole option works with the Python `wormhole` command and its
default settings. That project's file relay only speaks TCP, so files pass
through Least Authority's relay, which both browsers and the command can reach.

Files normally pass through the relay. Under Servers, "Send files directly when
possible" lets browsers connect to each other over WebRTC, but only if both
people turn it on. That can be much faster, above all on the same network. Each
person can then see the other's IP address, and so can the STUN server
(`stun.cloudflare.com`) that finds it. Addresses are exchanged only after the
receiver accepts the file. The setting is off by default, stays on the device,
and is not part of shared links. The relay takes over if there is no direct
connection within six seconds. Peers using the `wormhole` command always use the relay.

During a transfer the page keeps the screen on, so a phone doesn't lock itself
and drop the connection. This needs HTTPS and a browser with the Screen Wake Lock
API. It can't help when the user locks the phone or switches to another app.

### Deployment

The app lives at <https://send.boringapp.lt>, on GitHub Pages.
`.github/workflows/pages.yml` tests and builds every pull request, and deploys
every push to `main`. The domain is set under Settings > Pages and its DNS
record is a CNAME to `donpui.github.io`. If Pages is ever turned off, delete that
DNS record too, or someone else could claim the address. The address also appears
in `web/index.html`, `web/public/robots.txt`, and `web/public/sitemap.xml`.

Pages are served over HTTPS, so custom servers need `wss://` addresses. Browsers
may block or ask about connecting from there to servers on this computer; use
`bun run dev` for those.

GitHub Pages can't send security headers. The build adds a Content Security
Policy to the page instead, and the page refuses to run inside a frame.

## Current status

- Mailbox allocation/claim/open/add/release/close works with v1 servers.
- The deployed symmetric Magic Wormhole SPAKE2 profile is provided by
  `web-spake2-js` and is pinned to the tested commit.
- Version and numeric application messages use compatible HKDF-SHA256 and
  NaCl Secretbox framing.
- Text send and receive interoperate in both directions with Python
  `magic-wormhole` 0.24.0.
- The library modules use only APIs shared by browsers and Node 22+: hashing and
  HKDF come from `@noble/hashes`, randomness from `crypto.getRandomValues`, and
  the mailbox connection from the native `WebSocket`.
- Single files can be sent and received through a WebSocket Transit relay, also
  with Python peers. Directories and direct TCP connections are not
  implemented; two browsers can connect directly over WebRTC.

This is not production-ready cryptographic software. `web-spake2-js` has not
had a formal security audit, and its Ed25519 arithmetic is not constant-time.
See `bun audit` before using it with sensitive data.

## Command line

Install dependencies and start the local Mailbox and Transit Relay services:

```sh
bun install
docker compose up -d
```

Receive text:

```sh
bun src/cli.js receive 7-example-code --relay ws://127.0.0.1:4000/v1
```

Send text from another terminal:

```sh
bun src/cli.js send-text --code 7-example-code \
  --relay ws://127.0.0.1:4000/v1 "hello"
```

Omit `--code` to allocate a nameplate and generate a code. The CLI prints the
code before it waits for the recipient. Run `bun src/cli.js --help` for all
options.

The default AppID is `lothar.com/wormhole/text-or-file-xfer`, matching the
Python file/text CLI. For example, a Python receiver can use:

```sh
wormhole --relay-url ws://127.0.0.1:4000/v1 receive --only-text 7-example-code
```

Send and receive a file. Both peers must use the same relay;
`--transit-relay-tcp` advertises its TCP port to peers without WebSocket support:

```sh
bun src/cli.js send-file --relay ws://127.0.0.1:4000/v1 \
  --transit-relay ws://127.0.0.1:4002 --transit-relay-tcp 127.0.0.1:4001 photo.jpg

bun src/cli.js receive 7-example-code --relay ws://127.0.0.1:4000/v1 \
  --transit-relay ws://127.0.0.1:4002 --transit-relay-tcp 127.0.0.1:4001

wormhole --relay-url ws://127.0.0.1:4000/v1 \
  --transit-helper tcp:127.0.0.1:4001 receive 7-example-code
```

## Library

```js
import { Client, receive, sendFile, TransferType } from 'wormhole-send'

const client = new Client({
  rendezvousURL: 'ws://127.0.0.1:4000/v1',
  transitRelayURL: 'ws://127.0.0.1:4002',
  transitRelayAddress: '127.0.0.1:4001', // same relay over TCP, for Python peers
  // Optional, browsers only: allows direct connections, which reveal IP addresses.
  createPeerConnection: () => new RTCPeerConnection({ iceServers: [] })
})

// `file` is a File from an <input>, or a Blob with options.name.
const { result } = await sendFile(client, file, {
  onCode: code => showCode(code),
  progressFunc: (sent, total) => showProgress(sent, total) // BigInt values
})
if (!result.OK) throw result.Error

const incoming = await receive(client, code)
if (incoming.Type === TransferType.TransferFile) {
  // Ask the user about incoming.Name and incoming.TransferBytes first, then
  // save it, or call incoming.reject(). The sender hears that the file arrived
  // once this function is done, so finish storing it here.
  await incoming.save(async chunks => {
    for await (const chunk of chunks) await writable.write(chunk)
    await writable.close()
  })
}
```

`incoming.Name` is chosen by the sender; do not use it as a path. A page served
over HTTPS needs `wss://` URLs for both servers.

## Tests

```sh
bun run test
```

The tests run text and file transfers between two clients through in-process
mailbox and relay servers, including rejected, corrupted, and truncated files.

## Handshake and mailbox limits

Prefer automatically generated codes. Custom codes require 1–40 decimal
digits followed by one or more nonempty, hyphen-separated words made of
letters or numbers. The nameplate is public. Choose fresh random words
for every transfer.

The optional Client callback `verifierOk(hex)` may be synchronous or async.
Only an explicit `true` approves the transfer. The Client option
`handshakeTimeout` defaults to 300000 milliseconds, starting when the other
side's PAKE message arrives and covering version confirmation and the optional
callback. Waiting for the other person to enter the code has no time limit.
File acceptance and transit happen after that deadline is cleared.

The mailbox allows 128 incoming frames, with up to 4,194,304 UTF-16 code
units per frame and 16,777,216 per session including echoes and controls.
The unread queue and out-of-order buffer each allow 16 messages. Large text
counts after JSON and hex encoding. Send larger content as a file.
