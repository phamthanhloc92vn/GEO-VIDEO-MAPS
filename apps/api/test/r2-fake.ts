import { createHash } from 'node:crypto';

interface Stored {
  bytes: Uint8Array;
  contentType: string | undefined;
  etag: string;
}

async function toBytes(value: unknown): Promise<Uint8Array> {
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value && typeof (value as ReadableStream).getReader === 'function') {
    const reader = (value as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      chunks.push(chunk);
    }
    return new Uint8Array(Buffer.concat(chunks));
  }
  throw new Error('unsupported R2 value');
}

/** In-memory R2Bucket: put / get (with range) / head / delete — the calls the API makes. */
export class FakeR2 {
  readonly objects = new Map<string, Stored>();
  calls: string[] = [];

  async put(key: string, value: unknown, options?: { httpMetadata?: { contentType?: string } }) {
    this.calls.push(`put ${key}`);
    const bytes = await toBytes(value);
    const etag = createHash('md5').update(bytes).digest('hex');
    this.objects.set(key, { bytes, contentType: options?.httpMetadata?.contentType, etag });
    return { key, size: bytes.byteLength, etag, httpEtag: `"${etag}"` };
  }

  async head(key: string) {
    const o = this.objects.get(key);
    return o ? { key, size: o.bytes.byteLength, etag: o.etag, httpEtag: `"${o.etag}"` } : null;
  }

  async get(key: string, options?: { range?: { offset: number; length: number } }) {
    this.calls.push(
      `get ${key}${options?.range ? ` ${options.range.offset}+${options.range.length}` : ''}`,
    );
    const o = this.objects.get(key);
    if (!o) return null;
    const slice = options?.range
      ? o.bytes.slice(options.range.offset, options.range.offset + options.range.length)
      : o.bytes;
    return {
      key,
      size: o.bytes.byteLength,
      etag: o.etag,
      httpEtag: `"${o.etag}"`,
      body: new Response(slice).body,
      httpMetadata: { contentType: o.contentType },
    };
  }

  async delete(key: string) {
    this.calls.push(`delete ${key}`);
    this.objects.delete(key);
  }

  text(key: string): string | null {
    const o = this.objects.get(key);
    return o ? new TextDecoder().decode(o.bytes) : null;
  }
}
