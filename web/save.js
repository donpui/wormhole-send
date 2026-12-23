// Saves a stream of chunks. Where the browser allows it the file goes straight to
// disk; elsewhere it is collected in Blobs and then downloaded.
const BATCH = 1024 * 1024

async function inBatches(chunks, write) {
  let batch = []
  let size = 0
  for await (const chunk of chunks) {
    batch.push(chunk)
    size += chunk.length
    if (size >= BATCH) {
      await write(new Blob(batch))
      batch = []
      size = 0
    }
  }
  if (size) await write(new Blob(batch))
}

// The sender picks the name. Without this, invisible characters that reverse text
// could make a program look like a document.
export function safeName(name) {
  return name
    .replace(/[\p{Cc}\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu, '')
    .replace(/[/\\:]/g, '_')
    .trim() || 'file'
}

// Shortens the middle, so the end that tells the file type is always in view.
export function shortName(name) {
  const letters = [...name]
  return letters.length > 48 ? `${letters.slice(0, 27).join('')}…${letters.slice(-20).join('')}` : name
}

// Must run directly in a click handler. Throws AbortError if the user backs out.
export async function chooseTarget(name) {
  if (!window.showSaveFilePicker) return null
  try {
    return await window.showSaveFilePicker({ suggestedName: name })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    return null // for example a name the picker refuses: download instead
  }
}

export async function saveChunks(target, name, chunks) {
  if (target) {
    const writable = await target.createWritable()
    try {
      await inBatches(chunks, blob => writable.write(blob))
      await writable.close()
    } catch (error) {
      await writable.abort().catch(() => {})
      throw error
    }
    return
  }

  const parts = []
  await inBatches(chunks, blob => { parts.push(blob) })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
