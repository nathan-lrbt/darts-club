import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session } from '@supabase/supabase-js';
import { sessionStatus, signOut, trustThisDevice } from './auth';
import { needsAuthenticator } from './authenticator';
import { isRevokedSession } from './authErrors';
import { setErrorTrackingUser } from './sentry';
import { supabase } from './supabase';

/**
 * Which part of the app is reachable:
 * - signedOut:    sign-in, sign-up, password reset
 * - verifyDevice: signed in, but this device must enter the emailed code
 * - verifyAuthenticator: signed in, the account's authenticator code is required
 *                 (it replaces the emailed code, at every new sign-in)
 * - ready:        the app (the server also refuses unverified sessions)
 * - offline:      the status could not be checked; retry
 */
export type AuthStatus =
  'loading' | 'signedOut' | 'verifyDevice' | 'verifyAuthenticator' | 'ready' | 'offline';

export interface AuthState {
  status: AuthStatus;
  userId: string | null;
  email: string | null;
}

export interface AuthContextValue extends AuthState {
  /** Re-checks the current session (after a code, or to retry when offline). */
  refresh(): Promise<void>;
  /**
   * Keeps the current screen while a flow signs in mid-way (password reset): auth
   * changes are ignored until the returned release function is called.
   */
  holdRedirects(): () => void;
}

export interface SessionDeps {
  getSession(): Promise<Session | null>;
  onChange(listener: (event: string, session: Session | null) => void): () => void;
  sessionStatus(): Promise<{ verified: boolean }>;
  needsAuthenticator(): Promise<boolean>;
  trustThisDevice(userId: string): Promise<boolean>;
  signOut(): Promise<void>;
}

export const defaultSessionDeps: SessionDeps = {
  getSession: async () => (await supabase.auth.getSession()).data.session,
  onChange: (listener) => supabase.auth.onAuthStateChange(listener).data.subscription.unsubscribe,
  sessionStatus,
  needsAuthenticator,
  trustThisDevice,
  signOut,
};

const AuthContext = createContext<AuthContextValue | null>(null);

const EVALUATED_EVENTS = new Set(['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT']);

export function AuthProvider({
  children,
  deps = defaultSessionDeps,
}: {
  children: ReactNode;
  deps?: SessionDeps;
}) {
  const [state, setState] = useState<AuthState>({ status: 'loading', userId: null, email: null });
  const held = useRef(false);
  const latest = useRef(0);

  const evaluate = useCallback(
    async (session: Session | null) => {
      const run = ++latest.current;
      const apply = (next: AuthState) => {
        if (run === latest.current) setState(next);
      };
      if (!session) {
        setErrorTrackingUser(null);
        apply({ status: 'signedOut', userId: null, email: null });
        return;
      }
      const who = { userId: session.user.id, email: session.user.email ?? null };
      try {
        let status: AuthStatus;
        if ((await deps.sessionStatus()).verified) status = 'ready';
        else if (await deps.needsAuthenticator()) status = 'verifyAuthenticator';
        else status = (await deps.trustThisDevice(who.userId)) ? 'ready' : 'verifyDevice';
        if (status === 'ready') setErrorTrackingUser(who.userId);
        apply({ status, ...who });
      } catch (error) {
        if (!isRevokedSession(error)) {
          apply({ status: 'offline', ...who });
          return;
        }
        // A session the server refuses never works again: back to sign-in.
        setErrorTrackingUser(null);
        apply({ status: 'signedOut', userId: null, email: null });
        await deps.signOut().catch(() => undefined);
      }
    },
    [deps],
  );

  useEffect(
    () =>
      deps.onChange((event, session) => {
        if (held.current || !EVALUATED_EVENTS.has(event)) return;
        // Supabase advises against awaiting its calls inside this callback.
        setTimeout(() => void evaluate(session), 0);
      }),
    [deps, evaluate],
  );

  const refresh = useCallback(async () => evaluate(await deps.getSession()), [deps, evaluate]);

  const holdRedirects = useCallback(() => {
    held.current = true;
    return () => {
      held.current = false;
    };
  }, []);

  const value = useMemo(
    () => ({ ...state, refresh, holdRedirects }),
    [state, refresh, holdRedirects],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
