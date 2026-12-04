import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { t } from '@/lib/i18n';
import {
  bookableDays,
  indicativePrice,
  isLateCancel,
  maxParty,
  RESOURCE_TYPES,
  shortDate,
  timeOf,
  type BookingOptions,
  type BookingsApi,
  type BookResult,
  type MyBooking,
  type ResourceType,
  type Slot,
} from '@/lib/bookings';

type Api = Pick<BookingsApi, 'options' | 'slots' | 'book' | 'modify' | 'cancel' | 'mine'>;

function Chip({
  label,
  selected,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected]}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

function Button({
  label,
  onPress,
  disabled,
  secondary,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, secondary && styles.buttonSecondary, disabled && styles.disabled]}
    >
      <Text style={[styles.buttonText, secondary && styles.buttonTextSecondary]}>{label}</Text>
    </Pressable>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.heading} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function Loading() {
  return (
    <View style={styles.center}>
      <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />
    </View>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.center}>
      <Text style={styles.error}>{t('booking.loadError')}</Text>
      <Button label={t('myQr.retry')} onPress={onRetry} />
    </View>
  );
}

/** Loads the booking options once. */
function useOptions(api: Pick<Api, 'options'>) {
  const [options, setOptions] = useState<BookingOptions | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      setOptions(await api.options());
    } catch {
      setFailed(true);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);
  return { options, failed, load };
}

const errorText = (result: Extract<BookResult, { ok: false }>): string => {
  const max = result.max ?? result.max_party ?? 0;
  const key = `booking.errors.${result.error}`;
  return result.error === 'invalid' ? t('booking.errors.generic') : t(key, { max });
};

type Done = { kind: 'booked' | 'changed'; summary: string; resource: string; price: number | null };

/**
 * The booking form: what, day, people, duration, then a start time and a lane.
 * With `editing`, it moves that booking instead (the type stays the same).
 */
export function BookingFlow({
  api,
  editing,
  onShowBookings,
}: {
  api: Api;
  editing?: MyBooking;
  onShowBookings: () => void;
}) {
  const { options, failed, load } = useOptions(api);
  const [type, setType] = useState<ResourceType | null>(editing?.resource_type ?? null);
  const [day, setDay] = useState<string | null>(null);
  const [party, setParty] = useState(editing?.party_size ?? 2);
  const [duration, setDuration] = useState<number | null>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slotsFailed, setSlotsFailed] = useState(false);
  const [start, setStart] = useState<string | null>(null);
  const [resourceId, setResourceId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; alternatives: string[] } | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  // Defaults once the options are known.
  useEffect(() => {
    if (!options) return;
    const types = RESOURCE_TYPES.filter((ty) => options.resources.some((r) => r.type === ty));
    setType((current) => current ?? types[0] ?? null);
    setDay((current) => current ?? bookableDays(options.horizonDays)[0]!);
    setDuration((current) => {
      if (current) return current;
      if (editing) {
        const minutes = Math.round(
          (new Date(editing.ends_at).getTime() - new Date(editing.starts_at).getTime()) / 60_000,
        );
        if (options.durations.includes(minutes)) return minutes;
      }
      return options.durations[0] ?? null;
    });
  }, [options, editing]);

  const limit = options && type ? maxParty(options.resources, type) : 0;
  const tooLarge = !!options && !!type && party > limit;

  const loadSlots = useCallback(async () => {
    if (!type || !day || !duration || tooLarge) return;
    setSlots(null);
    setSlotsFailed(false);
    try {
      setSlots(await api.slots(type, day, party, duration));
    } catch {
      setSlotsFailed(true);
    }
  }, [api, type, day, party, duration, tooLarge]);

  useEffect(() => {
    setStart(null);
    setResourceId(null);
    setProblem(null);
    void loadSlots();
  }, [loadSlots]);

  if (!options) return failed ? <LoadError onRetry={() => void load()} /> : <Loading />;

  const resourceName = (id: string) => options.resources.find((r) => r.id === id)?.name ?? '';
  const selectedSlot = slots?.find((s) => s.starts_at === start) ?? null;
  const summary = (startsAt: string) =>
    t('booking.summary', {
      day: shortDate(startsAt),
      time: timeOf(startsAt),
      duration,
      party,
    });
  const price = type && duration ? indicativePrice(options.prices, type, duration) : null;

  async function submit() {
    if (!type || !duration || !start) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = editing
        ? await api.modify(editing.id, start, duration, party)
        : await api.book({ type, startsAt: start, duration, party, resourceId, note });
      if (result.ok) {
        setDone({
          kind: editing ? 'changed' : 'booked',
          summary: summary(result.starts_at),
          resource: resourceName(result.resource_id),
          price,
        });
      } else {
        setProblem({ text: errorText(result), alternatives: result.alternatives ?? [] });
        if (result.error === 'unavailable') void loadSlots();
      }
    } catch {
      setProblem({ text: t('booking.errors.generic'), alternatives: [] });
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
        <View style={styles.card} testID="booking-done">
          <Text style={styles.heading} accessibilityRole="header">
            {t(done.kind === 'booked' ? 'booking.booked' : 'booking.changed')}
          </Text>
          <Text style={styles.text}>{done.summary}</Text>
          <Text style={styles.text}>{done.resource}</Text>
          <Text style={styles.muted}>
            {done.price === null
              ? t('booking.paidOnSite')
              : t('booking.price', { price: done.price })}
          </Text>
        </View>
        <Button label={t('booking.myBookings')} onPress={onShowBookings} />
        {!editing && (
          <Button
            secondary
            label={t('booking.bookAnother')}
            onPress={() => {
              setDone(null);
              setNote('');
              void loadSlots();
            }}
          />
        )}
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {!editing && <Button secondary label={t('booking.myBookings')} onPress={onShowBookings} />}
      {!editing && (
        <Section title={t('booking.what')}>
          <View style={styles.row}>
            {RESOURCE_TYPES.filter((ty) => options.resources.some((r) => r.type === ty)).map(
              (ty) => (
                <Chip
                  key={ty}
                  label={t(`booking.types.${ty}`)}
                  selected={type === ty}
                  onPress={() => setType(ty)}
                />
              ),
            )}
          </View>
        </Section>
      )}

      <Section title={t('booking.day')}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.row}>
            {bookableDays(options.horizonDays).map((d) => (
              <Chip key={d} label={shortDate(d)} selected={day === d} onPress={() => setDay(d)} />
            ))}
          </View>
        </ScrollView>
      </Section>

      <Section title={t('booking.party')}>
        <View style={styles.row}>
          <Chip
            label="−"
            accessibilityLabel={t('booking.fewer')}
            selected={false}
            onPress={() => setParty((p) => Math.max(1, p - 1))}
          />
          <Text style={styles.partyValue} testID="party-size">
            {party}
          </Text>
          <Chip
            label="+"
            accessibilityLabel={t('booking.more')}
            selected={false}
            onPress={() => setParty((p) => Math.min(40, p + 1))}
          />
        </View>
      </Section>

      <Section title={t('booking.duration')}>
        <View style={styles.row}>
          {options.durations.map((m) => (
            <Chip
              key={m}
              label={t('booking.minutes', { count: m })}
              selected={duration === m}
              onPress={() => setDuration(m)}
            />
          ))}
        </View>
        {price !== null && <Text style={styles.muted}>{t('booking.price', { price })}</Text>}
      </Section>

      <Section title={t('booking.times')}>
        {tooLarge ? (
          <Text style={styles.error}>{t('booking.partyTooLarge', { max: limit })}</Text>
        ) : slotsFailed ? (
          <>
            <Text style={styles.error}>{t('booking.errors.generic')}</Text>
            <Button label={t('myQr.retry')} onPress={() => void loadSlots()} />
          </>
        ) : !slots ? (
          <ActivityIndicator color={colors.gold} accessibilityLabel={t('common.loading')} />
        ) : slots.length === 0 ? (
          <Text style={styles.muted}>{t('booking.noTimes')}</Text>
        ) : (
          <View style={styles.row}>
            {slots.map((s) => (
              <Chip
                key={s.starts_at}
                label={timeOf(s.starts_at)}
                selected={start === s.starts_at}
                onPress={() => {
                  setStart(s.starts_at);
                  setResourceId(null);
                  setProblem(null);
                }}
              />
            ))}
          </View>
        )}
      </Section>

      {selectedSlot && !editing && selectedSlot.resource_ids.length > 1 && (
        <Section title={t('booking.which')}>
          <View style={styles.row}>
            <Chip
              label={t('booking.anyResource')}
              selected={resourceId === null}
              onPress={() => setResourceId(null)}
            />
            {selectedSlot.resource_ids.map((id) => (
              <Chip
                key={id}
                label={resourceName(id)}
                selected={resourceId === id}
                onPress={() => setResourceId(id)}
              />
            ))}
          </View>
        </Section>
      )}

      {start && !editing && (
        <TextInput
          accessibilityLabel={t('booking.note')}
          placeholder={t('booking.note')}
          placeholderTextColor={colors.cream}
          style={styles.input}
          value={note}
          onChangeText={setNote}
          maxLength={200}
        />
      )}

      {problem && (
        <View style={styles.section} accessibilityLiveRegion="polite">
          <Text style={styles.error}>{problem.text}</Text>
          {problem.alternatives.length > 0 && (
            <>
              <Text style={styles.muted}>{t('booking.errors.alternatives')}</Text>
              <View style={styles.row}>
                {problem.alternatives.map((a) => (
                  <Chip
                    key={a}
                    label={timeOf(a)}
                    selected={false}
                    onPress={() => {
                      setStart(a);
                      setResourceId(null);
                      setProblem(null);
                    }}
                  />
                ))}
              </View>
            </>
          )}
        </View>
      )}

      {start && (
        <>
          <Text style={styles.text}>{summary(start)}</Text>
          <Button
            label={t(editing ? 'booking.confirmChange' : 'booking.confirm')}
            disabled={busy}
            onPress={() => void submit()}
          />
        </>
      )}
    </ScrollView>
  );
}

function statusLabel(b: MyBooking): string {
  if (b.status === 'cancelled') {
    if (b.cancelled_by === 'club') return t('booking.status.cancelledByClub');
    if (b.late_cancel) return t('booking.status.lateCancel');
  }
  return t(`booking.status.${b.status}`);
}

function BookingCard({
  booking,
  freeCancelMinutes,
  onModify,
  onCancel,
}: {
  booking: MyBooking;
  freeCancelMinutes: number;
  onModify: () => void;
  onCancel: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = booking.upcoming && booking.status === 'confirmed';
  const late = isLateCancel(booking.starts_at, freeCancelMinutes);
  return (
    <View style={[styles.card, !booking.upcoming && styles.past]} testID={`booking-${booking.id}`}>
      <Text style={styles.text}>
        {shortDate(booking.starts_at)} · {timeOf(booking.starts_at)}–{timeOf(booking.ends_at)}
      </Text>
      <Text style={styles.muted}>
        {booking.resource_name} · {t('booking.summaryParty', { count: booking.party_size })}
      </Text>
      <Text style={styles.status}>{statusLabel(booking)}</Text>
      {active && !confirming && (
        <View style={styles.row}>
          {!late && <Button secondary label={t('booking.modify')} onPress={onModify} />}
          <Button secondary label={t('booking.cancel')} onPress={() => setConfirming(true)} />
        </View>
      )}
      {active && confirming && (
        <View style={styles.section}>
          <Text style={late ? styles.error : styles.muted}>
            {late
              ? t('booking.cancelLate', { hours: freeCancelMinutes / 60 })
              : t('booking.cancelFree')}
          </Text>
          <View style={styles.row}>
            <Button secondary label={t('booking.keep')} onPress={() => setConfirming(false)} />
            <Button
              label={t('booking.confirmCancel')}
              disabled={busy}
              onPress={() => {
                setBusy(true);
                void onCancel().finally(() => {
                  setBusy(false);
                  setConfirming(false);
                });
              }}
            />
          </View>
        </View>
      )}
    </View>
  );
}

/** Upcoming bookings first, then past ones, with change and cancel. */
export function MyBookingsScreen({ api, refreshKey }: { api: Api; refreshKey: number }) {
  const { options, failed: optionsFailed, load: loadOptions } = useOptions(api);
  const [bookings, setBookings] = useState<MyBooking[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<MyBooking | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setFailed(false);
    try {
      setBookings(await api.mine());
    } catch {
      setFailed(true);
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload, refreshKey]);

  if (editing) {
    return (
      <View style={styles.screen}>
        <View style={styles.back}>
          <Button
            secondary
            label={t('booking.backToList')}
            onPress={() => {
              setEditing(null);
              void reload();
            }}
          />
        </View>
        <BookingFlow
          api={api}
          editing={editing}
          onShowBookings={() => {
            setEditing(null);
            void reload();
          }}
        />
      </View>
    );
  }
  if (failed || optionsFailed) {
    return (
      <LoadError
        onRetry={() => {
          void reload();
          void loadOptions();
        }}
      />
    );
  }
  if (!bookings || !options) return <Loading />;

  async function cancel(b: MyBooking) {
    try {
      const result = await api.cancel(b.id);
      setMessage(result.ok ? t('booking.cancelled') : t('booking.errors.not_found'));
    } catch {
      setMessage(t('booking.errors.generic'));
    }
    await reload();
  }

  const upcoming = bookings.filter((b) => b.upcoming);
  const past = bookings.filter((b) => !b.upcoming);
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {message && (
        <Text style={styles.muted} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      {bookings.length === 0 ? (
        <Text style={styles.text}>{t('booking.none')}</Text>
      ) : (
        (
          [
            ['upcoming', upcoming],
            ['past', past],
          ] as const
        ).map(([key, list]) =>
          list.length ? (
            <Section key={key} title={t(`booking.${key}`)}>
              {list.map((b) => (
                <BookingCard
                  key={b.id}
                  booking={b}
                  freeCancelMinutes={options.freeCancelMinutes}
                  onModify={() => {
                    setMessage(null);
                    setEditing(b);
                  }}
                  onCancel={() => cancel(b)}
                />
              ))}
            </Section>
          ) : null,
        )
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink },
  content: { padding: spacing.md, gap: spacing.lg },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
    padding: spacing.lg,
    gap: spacing.md,
  },
  back: { paddingHorizontal: spacing.md, paddingTop: spacing.md },
  section: { gap: spacing.sm },
  heading: {
    color: colors.gold,
    fontSize: typography.size.lg,
    fontFamily: typography.family.heading,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  chip: {
    borderColor: colors.gold,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  chipSelected: { backgroundColor: colors.gold },
  chipText: { color: colors.cream, fontSize: typography.size.md },
  chipTextSelected: { color: colors.black },
  partyValue: {
    color: colors.cream,
    fontSize: typography.size.lg,
    minWidth: 32,
    textAlign: 'center',
  },
  card: {
    backgroundColor: colors.bottleGreen,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  past: { backgroundColor: colors.black, opacity: 0.75 },
  text: { color: colors.cream, fontSize: typography.size.md },
  muted: { color: colors.cream, opacity: 0.75, fontSize: typography.size.sm },
  status: { color: colors.gold, fontSize: typography.size.sm },
  error: { color: colors.danger },
  input: {
    borderColor: colors.cream,
    borderWidth: 1,
    borderRadius: radii.md,
    color: colors.cream,
    padding: spacing.sm,
  },
  button: {
    backgroundColor: colors.gold,
    borderRadius: radii.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
  },
  buttonSecondary: { backgroundColor: 'transparent', borderColor: colors.gold, borderWidth: 1 },
  buttonText: { color: colors.black, fontSize: typography.size.md, fontWeight: '600' },
  buttonTextSecondary: { color: colors.gold },
  disabled: { opacity: 0.5 },
});
