import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { accessFor, pathFor, type AccessState, type SessionClaims } from './rules';

/**
 * Data-access layer for the back-office (Next.js "Authentication" guide): every page
 * and action asks here, close to the data, rather than trusting the proxy. The JWT
 * claims are verified by Supabase (getClaims), never read unverified from a cookie.
 */
export const getAccess = cache(async (): Promise<AccessState> => {
  // Per-request only: the Supabase client reads the clock (token expiry), which Next.js
  // refuses while prefetching a page ahead of time.
  await connection();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const claims = (data?.claims ?? null) as SessionClaims | null;
  let verifiedFactors = 0;
  if (claims && claims.aal !== 'aal2') {
    const factors = await supabase.auth.mfa.listFactors();
    verifiedFactors = factors.data?.totp.length ?? 0;
  }
  return accessFor(claims, verifiedFactors);
});

/** The signed-in staff member or admin with a completed second factor, or a redirect. */
export async function requireStaff() {
  const access = await getAccess();
  if (access.status !== 'ready') redirect(pathFor(access));
  return access;
}

/** As requireStaff, for admin pages: staff are sent back home. */
export async function requireAdmin() {
  const access = await requireStaff();
  if (access.role !== 'admin') redirect('/');
  return access;
}

/** For the sign-in steps: anyone already further along goes where they belong. */
export async function requireStep(step: AccessState['status'][]) {
  const access = await getAccess();
  if (!step.includes(access.status)) redirect(pathFor(access));
  return access;
}

export interface FactorSummary {
  id: string;
  name: string;
  createdAt: string;
}

/** The signed-in user's verified authenticators. */
export async function myFactors(): Promise<FactorSummary[]> {
  await connection();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.mfa.listFactors();
  return (data?.totp ?? []).map((f) => ({
    id: f.id,
    name: f.friendly_name || f.id,
    createdAt: f.created_at,
  }));
}
