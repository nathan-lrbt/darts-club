import Link from 'next/link';
import type { ReactNode } from 'react';
import { signOut } from '@/lib/auth/actions';
import { navFor, type Role } from '@/lib/auth/rules';
import { bo } from '@/lib/text';

/** Back-office frame: role-based navigation and sign-out. */
export function Shell({
  role,
  email,
  title,
  children,
}: {
  role: Role;
  email: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col md:flex-row">
      <nav aria-label={bo.title} className="flex flex-col gap-1 bg-black p-4 md:w-60">
        <p className="mb-4 font-serif text-xl text-gold">1205 DART CLUB</p>
        {navFor(role).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="rounded px-2 py-1 hover:bg-bottle-green"
          >
            {bo.nav[item.key]}
          </Link>
        ))}
        <div className="mt-auto pt-6 text-xs text-cream/70">
          <p>{email}</p>
          <p>{role === 'admin' ? bo.home.roleAdmin : bo.home.roleStaff}</p>
          <form action={signOut} className="mt-2">
            <button type="submit" className="cursor-pointer underline">
              {bo.signOut}
            </button>
          </form>
        </div>
      </nav>
      <main className="flex flex-1 flex-col gap-4 p-6">
        <h1 className="font-serif text-3xl text-gold">{title}</h1>
        {children}
      </main>
    </div>
  );
}

/** Centered card for the sign-in steps. */
export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-8">
      <p className="font-serif text-3xl tracking-wide text-gold">1205 DART CLUB</p>
      <h1 className="text-lg uppercase tracking-[0.2em]">{title}</h1>
      {children}
    </main>
  );
}
