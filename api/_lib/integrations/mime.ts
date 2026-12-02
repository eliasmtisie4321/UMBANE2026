import type { OutgoingAttachment } from './types.js'

function randomHex(length: number): string {
  const bytes = new Uint8Array(length)
  const webCrypto = (globalThis as unknown as {
    crypto?: { getRandomValues<T extends Uint8Array>(array: T): T }
  }).crypto
  if (webCrypto) {
    webCrypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** A header value with only plain ASCII left as is; anything else is UTF-8 encoded (RFC 2047). */
export function encodeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ')
  return /^[\x20-\x7e]*$/.test(clean)
    ? clean
    : `=?UTF-8?B?${base64Utf8(clean)}?=`
}

/** "Name <address>", with the name quoted or encoded; header injection is impossible. */
export function mailbox(address: string, name?: string | null): string {
  const addr = address.replace(/[\r\n<>]/g, '')
  if (!name) return addr
  const n = name.replace(/[\r\n"<>]/g, '').trim()
  if (!n) return addr
  return /^[\x20-\x7e]*$/.test(n) ? `"${n}" <${addr}>` : `${encodeHeader(n)} <${addr}>`
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64(bytes: Uint8Array): string {
  let output = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    output += BASE64[a >> 2]
    output += BASE64[((a & 3) << 4) | (b === undefined ? 0 : b >> 4)]
    output += b === undefined ? '=' : BASE64[((b & 15) << 2) | (c === undefined ? 0 : c >> 6)]
    output += c === undefined ? '=' : BASE64[c & 63]
  }
  return output
}

function base64Utf8(value: string): string {
  const encoded = encodeURIComponent(value)
  const bytes: number[] = []
  for (let i = 0; i < encoded.length; i += 1) {
    if (encoded[i] === '%') {
      bytes.push(Number.parseInt(encoded.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      bytes.push(encoded.charCodeAt(i))
    }
  }
  return base64(Uint8Array.from(bytes))
}

const wrap = (b64: string) => b64.replace(/.{1,76}/g, '$&\r\n').trimEnd()

export interface MimeEmail {
  from: string
  to: string
  replyTo?: string | null
  subject: string
  text: string
  html: string
  attachments: OutgoingAttachment[]
  messageId: string
}

/** A complete email (RFC 5322 with MIME), as Gmail's API takes it. */
export function buildMime(e: MimeEmail, boundarySeed = randomHex(12)): string {
  const mixed = `mixed_${boundarySeed}`
  const alt = `alt_${boundarySeed}`
  const lines = [
    `From: ${e.from}`,
    `To: ${e.to}`,
    ...(e.replyTo ? [`Reply-To: ${e.replyTo}`] : []),
    `Subject: ${encodeHeader(e.subject)}`,
    `Message-ID: ${e.messageId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
    '',
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    `--${alt}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(base64Utf8(e.text)),
    `--${alt}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(base64Utf8(e.html)),
    `--${alt}--`,
  ]
  for (const a of e.attachments) {
    const name = encodeHeader(a.filename.replace(/["\r\n]/g, ''))
    lines.push(
      `--${mixed}`,
      `Content-Type: ${a.contentType}; name="${name}"`,
      `Content-Disposition: attachment; filename="${name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrap(a.content),
    )
  }
  lines.push(`--${mixed}--`, '')
  return lines.join('\r\n')
}
