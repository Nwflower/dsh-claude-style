/**
 * Streaming `multipart/form-data` reader for uploads too large to hold in memory.
 *
 * The platform's own reader (`Response.formData`) buffers the whole body, and a
 * host module ships no runtime dependency (D36), so the framing is read here. It
 * accepts what `FormData` serializes: a leading delimiter, one `form-data`
 * disposition per part, and CRLF line ends. Any other framing is refused.
 */

import { MIMEType } from 'node:util'

const CRLF = Buffer.from('\r\n')
const HEADERS_END = Buffer.from('\r\n\r\n')
const CLOSING = Buffer.from('--')
/** Largest header block of one part; a browser writes a field name, a file name and a type. */
const HEADERS_MAX = 16 * 1024
const DISPOSITION = /^content-disposition: *form-data; *name="([^"]*)"(; *filename="[^"]*")? *$/im

/** Where one part's bytes go. A throw from either member ends the parse with that error. */
export interface MultipartSink {
  write(bytes: Buffer): void | Promise<void>
  end(): void | Promise<void>
}

/** The boundary a request's content type declares, or null when it is not a form upload. */
export function multipartBoundary(contentType: string | undefined): string | null {
  if (!contentType) return null
  try {
    const type = new MIMEType(contentType)
    const boundary = type.params.get('boundary')
    if (type.essence !== 'multipart/form-data' || !boundary || boundary.length > 70) return null
    return boundary
  } catch {
    // Invalid media types receive the same refusal as a missing boundary.
    return null
  }
}

/** The characters `FormData` escapes inside a quoted name. */
function unescapeName(value: string): string {
  return value.replace(/%0a/gi, '\n').replace(/%0d/gi, '\r').replace(/%22/g, '"')
}

/**
 * Parse one body from the chunks handed to `write`, opening a sink per part.
 *
 * Between chunks it keeps an unfinished header block or, inside a part, the few
 * bytes that could begin the next delimiter; everything else has gone to a sink.
 *
 * @param boundary - the boundary from `multipartBoundary`.
 * @param open - answers the sink of one part; `file` tells an upload from a plain field.
 */
export function createMultipartParser(boundary: string, open: (name: string, file: boolean) => MultipartSink | Promise<MultipartSink>) {
  const delimiter = Buffer.from(`\r\n--${boundary}`)
  // The first delimiter has no line end of its own; supplying one lets every delimiter match alike.
  let held: Buffer = CRLF
  let sink: MultipartSink | null = null
  let state: 'start' | 'delimited' | 'headers' | 'body' | 'closed' = 'start'

  const malformed = () => new Error('Malformed multipart body')

  /** Consume what `held` settles; false when the state needs more bytes. */
  async function step(): Promise<boolean> {
    if (state === 'start') {
      if (held.length < delimiter.length) return false
      if (!held.subarray(0, delimiter.length).equals(delimiter)) throw malformed()
      held = held.subarray(delimiter.length)
      state = 'delimited'
      return true
    }
    if (state === 'delimited') {
      if (held.length < 2) return false
      const mark = held.subarray(0, 2)
      if (mark.equals(CLOSING)) state = 'closed'
      else if (mark.equals(CRLF)) state = 'headers'
      else throw malformed()
      held = held.subarray(2)
      return true
    }
    if (state === 'headers') {
      const end = held.indexOf(HEADERS_END)
      if (end > HEADERS_MAX || (end === -1 && held.length >= HEADERS_MAX + HEADERS_END.length)) throw malformed()
      if (end === -1) return false
      const match = DISPOSITION.exec(held.toString('utf8', 0, end).replaceAll('\r\n', '\n'))
      if (match === null) throw malformed()
      sink = await open(unescapeName(match[1]), match[2] !== undefined)
      held = held.subarray(end + HEADERS_END.length)
      state = 'body'
      return true
    }
    if (state === 'body') {
      // A delimiter prefix in binary data is payload unless a valid suffix follows.
      let end = held.indexOf(delimiter)
      while (end !== -1) {
        const mark = held.subarray(end + delimiter.length, end + delimiter.length + 2)
        if (mark.length < 2 || mark.equals(CLOSING) || mark.equals(CRLF)) break
        end = held.indexOf(delimiter, end + 1)
      }
      // Most chunks contain no partial delimiter. Pass them through without copying.
      let settled = end
      if (end === -1) {
        settled = held.length
        const from = Math.max(0, held.length - delimiter.length + 1)
        const tail = held.indexOf(13, from)
        if (tail !== -1) settled = tail
      }
      if (settled > 0) {
        await sink?.write(held.subarray(0, settled))
        held = held.subarray(settled)
      }
      if (end === -1 || held.length < delimiter.length + 2) return false
      await sink?.end()
      sink = null
      held = held.subarray(delimiter.length)
      state = 'delimited'
      return true
    }
    // Bytes after the closing delimiter carry no part.
    held = held.subarray(held.length)
    return false
  }

  return {
    async write(chunk: Buffer): Promise<void> {
      held = held.length === 0 ? chunk : Buffer.concat([held, chunk])
      while (await step());
    },
    /** Refuse a body that stopped before its closing delimiter. */
    end(): void {
      if (state !== 'closed') throw malformed()
    },
  }
}
