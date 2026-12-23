#!/usr/bin/env bun
import { openAsBlob } from 'node:fs'
import { open, stat, unlink } from 'node:fs/promises'
import { basename } from 'node:path'
import { stdin, stdout } from 'node:process'
import { createInterface } from 'node:readline/promises'
import { Client, receive, sendFile, sendText, TransferType } from './index.js'

function usage() {
  return `Usage:
  wormhole-send send-text [--code CODE] [--relay URL] [--appid ID] [--debug] [MESSAGE]
  wormhole-send send-file [--code CODE] --transit-relay URL [options] PATH
  wormhole-send receive CODE [--transit-relay URL] [--output PATH] [--accept-file] [options]

Options:
  --relay URL                    mailbox server WebSocket URL
  --transit-relay URL            transit relay WebSocket URL (needed for files)
  --transit-relay-tcp HOST:PORT  TCP address of the same relay, advertised to
                                 peers that cannot use WebSocket (Python CLI)
  --output PATH                  where to save a received file
  --accept-file                  save a received file without asking
  --appid ID, --debug

If MESSAGE is omitted, send-text reads it from stdin. The default appid is
compatible with the Python magic-wormhole file/text CLI.`
}

const VALUE_OPTIONS = new Set([
  '--relay', '--appid', '--code', '--transit-relay', '--transit-relay-tcp', '--output'
])

function parseArguments(argv) {
  const positionals = []
  const options = {}

  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]
    if (argument === '--help' || argument === '-h') options.help = true
    else if (argument === '--debug') options.debug = true
    else if (argument === '--accept-file') options['accept-file'] = true
    else if (VALUE_OPTIONS.has(argument.split('=')[0])) {
      const [name] = argument.split('=')
      const value = argument === name ? argv[++index] : argument.slice(name.length + 1)
      if (!value) throw new Error(`${name} requires a value`)
      options[name.slice(2)] = value
    } else if (argument.startsWith('-')) {
      throw new Error(`unknown option: ${argument}`)
    } else {
      positionals.push(argument)
    }
  }

  return { positionals, options }
}

async function readStdin() {
  const chunks = []
  for await (const chunk of stdin) chunks.push(chunk)
  return Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString('utf8')
}

function makeClient(options) {
  return new Client({
    appID: options.appid,
    rendezvousURL: options.relay,
    transitRelayURL: options['transit-relay'],
    transitRelayAddress: options['transit-relay-tcp']
  })
}

async function confirmFile(name, size) {
  if (!stdin.isTTY) return false
  const prompt = createInterface({ input: stdin, output: stdout })
  try {
    return /^y(es)?$/i.test((await prompt.question(`Receive file ${name} (${size} bytes)? [y/N] `)).trim())
  } finally {
    prompt.close()
  }
}

async function saveFile(incoming, options) {
  // The name is chosen by the sender: never let it select a directory.
  const name = basename(incoming.Name.replaceAll('\\', '/'))
  const output = options.output || name
  // JSON quoting keeps control characters in the name out of the terminal.
  const shown = JSON.stringify(output)

  if (!output || output === '.' || output === '..' || output.includes('\0')) {
    await incoming.reject()
    throw new Error('the offered file name is unusable; choose one with --output')
  }
  if (!options['accept-file'] && !await confirmFile(shown, incoming.TransferBytes)) {
    await incoming.reject()
    throw new Error('file rejected (use --accept-file to accept without a prompt)')
  }

  let handle
  try {
    handle = await open(output, 'wx') // never overwrite an existing file
  } catch (error) {
    await incoming.reject()
    throw error
  }
  try {
    await incoming.save(async chunks => {
      for await (const chunk of chunks) await handle.writeFile(chunk)
      await handle.close()
    })
  } catch (error) {
    await handle.close().catch(() => {})
    await unlink(output)
    throw error
  }
  stdout.write(`File saved: ${shown}\n`)
}

async function run() {
  const command = process.argv[2]
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    stdout.write(`${usage()}\n`)
    return
  }

  const { positionals, options } = parseArguments(process.argv.slice(3))
  if (options.debug) process.env.WORMHOLE_DEBUG = '1'

  if (options.help) {
    stdout.write(`${usage()}\n`)
    return
  }

  const client = makeClient(options)

  if (command === 'send-text') {
    const message = positionals.length ? positionals.join(' ') : await readStdin()
    const { result } = await sendText(client, message, {
      code: options.code,
      onCode: code => stdout.write(`Wormhole code: ${code}\n`)
    })
    if (!result.OK) throw result.Error
    stdout.write('Text sent.\n')
    return
  }

  if (command === 'send-file') {
    if (positionals.length !== 1) throw new Error('send-file requires exactly one path')
    if (!(await stat(positionals[0])).isFile()) throw new Error('send-file can only send a single file')
    const { result } = await sendFile(client, await openAsBlob(positionals[0]), {
      name: basename(positionals[0]),
      code: options.code,
      onCode: code => stdout.write(`Wormhole code: ${code}\n`)
    })
    if (!result.OK) throw result.Error
    stdout.write('File sent.\n')
    return
  }

  if (command === 'receive') {
    const code = positionals[0]
    if (!code) throw new Error('receive requires a wormhole code')
    if (positionals.length > 1) throw new Error('receive accepts exactly one wormhole code')

    const incoming = await receive(client, code)
    if (incoming.Type === TransferType.TransferFile) {
      await saveFile(incoming, options)
      return
    }

    const buffer = Buffer.alloc(64 * 1024)
    while (true) {
      const count = incoming.read(buffer)
      if (!count) break
      stdout.write(buffer.subarray(0, count))
    }
    stdout.write('\n')
    return
  }

  throw new Error(`unknown command: ${command}`)
}

run().catch(error => {
  process.stderr.write(`wormhole-send: ${error?.message || error}\n`)
  process.exitCode = 1
})
