import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GeminiService } from './gemini.js';

describe('Gemini', () => {
  const request = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('GEMINI_API_KEY', 'test-only');
    vi.stubEnv('GEMINI_MODEL', '');
    vi.stubGlobal('fetch', request.mockReset());
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('starts the verification command in plain Node without spending quota', () => {
    // Vitest transforms syntax that Node must be able to strip on its own.
    const entry = fileURLToPath(new URL('./gemini.ts', import.meta.url));
    const result = spawnSync(process.execPath, [entry], {
      encoding: 'utf8',
      env: { ...process.env, GEMINI_API_KEY: '' },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('GEMINI_API_KEY is missing');
  });

  it('does not need a key until generation', async () => {
    vi.stubEnv('GEMINI_API_KEY', ' ');
    const service = new GeminiService();
    await expect(service.generate('test')).rejects.toThrow(
      'GEMINI_API_KEY is missing',
    );
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ['', 'gemini-3.5-flash-lite'],
    ['gemini-3.1-flash-lite', 'gemini-3.1-flash-lite'],
    [' custom-model ', 'custom-model'],
  ])('selects the model for "%s" and reports usage', async (setting, model) => {
    vi.stubEnv('GEMINI_MODEL', setting);
    request.mockResolvedValueOnce(
      Response.json({
        candidates: [{ content: { parts: [{ text: ' READY ' }] } }],
        usageMetadata: {
          promptTokenCount: 8,
          candidatesTokenCount: 1,
          thoughtsTokenCount: 2,
          totalTokenCount: 11,
        },
      }),
    );
    const result = await new GeminiService().generate('test');
    expect(request.mock.calls[0][0]).toContain(
      '/models/' + model + ':generateContent',
    );
    expect(result).toMatchObject({
      model,
      text: 'READY',
      queueMs: expect.any(Number),
      inputTokens: 8,
      outputTokens: 1,
      thinkingTokens: 2,
      totalTokens: 11,
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.queueMs).toBeGreaterThanOrEqual(0);
  });

  it('shares a two-request concurrency limit and starts queued work when a slot opens', async () => {
    const pending: ((response: Response) => void)[] = [];
    request.mockImplementation(
      () => new Promise((resolve) => pending.push(resolve)),
    );
    const service = new GeminiService();
    const first = service.generate('first');
    const second = service.generate('second');
    const third = service.generate('third');
    const response = () =>
      Response.json({
        candidates: [{ content: { parts: [{ text: 'READY' }] } }],
      });

    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(pending).toHaveLength(2);
    pending[0](response());
    await first;
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    pending[1](response());
    pending[2](response());
    await Promise.all([second, third]);
  });

  it('rejects work beyond the bounded queue without contacting the provider', async () => {
    const pending: ((response: Response) => void)[] = [];
    request.mockImplementation(
      () => new Promise((resolve) => pending.push(resolve)),
    );
    const service = new GeminiService();
    const response = () =>
      Response.json({
        candidates: [{ content: { parts: [{ text: 'READY' }] } }],
      });
    const active = [service.generate('first'), service.generate('second')];
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));

    const controllers = Array.from({ length: 9 }, () => new AbortController());
    const queued = controllers.map((controller, index) =>
      service
        .turn(
          [{ role: 'user', parts: [{ text: String(index) }] }],
          [],
          undefined,
          controller.signal,
        )
        .then(
          () => new Error('Expected request to be limited'),
          (error: unknown) => error,
        ),
    );

    expect(await queued[8]).toMatchObject({ code: 'GEMINI_QUEUE_FULL' });
    expect(request).toHaveBeenCalledTimes(2);
    controllers
      .slice(0, 8)
      .forEach((controller) =>
        controller.abort(new DOMException('aborted', 'AbortError')),
      );
    expect(await Promise.all(queued.slice(0, 8))).toMatchObject(
      Array(8).fill({ code: 'GEMINI_TIMEOUT' }),
    );
    pending[0](response());
    pending[1](response());
    await Promise.all(active);
  });

  it('wakes the next shopper at the rolling minute boundary without another request', async () => {
    vi.stubEnv('GEMINI_REQUESTS_PER_MINUTE', '1');
    vi.useFakeTimers();
    request.mockImplementation(async () =>
      Response.json({
        candidates: [{ content: { parts: [{ text: 'READY' }] } }],
      }),
    );
    const service = new GeminiService();
    const state = vi.fn();
    await service.generate('first');
    const second = service.turn(
      [{ role: 'user', parts: [{ text: 'hello' }] }],
      [],
      undefined,
      undefined,
      state,
    );
    expect(state).toHaveBeenCalledWith('minute', 61);
    const third = service.generate('third');
    const expired = expect(third).rejects.toMatchObject({
      code: 'GEMINI_QUEUE_TIMEOUT',
      latencyMs: 0,
    });
    await vi.advanceTimersByTimeAsync(60_249);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await second).queueMs).toBeGreaterThanOrEqual(60_250);
    expect(state).toHaveBeenLastCalledWith('running');
    await vi.advanceTimersByTimeAsync(5000);
    await expired;
    expect(request).toHaveBeenCalledTimes(2);
    // The SDK may keep its own 20-second request timer until expiry.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shares a provider 429 pause and resumes without exposing the upstream body', async () => {
    vi.useFakeTimers();
    request
      .mockResolvedValueOnce(
        Response.json({ error: { message: 'secret' } }, { status: 429 }),
      )
      .mockResolvedValueOnce(
        Response.json({
          candidates: [{ content: { parts: [{ text: 'OK' }] } }],
        }),
      );
    const service = new GeminiService();
    const progress = vi.fn();
    await expect(service.generate('first')).rejects.toMatchObject({
      code: 'GEMINI_RATE_LIMITED',
      providerStatus: 429,
    });
    const next = service.turn(
      [{ role: 'user', parts: [{ text: 'hello' }] }],
      [],
      undefined,
      undefined,
      progress,
    );
    expect(progress).toHaveBeenCalledWith('provider', 15);
    await vi.advanceTimersByTimeAsync(14999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await next;
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('cancels queued work without starting a provider request', async () => {
    const pending: ((response: Response) => void)[] = [];
    request.mockImplementation(
      () => new Promise((resolve) => pending.push(resolve)),
    );
    const service = new GeminiService();
    const response = () =>
      Response.json({
        candidates: [{ content: { parts: [{ text: 'READY' }] } }],
      });
    const first = service.generate('first');
    const second = service.generate('second');
    const controller = new AbortController();
    const queued = service.turn(
      [{ role: 'user', parts: [{ text: 'third' }] }],
      [],
      undefined,
      controller.signal,
    );

    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    controller.abort(new DOMException('aborted', 'AbortError'));
    await expect(queued).rejects.toMatchObject({ code: 'GEMINI_TIMEOUT' });
    expect(request).toHaveBeenCalledTimes(2);
    pending[0](response());
    pending[1](response());
    await Promise.all([first, second]);
  });

  it.each([
    [402, 'Gemini billing unavailable. Check the API project billing settings'],
    [403, 'Gemini rejected the request. Check the API key and model access'],
    [429, 'Gemini rate limit or quota reached'],
    [503, 'Gemini unavailable'],
  ] as const)('sanitizes HTTP %i without retrying', async (status, message) => {
    request.mockResolvedValueOnce(
      Response.json(
        { error: { code: status, message: 'private provider details' } },
        { status },
      ),
    );
    await expect(new GeminiService().generate('test')).rejects.toMatchObject({
      message,
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    [408, 'GEMINI_TIMEOUT'],
    [504, 'GEMINI_TIMEOUT'],
    [429, 'GEMINI_RATE_LIMITED'],
    [503, 'GEMINI_UNAVAILABLE'],
  ])(
    'classifies HTTP %i without exposing the response',
    async (status, code) => {
      request.mockResolvedValueOnce(
        Response.json({ error: { message: 'private details' } }, { status }),
      );
      await expect(new GeminiService().generate('test')).rejects.toMatchObject({
        code,
        message: expect.not.stringContaining('private details'),
      });
      expect(request).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['AbortError', 'TimeoutError'])(
    'reports %s as a timeout',
    async (name) => {
      request.mockRejectedValueOnce(new DOMException('aborted', name));
      await expect(new GeminiService().generate('test')).rejects.toMatchObject({
        code: 'GEMINI_TIMEOUT',
        message: 'Gemini request timed out',
      });
    },
  );

  it('aborts a stalled SDK request after 20 seconds', async () => {
    vi.useFakeTimers();
    request.mockImplementationOnce(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          const signal = options!.signal!;
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    const result = expect(
      new GeminiService().generate('test'),
    ).rejects.toMatchObject({ code: 'GEMINI_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(19_999);
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not treat a blocked response as a successful reply', async () => {
    request.mockResolvedValueOnce(Response.json({ candidates: [] }));
    await expect(new GeminiService().generate('test')).rejects.toThrow(
      'Gemini returned no text',
    );
  });
});
