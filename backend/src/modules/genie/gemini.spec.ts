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
      inputTokens: 8,
      outputTokens: 1,
      thinkingTokens: 2,
      totalTokens: 11,
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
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
