import { createClient } from '@supabase/supabase-js';
import { createErrorReporter } from '../_shared/errors.ts';
import type { Deps } from './handler.ts';

type Env = { get(name: string): string | undefined };

/** Real dependencies, from the function's environment. */
export function createDeps(env: Env, fetchImpl: typeof fetch = fetch): Deps {
  // The function's own service key: health_ping() is not callable by anon (migration).
  const service = createClient(env.get('SUPABASE_URL')!, env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchImpl },
  });
  return {
    async ping(signal) {
      const { data, error } = await service.rpc('health_ping').abortSignal(signal);
      if (error) throw new Error(`health_ping: ${error.message}`);
      if (data !== 1) throw new Error('health_ping: unexpected answer');
    },
    version: env.get('APP_VERSION') || 'dev',
    log(message, details) {
      console.error(JSON.stringify({ level: 'error', message, ...details }));
    },
    reportError: createErrorReporter('health', env),
  };
}
