import { beforeEach, describe, expect, it, vi } from 'vitest';

const init = vi.fn();
const captureRequestError = vi.fn();
const captureRouterTransitionStart = vi.fn();
vi.mock('@sentry/nextjs', () => ({ init, captureRequestError, captureRouterTransitionStart }));

describe('Sentry wiring', () => {
  beforeEach(() => {
    vi.resetModules();
    init.mockClear();
  });

  it('initialises the server SDK with scrubbing and no PII', async () => {
    const mod = await import('./instrumentation');
    mod.register();
    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ sendDefaultPii: false, beforeSend: expect.any(Function) }),
    );
    expect(mod.onRequestError).toBe(captureRequestError);
  });

  it('initialises the browser SDK from the page host', async () => {
    const mod = await import('./instrumentation-client');
    expect(init).toHaveBeenCalledWith(
      expect.objectContaining({ environment: 'development', sendDefaultPii: false }),
    );
    expect(mod.onRouterTransitionStart).toBe(captureRouterTransitionStart);
  });
});
