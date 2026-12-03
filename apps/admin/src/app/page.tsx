import { colors } from '@dartclub/shared/theme';

export default function HomePage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
      <h1 className="font-serif text-4xl tracking-wide" style={{ color: colors.gold }}>
        1205 DART CLUB
      </h1>
      <p className="text-sm uppercase tracking-[0.3em]">Back-office</p>
    </main>
  );
}
