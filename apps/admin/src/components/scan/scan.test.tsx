import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardResult } from '@/lib/scan/card';
import { COUNTER, OBJ, playerCard, SHOT, TOKEN, VOUCHER } from '@/lib/scan/scan-fixtures';
import { bo } from '@/lib/text';

vi.mock('@/lib/scan/actions', () => ({ openCard: vi.fn(), actOnCard: vi.fn() }));
const zxing = vi.hoisted(() => ({
  stop: vi.fn(),
  callback: null as null | ((r: unknown) => void),
}));
vi.mock('@zxing/browser', () => ({
  BrowserQRCodeReader: class {
    async decodeFromVideoElement(_v: unknown, cb: (r: unknown) => void) {
      zxing.callback = cb;
      return { stop: zxing.stop };
    }
  },
}));

const { PlayerCardView } = await import('./PlayerCardView');
const { QrScanner } = await import('./QrScanner');
const { ScanScreen } = await import('./ScanScreen');
const { readQrCodes, SCAN_INTERVAL_MS } = await import('@/lib/scan/detector');

const track = { stop: vi.fn() };
const getUserMedia = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  getUserMedia.mockResolvedValue({ getTracks: () => [track] });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
});
afterEach(() => {
  delete (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;
  vi.useRealTimers();
});

describe('readQrCodes', () => {
  const video = document.createElement('video');
  it('uses the browser detector when it reads QR codes', async () => {
    vi.useFakeTimers();
    const detect = vi
      .fn()
      .mockRejectedValueOnce(new Error('not ready'))
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ rawValue: TOKEN }]);
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = Object.assign(
      class {
        detect = detect;
      },
      { getSupportedFormats: async () => ['qr_code'] },
    );
    const onText = vi.fn();
    const stop = await readQrCodes(video, onText);
    await vi.advanceTimersByTimeAsync(SCAN_INTERVAL_MS * 3);
    expect(onText).toHaveBeenCalledWith(TOKEN);
    stop();
    const calls = detect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(SCAN_INTERVAL_MS * 3);
    expect(detect.mock.calls.length).toBe(calls);
  });
  it('falls back to ZXing without a QR-capable detector', async () => {
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = Object.assign(class {}, {
      getSupportedFormats: async () => ['ean_13'],
    });
    const onText = vi.fn();
    const stop = await readQrCodes(video, onText);
    zxing.callback!(undefined);
    zxing.callback!({ getText: () => TOKEN });
    expect(onText).toHaveBeenCalledTimes(1);
    stop();
    expect(zxing.stop).toHaveBeenCalled();
  });
  it('falls back to ZXing when the detector fails to start', async () => {
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = Object.assign(class {}, {
      getSupportedFormats: async () => {
        throw new Error('no');
      },
    });
    await readQrCodes(video, vi.fn());
    expect(zxing.callback).toBeTypeOf('function');
  });
});

describe('QrScanner', () => {
  it('opens the back camera and hands over the first code once', async () => {
    let found: (t: string) => void = () => {};
    const stop = vi.fn();
    const read = vi.fn(async (_v: HTMLVideoElement, onText: (t: string) => void) => {
      found = onText;
      return stop;
    });
    const onCode = vi.fn();
    const { unmount } = render(<QrScanner onCode={onCode} read={read} />);
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: 'environment' },
      audio: false,
    });
    expect(screen.getByText(bo.scan.looking)).toBeDefined();
    found(TOKEN);
    found(TOKEN);
    expect(onCode).toHaveBeenCalledTimes(1);
    unmount();
    expect(stop).toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
  });
  it('explains a refused camera and tries again', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    const read = vi.fn(async () => vi.fn());
    render(<QrScanner onCode={vi.fn()} read={read} />);
    expect(await screen.findByText(bo.scan.cameraDenied)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bo.scan.start }));
    await waitFor(() => expect(read).toHaveBeenCalled());
  });
  it('explains a missing camera', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotFoundError' }));
    render(<QrScanner onCode={vi.fn()} read={vi.fn()} />);
    expect(await screen.findByText(bo.scan.cameraUnavailable)).toBeDefined();
  });
  it('explains a browser without camera access (no https)', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    render(<QrScanner onCode={vi.fn()} read={vi.fn()} />);
    expect(await screen.findByText(bo.scan.cameraUnavailable)).toBeDefined();
  });
  it('stops reading when unmounted while starting', async () => {
    const stop = vi.fn();
    let release: (s: () => void) => void = () => {};
    const read = vi.fn(() => new Promise<() => void>((r) => (release = r)));
    const { unmount } = render(<QrScanner onCode={vi.fn()} read={read} />);
    await waitFor(() => expect(read).toHaveBeenCalled());
    unmount();
    await act(async () => release(stop));
    expect(stop).toHaveBeenCalled();
  });
});

describe('PlayerCardView', () => {
  it('shows who the player is and what staff can do', () => {
    const onAction = vi.fn();
    render(<PlayerCardView card={playerCard()} busy={false} onAction={onAction} />);
    expect(screen.getByRole('heading', { name: 'pia17' })).toBeDefined();
    expect(screen.getByText(/Pia Muster · 17 ans · Niveau 01 Rookie/)).toBeDefined();
    expect(screen.getByText('★ 1205 VIP')).toBeDefined();
    expect(screen.getByText('Faire 20+ trois fois')).toBeDefined();
    expect(screen.getByText('21:15', { exact: false })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: bo.scan.card.checkIn }));
    expect(onAction).toHaveBeenLastCalledWith('check_in');

    const coffee = screen.getByRole('listitem', { name: 'Café offert' });
    fireEvent.click(coffee.querySelector('button')!);
    expect(onAction).toHaveBeenLastCalledWith('redeem', VOUCHER);
    const shot = screen.getByRole('listitem', { name: 'Shot offert' });
    expect(shot.querySelector('button')!.disabled).toBe(true);
    expect(shot.textContent).toContain('Dès 18 ans');
    expect(shot.textContent).toContain('Valable jusqu');
    expect(screen.queryByText(SHOT)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: bo.scan.card.validate }));
    expect(onAction).toHaveBeenLastCalledWith('validate', OBJ);
    expect(screen.getByText('2/5')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: bo.scan.card.addOne }));
    expect(onAction).toHaveBeenLastCalledWith('increment', COUNTER);
  });
  it('shows a checked-in player without a nickname, and empty sections', () => {
    const base = playerCard();
    render(
      <PlayerCardView
        card={{
          ...base,
          player: { ...base.player, nickname: null },
          checked_in: true,
          level: null,
          statuses: [],
          vouchers: [],
          staff_objectives: [],
          pending_claims: [],
        }}
        busy={false}
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Pia Muster' })).toBeDefined();
    expect(screen.getByText(`✓ ${bo.scan.card.checkedIn}`)).toBeDefined();
    expect(screen.getByText(bo.scan.card.noVouchers)).toBeDefined();
    expect(screen.getByText(bo.scan.card.noObjectives)).toBeDefined();
    expect(screen.queryByText(bo.scan.card.claims)).toBeNull();
    expect(screen.queryByText(bo.scan.card.today)).toBeNull();
  });
  it("lists the player's bookings of the day", () => {
    render(
      <PlayerCardView
        card={{
          ...playerCard(),
          today_bookings: [
            {
              id: 'b1',
              resource_name: 'T2',
              starts_at: '2026-12-04T18:00:00Z',
              ends_at: '2026-12-04T19:30:00Z',
              party_size: 4,
              status: 'arrived',
            },
          ],
        }}
        busy={false}
        onAction={vi.fn()}
      />,
    );
    const today = screen.getByRole('region', { name: bo.scan.card.today });
    expect(today.textContent).toContain('19:00–20:30 · T2 · 4 pers.');
    expect(today.textContent).toContain(bo.calendar.status.arrived);
  });
});

describe('ScanScreen', () => {
  const card = playerCard();
  // The card shows while its loading finishes; its buttons work once enabled.
  const ready = async (name: string) => {
    const button = (await screen.findByRole('button', { name })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    return button;
  };
  // A scanner that reads the code as soon as it is shown.
  const scanner = (code: string) => {
    const Fake = ({ onCode }: { onCode: (t: string) => void }) => (
      <button type="button" onClick={() => onCode(code)}>
        fake scan
      </button>
    );
    return Fake as never;
  };

  it('opens the card for a scanned code and acts with the same code', async () => {
    const open = vi.fn(async (): Promise<CardResult> => ({ ok: true, card }));
    const act = vi.fn(async (): Promise<CardResult> => ({
      ok: true,
      card: { ...card, checked_in: true },
      notice: bo.scan.card.checkedInDone,
    }));
    render(<ScanScreen open={open} act={act} Scanner={scanner(TOKEN)} />);
    expect(screen.getByText(bo.scan.intro)).toBeDefined();
    fireEvent.click(screen.getByText('fake scan'));
    expect(await screen.findByRole('heading', { name: 'pia17' })).toBeDefined();
    expect(open).toHaveBeenCalledWith(TOKEN);

    fireEvent.click(await ready(bo.scan.card.checkIn));
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      bo.scan.card.checkedInDone,
    );
    expect(act).toHaveBeenCalledWith(TOKEN, 'check_in', undefined);

    fireEvent.click(screen.getByRole('button', { name: bo.scan.again }));
    expect(screen.getByText('fake scan')).toBeDefined();
  });
  it('shows a read-only card without action buttons (staff tablets)', async () => {
    const open = vi.fn(async (): Promise<CardResult> => ({ ok: true, card }));
    render(<ScanScreen open={open} act={null} Scanner={scanner(TOKEN)} />);
    fireEvent.click(screen.getByText('fake scan'));
    const shown = await screen.findByRole('article');
    expect(within(shown).queryAllByRole('button')).toHaveLength(0);
    expect(within(shown).getByText(bo.scan.card.notCheckedIn)).toBeDefined();
    expect(screen.getByRole('button', { name: bo.scan.again })).toBeDefined();
  });
  it('asks for the PIN before each action on a tablet', async () => {
    const open = vi.fn(async (): Promise<CardResult> => ({ ok: true, card }));
    const act = vi
      .fn<(...a: unknown[]) => Promise<CardResult>>()
      .mockResolvedValueOnce({ ok: false, error: bo.device.pinWrong, rescan: false })
      .mockResolvedValueOnce({ ok: true, card, notice: bo.scan.card.checkedInDone })
      .mockResolvedValueOnce({ ok: false, error: bo.device.pinLocked, rescan: true });
    render(<ScanScreen open={open} act={act as never} needsPin Scanner={scanner(TOKEN)} />);
    fireEvent.click(screen.getByText('fake scan'));
    const pin = () => screen.getByLabelText(bo.device.confirmPin, { selector: 'input' });
    const submit = (value: string) => {
      fireEvent.change(pin(), { target: { value } });
      fireEvent.submit(screen.getByRole('form', { name: bo.device.confirmPin }));
    };

    fireEvent.click(await ready(bo.scan.card.checkIn));
    expect(act).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: bo.device.cancel }));
    expect(screen.queryByRole('form', { name: bo.device.confirmPin })).toBeNull();

    fireEvent.click(await ready(bo.scan.card.checkIn));
    submit('000001');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', bo.device.pinWrong);
    expect(act).toHaveBeenLastCalledWith(TOKEN, 'check_in', undefined, '000001');

    fireEvent.click(await ready(bo.scan.card.checkIn));
    submit('482915');
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      bo.scan.card.checkedInDone,
    );

    fireEvent.click(await ready(bo.scan.card.checkIn));
    submit('482915');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', bo.device.pinLocked);
    expect(screen.getByText('fake scan')).toBeDefined();
  });
  it('keeps the card when an action is refused', async () => {
    const act = vi.fn(async (): Promise<CardResult> => ({
      ok: false,
      error: 'Déjà utilisé',
      rescan: false,
    }));
    render(
      <ScanScreen open={async () => ({ ok: true, card })} act={act} Scanner={scanner(TOKEN)} />,
    );
    fireEvent.click(screen.getByText('fake scan'));
    fireEvent.click(await ready(bo.scan.card.checkIn));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Déjà utilisé');
    expect(screen.getByRole('heading', { name: 'pia17' })).toBeDefined();
  });
  it('goes back to scanning when the code is refused or expires', async () => {
    const act = vi.fn(async (): Promise<CardResult> => ({
      ok: false,
      error: 'Expiré',
      rescan: true,
    }));
    const open = vi
      .fn<() => Promise<CardResult>>()
      .mockResolvedValueOnce({ ok: false, error: 'Code invalide', rescan: true })
      .mockResolvedValue({ ok: true, card });
    render(<ScanScreen open={open} act={act} Scanner={scanner(TOKEN)} />);
    fireEvent.click(screen.getByText('fake scan'));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Code invalide');
    fireEvent.click(screen.getByText('fake scan'));
    fireEvent.click(await ready(bo.scan.card.checkIn));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Expiré');
    expect(screen.getByText('fake scan')).toBeDefined();
  });
});
