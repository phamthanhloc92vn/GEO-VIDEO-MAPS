import { AwsClient } from 'aws4fetch';

/** Where clips go when the request says `store: { type: "s3" }` (the R2 bucket through its S3 API). */
export interface ClipUploader {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

export interface S3Config {
  /** https://<account>.r2.cloudflarestorage.com */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** R2 wants "auto". */
  region?: string;
  fetch?: typeof fetch;
}

const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/');

/** S3 PUT with SigV4 (aws4fetch: ~6 KB, no AWS SDK in the zip). Path-style URL: `<endpoint>/<bucket>/<key>`. */
export function createS3Uploader(config: S3Config): ClipUploader {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 's3',
    region: config.region ?? 'auto',
  });
  const doFetch = config.fetch ?? fetch;
  const base = config.endpoint.replace(/\/+$/, '');
  return {
    async put(key, bytes, contentType) {
      const url = `${base}/${encodeURIComponent(config.bucket)}/${encodeKey(key)}`;
      const signed = await client.sign(url, {
        method: 'PUT',
        headers: { 'content-type': contentType },
        body: bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer,
      });
      const res = await doFetch(signed);
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Tải lên R2 thất bại (${res.status}) ${key}: ${text.slice(0, 200)}`);
      }
      await res.body?.cancel();
    },
  };
}
