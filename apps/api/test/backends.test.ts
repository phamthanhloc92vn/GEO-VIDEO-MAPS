import { describe, expect, it } from 'vitest';
import type {
  CancelRenderOnLambdaInput,
  GetRenderProgressInput,
  RenderMediaOnLambdaInput,
} from '@remotion/lambda/client';
import { exampleSpec } from '@geovideo/scene-spec';
import { LOCAL_RENDER_SECRET_HEADER, TTS_SECRET_HEADER } from '@geovideo/cloud-contract';
import type { LocalRenderStatus, TtsResponse } from '@geovideo/cloud-contract';
import { createBackends } from '../src/backends/index.js';
import { classifyLambdaError, createLambdaBackend } from '../src/backends/lambda.js';
import type { LambdaBackendConfig, RemotionLambdaClient } from '../src/backends/lambda.js';
import { createLocalBackend } from '../src/backends/local.js';
import { createHttpTtsBackend } from '../src/backends/tts.js';
import type { RenderJob } from '../src/backends/types.js';
import { PermanentError, RetryableError } from '../src/errors.js';
import { readConfig } from '../src/env.js';
import type { Env } from '../src/env.js';
import { FakeR2 } from './r2-fake.js';

const job: RenderJob = {
  renderId: 'rnd_abc',
  projectId: 'p1',
  spec: exampleSpec,
  outputKey: 'renders/rnd_abc/video.mp4',
};

const lambdaConfig: LambdaBackendConfig = {
  region: 'ap-southeast-1',
  functionName: 'remotion-render-4-0-548-mem2048mb-disk2048mb-120sec',
  serveUrl: 'https://remotionlambda-x.s3.ap-southeast-1.amazonaws.com/sites/geovideo/index.html',
  composition: 'RealEstateVideo',
  r2: {
    endpoint: 'https://acct.r2.cloudflarestorage.com',
    bucketName: 'geovideo-files',
    accessKeyId: 'r2-key-id',
    secretAccessKey: 'r2-secret',
  },
};

type Progress = Awaited<ReturnType<RemotionLambdaClient['getRenderProgress']>>;

function fakeClient(progress: Partial<Progress> | Error = {}) {
  const calls = {
    render: [] as Record<string, unknown>[],
    progress: [] as Record<string, unknown>[],
    cancel: [] as Record<string, unknown>[],
  };
  const client: RemotionLambdaClient = {
    async renderMediaOnLambda(input) {
      calls.render.push(input);
      return { renderId: 'abc123', bucketName: 'remotionlambda-apsoutheast1-x' };
    },
    async getRenderProgress(input) {
      calls.progress.push(input);
      if (progress instanceof Error) throw progress;
      return {
        done: false,
        overallProgress: 0,
        fatalErrorEncountered: false,
        errors: [],
        outputSizeInBytes: null,
        outKey: null,
        outBucket: null,
        ...progress,
      };
    },
    async cancelRenderOnLambda(input) {
      calls.cancel.push(input);
    },
  };
  return { client, calls };
}

describe('lambda backend: renderMediaOnLambda parameters', () => {
  it('sends exactly the documented parameters (swangle, R2 outName + s3OutputProvider, no-acl, inputProps)', async () => {
    const { client, calls } = fakeClient();
    const backend = createLambdaBackend(lambdaConfig, async () => client);
    const started = await backend.start(job);

    // `satisfies` ties the expectation to the installed @remotion/lambda types (4.0.548):
    // a renamed or removed option breaks the build, not just this test.
    const expected = {
      region: 'ap-southeast-1',
      functionName: lambdaConfig.functionName,
      serveUrl: lambdaConfig.serveUrl,
      composition: 'RealEstateVideo',
      codec: 'h264',
      crf: 23,
      imageFormat: 'jpeg',
      inputProps: { spec: exampleSpec },
      chromiumOptions: { gl: 'swangle' },
      privacy: 'no-acl',
      outName: {
        bucketName: 'geovideo-files',
        key: 'renders/rnd_abc/video.mp4',
        s3OutputProvider: {
          endpoint: 'https://acct.r2.cloudflarestorage.com',
          accessKeyId: 'r2-key-id',
          secretAccessKey: 'r2-secret',
          region: 'auto',
        },
      },
      overwrite: true,
      enableCancellation: true,
      timeoutInMilliseconds: 90_000,
    } satisfies RenderMediaOnLambdaInput;
    expect(calls.render).toEqual([expected]);

    expect(started.handle).toEqual({
      kind: 'lambda',
      renderId: 'abc123',
      bucketName: 'remotionlambda-apsoutheast1-x',
      outputKey: 'renders/rnd_abc/video.mp4',
    });
    expect(started.lambdaRenderId).toBe('abc123');
    expect(started.lambdaBucket).toBe('remotionlambda-apsoutheast1-x');
  });

  it('passes the optional license key and framesPerLambda only when configured', async () => {
    const { client, calls } = fakeClient();
    await createLambdaBackend(
      { ...lambdaConfig, licenseKey: 'rm_pub_test', framesPerLambda: 120 },
      async () => client,
    ).start(job);
    const sent = calls.render[0] as RenderMediaOnLambdaInput;
    expect(sent.licenseKey).toBe('rm_pub_test');
    expect(sent.framesPerLambda).toBe(120);
    const without = fakeClient();
    await createLambdaBackend(lambdaConfig, async () => without.client).start(job);
    expect(without.calls.render[0]).not.toHaveProperty('licenseKey');
    expect(without.calls.render[0]).not.toHaveProperty('framesPerLambda');
  });

  it('exposes the AWS credentials to the Remotion client through process.env without overriding', async () => {
    const before = { ...process.env };
    try {
      delete process.env['REMOTION_AWS_ACCESS_KEY_ID'];
      delete process.env['REMOTION_AWS_SECRET_ACCESS_KEY'];
      delete process.env['AWS_ENDPOINT_URL_LAMBDA'];
      const { client } = fakeClient();
      await createLambdaBackend(
        {
          ...lambdaConfig,
          aws: { accessKeyId: 'AKIAFAKE', secretAccessKey: 'fake-secret' },
          lambdaEndpoint: 'http://127.0.0.1:9911',
        },
        async () => client,
      ).start(job);
      expect(process.env['REMOTION_AWS_ACCESS_KEY_ID']).toBe('AKIAFAKE');
      expect(process.env['REMOTION_AWS_SECRET_ACCESS_KEY']).toBe('fake-secret');
      expect(process.env['AWS_ENDPOINT_URL_LAMBDA']).toBe('http://127.0.0.1:9911');
    } finally {
      for (const k of [
        'REMOTION_AWS_ACCESS_KEY_ID',
        'REMOTION_AWS_SECRET_ACCESS_KEY',
        'AWS_ENDPOINT_URL_LAMBDA',
      ]) {
        if (before[k] === undefined) delete process.env[k];
        else process.env[k] = before[k];
      }
    }
  });
});

describe('lambda backend: progress and cancel', () => {
  const handle = {
    kind: 'lambda',
    renderId: 'abc123',
    bucketName: 'remotionlambda-x',
    outputKey: 'k',
  };

  it('asks getRenderProgress with the same s3OutputProvider and maps the progress', async () => {
    const { client, calls } = fakeClient({ overallProgress: 0.42 });
    const p = await createLambdaBackend(lambdaConfig, async () => client).progress(handle);
    expect(p).toMatchObject({ done: false, progress: 0.42 });
    const expected = {
      renderId: 'abc123',
      bucketName: 'remotionlambda-x',
      functionName: lambdaConfig.functionName,
      region: 'ap-southeast-1',
      s3OutputProvider: {
        endpoint: 'https://acct.r2.cloudflarestorage.com',
        accessKeyId: 'r2-key-id',
        secretAccessKey: 'r2-secret',
        region: 'auto',
      },
    } satisfies GetRenderProgressInput;
    expect(calls.progress).toEqual([expected]);
  });

  it('reports done with the output size', async () => {
    const { client } = fakeClient({ done: true, overallProgress: 1, outputSizeInBytes: 5_000_000 });
    const p = await createLambdaBackend(lambdaConfig, async () => client).progress(handle);
    expect(p).toEqual({
      done: true,
      progress: 1,
      stage: 'Hoàn thành',
      info: { sizeBytes: 5_000_000 },
    });
  });

  it('turns a fatal Remotion error into a non-retryable failure with its message', async () => {
    const { client } = fakeClient({
      fatalErrorEncountered: true,
      overallProgress: 0.3,
      errors: [{ message: 'Chromium crashed', isFatal: true }],
    });
    const p = await createLambdaBackend(lambdaConfig, async () => client).progress(handle);
    expect(p.error).toEqual({
      message: 'Chromium crashed',
      code: 'lambda_render_failed',
      retryable: false,
    });
  });

  it('cancels through cancelRenderOnLambda', async () => {
    const { client, calls } = fakeClient();
    await createLambdaBackend(lambdaConfig, async () => client).cancel?.(handle);
    const expected = {
      region: 'ap-southeast-1',
      bucketName: 'remotionlambda-x',
      renderId: 'abc123',
    } satisfies CancelRenderOnLambdaInput;
    expect(calls.cancel).toEqual([expected]);
  });

  it('classifies SDK errors: throttling is retryable, access denied is permanent', async () => {
    const throttled = Object.assign(new Error('Rate exceeded'), {
      name: 'TooManyRequestsException',
    });
    expect(classifyLambdaError(throttled, 'x')).toBeInstanceOf(RetryableError);
    expect(classifyLambdaError(new Error('fetch failed'), 'x')).toBeInstanceOf(RetryableError);
    const denied = Object.assign(new Error('User is not authorized'), {
      name: 'AccessDeniedException',
    });
    expect(classifyLambdaError(denied, 'x')).toBeInstanceOf(PermanentError);
    expect(classifyLambdaError(new Error('weird'), 'x')).toBeInstanceOf(RetryableError);

    const failing = fakeClient(denied);
    await expect(
      createLambdaBackend(lambdaConfig, async () => failing.client).progress({
        renderId: 'a',
        bucketName: 'b',
      }),
    ).rejects.toBeInstanceOf(PermanentError);
  });
});

// ------------------------------------------------------------------ local backend

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

function fakeFetch(handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === 'string' ? init.body : null,
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fn, calls };
}

const status = (over: Partial<LocalRenderStatus>): LocalRenderStatus => ({
  id: 'rnd_abc',
  state: 'running',
  progress: 0.5,
  stage: 'rendering',
  message: 'rendering 10/20',
  error: null,
  output: null,
  ...over,
});

describe('local backend', () => {
  const secret = 'local-secret-0123456789abcdef';
  const make = (handler: Parameters<typeof fakeFetch>[0], bucket = new FakeR2()) => {
    const f = fakeFetch(handler);
    const backend = createLocalBackend({
      baseUrl: 'http://127.0.0.1:8791/',
      secret,
      bucket: bucket as unknown as R2Bucket,
      fetch: f.fn,
    });
    return { backend, calls: f.calls, bucket };
  };

  it('POSTs the spec with the secret header and keeps only the id as the handle', async () => {
    const { backend, calls } = make(() => new Response('{"id":"rnd_abc"}', { status: 202 }));
    const started = await backend.start(job);
    expect(started.handle).toEqual({ kind: 'local', id: 'rnd_abc' });
    expect(calls[0]).toMatchObject({ url: 'http://127.0.0.1:8791/render', method: 'POST' });
    expect(calls[0]?.headers[LOCAL_RENDER_SECRET_HEADER]).toBe(secret);
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ id: 'rnd_abc', spec: exampleSpec });
  });

  it('maps statuses: running, done (with output info), failed', async () => {
    const out = {
      fileName: 'video.mp4',
      sizeBytes: 9,
      durationSec: 56.1,
      width: 1280,
      height: 720,
      fps: 30,
      hasAudio: true,
    };
    const states = [
      status({}),
      status({ state: 'done', progress: 1, output: out }),
      status({ state: 'failed', error: 'Chrome crashed' }),
    ];
    const { backend } = make(() => Response.json(states.shift()));
    expect(await backend.progress({ id: 'rnd_abc' })).toMatchObject({
      done: false,
      progress: 0.5,
      stage: 'rendering 10/20',
    });
    expect(await backend.progress({ id: 'rnd_abc' })).toMatchObject({
      done: true,
      info: { sizeBytes: 9, durationSec: 56.1, width: 1280, height: 720, hasAudio: true },
    });
    expect((await backend.progress({ id: 'rnd_abc' })).error).toMatchObject({
      message: 'Chrome crashed',
      retryable: false,
    });
  });

  it('finalize streams the MP4 into R2 and is idempotent', async () => {
    const out = {
      fileName: 'video.mp4',
      sizeBytes: 5,
      durationSec: 1,
      width: 1,
      height: 1,
      fps: 30,
      hasAudio: false,
    };
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const { backend, calls, bucket } = make((c) =>
      c.url.endsWith('/file')
        ? new Response(bytes, { headers: { 'content-length': '5' } })
        : Response.json(status({ state: 'done', output: out })),
    );
    await backend.finalize?.({ id: 'rnd_abc' }, job);
    expect([...(bucket.objects.get(job.outputKey)?.bytes ?? [])]).toEqual([1, 2, 3, 4, 5]);
    expect(bucket.objects.get(job.outputKey)?.contentType).toBe('video/mp4');
    const fileCalls = calls.filter((c) => c.url.endsWith('/file')).length;
    await backend.finalize?.({ id: 'rnd_abc' }, job); // same size already in R2: no second download
    expect(calls.filter((c) => c.url.endsWith('/file')).length).toBe(fileCalls);
  });

  it('cancel sends DELETE', async () => {
    const { backend, calls } = make(() => new Response('{}'));
    await backend.cancel?.({ id: 'rnd_abc' });
    expect(calls[0]).toMatchObject({
      method: 'DELETE',
      url: 'http://127.0.0.1:8791/render/rnd_abc',
    });
  });

  it('classifies failures: unreachable and 5xx are retryable; 401, rejected specs and lost jobs are permanent', async () => {
    const down = createLocalBackend({
      baseUrl: 'http://127.0.0.1:1',
      secret,
      bucket: new FakeR2() as unknown as R2Bucket,
      fetch: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    });
    await expect(down.start(job)).rejects.toMatchObject({
      name: 'RetryableError',
      code: 'local_unreachable',
    });
    await expect(
      make(() => new Response('oops', { status: 502 })).backend.start(job),
    ).rejects.toBeInstanceOf(RetryableError);
    await expect(
      make(() => new Response('{}', { status: 401 })).backend.start(job),
    ).rejects.toMatchObject({ code: 'local_forbidden' });
    await expect(
      make(() => new Response('bad', { status: 422 })).backend.start(job),
    ).rejects.toMatchObject({ code: 'local_rejected' });
    await expect(
      make(() => new Response('{}', { status: 404 })).backend.progress({ id: 'x' }),
    ).rejects.toMatchObject({ code: 'local_job_lost' });
    await expect(
      make(() => Response.json({ nonsense: true })).backend.progress({ id: 'x' }),
    ).rejects.toBeInstanceOf(RetryableError);
  });
});

// ------------------------------------------------------------------ tts backend

describe('http TTS backend', () => {
  const response: TtsResponse = {
    spec: exampleSpec,
    srt: '',
    clips: [],
    changes: [],
    credits: [],
    voice: { provider: 'piper', voice: 'v' },
  };
  const request = { renderId: 'rnd_abc', spec: exampleSpec, store: { type: 'inline' as const } };
  const make = (handler: Parameters<typeof fakeFetch>[0]) => {
    const f = fakeFetch(handler);
    return {
      backend: createHttpTtsBackend({
        url: 'https://tts.example/',
        secret: 'tts-secret-0123456789abcdef',
        fetch: f.fn,
      }),
      calls: f.calls,
    };
  };

  it('posts JSON with the shared secret and validates the answer', async () => {
    const { backend, calls } = make(() => Response.json(response));
    expect(await backend.synthesize(request)).toEqual(response);
    expect(calls[0]?.headers[TTS_SECRET_HEADER]).toBe('tts-secret-0123456789abcdef');
    expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({
      renderId: 'rnd_abc',
      store: { type: 'inline' },
    });
  });

  it('honors the retryable flag of the function and falls back to the status code', async () => {
    const err = (status: number, retryable?: boolean) =>
      new Response(
        JSON.stringify({
          error: {
            code: 'x',
            message: 'FPT.AI hết hạn mức',
            ...(retryable === undefined ? {} : { retryable }),
          },
        }),
        { status },
      );
    await expect(make(() => err(503, true)).backend.synthesize(request)).rejects.toBeInstanceOf(
      RetryableError,
    );
    await expect(make(() => err(422, false)).backend.synthesize(request)).rejects.toMatchObject({
      name: 'PermanentError',
      code: 'tts_rejected',
    });
    await expect(make(() => err(400)).backend.synthesize(request)).rejects.toBeInstanceOf(
      PermanentError,
    );
    await expect(
      make(() => new Response('Bad gateway', { status: 502 })).backend.synthesize(request),
    ).rejects.toBeInstanceOf(RetryableError);
    await expect(
      make(() => new Response('{}', { status: 429 })).backend.synthesize(request),
    ).rejects.toBeInstanceOf(RetryableError);
  });

  it('retries network errors and malformed answers', async () => {
    const down = createHttpTtsBackend({
      url: 'http://x',
      secret: 'tts-secret-0123456789abcdef',
      fetch: (async () => {
        throw new Error('ECONNRESET');
      }) as typeof fetch,
    });
    await expect(down.synthesize(request)).rejects.toMatchObject({ code: 'tts_unreachable' });
    await expect(
      make(() => Response.json({ wrong: 1 })).backend.synthesize(request),
    ).rejects.toMatchObject({ code: 'tts_bad_response' });
  });
});

// ------------------------------------------------------------------ factory

describe('createBackends', () => {
  const base = { BUCKET: new FakeR2() } as unknown as Env;
  it('lists only the backends that have all their variables and names what is missing', () => {
    const none = createBackends(base, readConfig(base));
    expect(none.available()).toEqual([]);
    expect(none.tts).toBeNull();
    expect(() => none.render('lambda')).toThrowError(/REMOTION_FUNCTION_NAME/);

    const env = {
      ...base,
      LOCAL_RENDER_URL: 'http://127.0.0.1:8791',
      LOCAL_RENDER_SECRET: 'local-secret-0123456789abcdef',
      TTS_URL: 'http://127.0.0.1:8792',
      TTS_SECRET: 'tts-secret-0123456789abcdef',
    } as Env;
    const some = createBackends(env, readConfig(env));
    expect(some.available()).toEqual(['local']);
    expect(some.render('local').id).toBe('local');
    expect(some.render('local')).toBe(some.render('local')); // cached
    expect(some.tts).not.toBeNull();
  });

  it('builds the lambda backend from the environment', () => {
    const env = {
      ...base,
      REMOTION_REGION: 'ap-southeast-1',
      REMOTION_FUNCTION_NAME: 'fn',
      REMOTION_SERVE_URL: 'https://s/index.html',
      REMOTION_AWS_ACCESS_KEY_ID: 'AKIAFAKE',
      REMOTION_AWS_SECRET_ACCESS_KEY: 'fake',
      R2_ENDPOINT: 'https://a.r2.cloudflarestorage.com',
      R2_BUCKET_NAME: 'b',
      R2_ACCESS_KEY_ID: 'k',
      R2_SECRET_ACCESS_KEY: 's',
    } as Env;
    expect(createBackends(env, readConfig(env)).available()).toEqual(['lambda']);
    expect(createBackends(env, readConfig(env)).render('lambda').id).toBe('lambda');
  });
});
