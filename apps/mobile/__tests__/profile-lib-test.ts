import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator } from 'expo-image-manipulator';
import {
  base64ToBytes,
  isJpeg,
  newAvatarPath,
  profileApi,
  profileErrorMessage,
} from '@/lib/profile';
import { supabase } from '@/lib/supabase';

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
// The start of a real JPEG (FF D8 FF E0 ...); jest.mock factories may only use `mock*` names.
const jpegBase64 = { value: '/9j/4AAQSkZJRg==' as string | undefined };
const mockJpeg = jpegBase64;
jest.mock('expo-image-manipulator', () => {
  const context = {
    resize: jest.fn(),
    renderAsync: jest.fn(async () => ({
      saveAsync: jest.fn(async () => ({
        uri: 'file:///small.jpg',
        width: 512,
        height: 512,
        base64: mockJpeg.value,
      })),
    })),
  };
  return {
    SaveFormat: { JPEG: 'jpeg' },
    ImageManipulator: { manipulate: jest.fn(() => context), __context: context },
  };
});

// A chainable query builder whose final result each test sets.
interface Query {
  result: { data: unknown; error: unknown };
  select: jest.Mock<Query>;
  update: jest.Mock<Query>;
  eq: jest.Mock<Query>;
  single: jest.Mock<Promise<Query['result']>>;
}
const query: Query = {
  result: { data: null, error: null },
  select: jest.fn(() => query),
  update: jest.fn(() => query),
  eq: jest.fn(() => query),
  single: jest.fn(async () => query.result),
};
const bucket = {
  upload: jest.fn(),
  remove: jest.fn(),
  createSignedUrl: jest.fn(),
};
jest.mock('@/lib/supabase', () => ({
  supabase: { from: jest.fn(), storage: { from: jest.fn() } },
}));

const picker = ImagePicker.launchImageLibraryAsync as jest.Mock;
const manipulate = ImageManipulator.manipulate as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  (supabase.from as jest.Mock).mockReturnValue(query);
  (supabase.storage.from as jest.Mock).mockReturnValue(bucket);
  query.result = { data: { id: 'user-1' }, error: null };
  bucket.upload.mockResolvedValue({ error: null });
  bucket.remove.mockResolvedValue({ error: null });
  mockJpeg.value = '/9j/4AAQSkZJRg==';
});

describe('profileApi', () => {
  it('loads the own profile', async () => {
    query.result = {
      data: {
        first_name: 'Pia',
        last_name: 'Muster',
        nickname: null,
        phone: '+41 79 000 00 00',
        language: 'en',
        avatar_path: 'user-1/a.jpg',
        birthdate: '2000-01-31',
      },
      error: null,
    };
    await expect(profileApi.load('user-1')).resolves.toEqual({
      firstName: 'Pia',
      lastName: 'Muster',
      nickname: null,
      phone: '+41 79 000 00 00',
      language: 'en',
      avatarPath: 'user-1/a.jpg',
      birthdate: '2000-01-31',
    });
    expect(supabase.from).toHaveBeenCalledWith('profiles');
    expect(query.eq).toHaveBeenCalledWith('id', 'user-1');
    const failure = { code: 'PGRST116' };
    query.result = { data: null, error: failure };
    await expect(profileApi.load('user-1')).rejects.toBe(failure);
  });

  it('saves the editable fields, trimmed, empty ones as null', async () => {
    await profileApi.save('user-1', {
      firstName: ' Pia ',
      lastName: 'Muster',
      nickname: '  ',
      phone: ' +41 79 123 45 67 ',
    });
    expect(query.update).toHaveBeenCalledWith({
      first_name: 'Pia',
      last_name: 'Muster',
      nickname: null,
      phone: '+41 79 123 45 67',
    });
    await profileApi.save('user-1', {
      firstName: 'Pia',
      lastName: 'Muster',
      nickname: 'piaM',
      phone: null,
    });
    expect(query.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ nickname: 'piaM', phone: null }),
    );
  });

  it('treats a refused update (no row) as an error', async () => {
    const refused = { code: 'PGRST116' };
    query.result = { data: null, error: refused };
    await expect(
      profileApi.save('user-2', { firstName: 'a', lastName: 'b', nickname: null, phone: null }),
    ).rejects.toBe(refused);
  });

  it('signs a short-lived link to an avatar', async () => {
    await expect(profileApi.avatarUrl(null)).resolves.toBeNull();
    bucket.createSignedUrl.mockResolvedValueOnce({
      data: { signedUrl: 'https://x/s' },
      error: null,
    });
    await expect(profileApi.avatarUrl('user-1/a.jpg')).resolves.toBe('https://x/s');
    expect(supabase.storage.from).toHaveBeenCalledWith('avatars');
    expect(bucket.createSignedUrl).toHaveBeenCalledWith('user-1/a.jpg', 3600);
    bucket.createSignedUrl.mockResolvedValueOnce({ data: null, error: new Error('denied') });
    await expect(profileApi.avatarUrl('user-1/a.jpg')).resolves.toBeNull();
  });

  it('picks a square picture from the library', async () => {
    picker.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///p.jpg' }] });
    await expect(profileApi.pickImage()).resolves.toBe('file:///p.jpg');
    expect(picker).toHaveBeenCalledWith(
      expect.objectContaining({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1] }),
    );
    picker.mockResolvedValueOnce({ canceled: true, assets: null });
    await expect(profileApi.pickImage()).resolves.toBeNull();
    picker.mockResolvedValueOnce({ canceled: false, assets: [] });
    await expect(profileApi.pickImage()).resolves.toBeNull();
  });

  it('uploads a resized copy as a new file, then removes the previous one', async () => {
    const path = await profileApi.uploadAvatar('user-1', 'file:///p.jpg', 'user-1/old.jpg');
    expect(manipulate).toHaveBeenCalledWith('file:///p.jpg');
    const saved = (await (ImageManipulator as unknown as { __context: { renderAsync: jest.Mock } })
      .__context.renderAsync.mock.results[0]!.value) as { saveAsync: jest.Mock };
    expect(saved.saveAsync).toHaveBeenCalledWith(expect.objectContaining({ base64: true }));
    expect(path).toMatch(/^user-1\/[a-z0-9]+\.jpg$/);
    expect(bucket.upload).toHaveBeenCalledWith(path, expect.any(ArrayBuffer), {
      contentType: 'image/jpeg',
      upsert: false,
    });
    const sent = new Uint8Array(bucket.upload.mock.calls[0][1] as ArrayBuffer);
    expect(Array.from(sent.slice(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect(query.update).toHaveBeenCalledWith({ avatar_path: path });
    expect(bucket.remove).toHaveBeenCalledWith(['user-1/old.jpg']);
  });

  it('never uploads something that is not a JPEG', async () => {
    mockJpeg.value = undefined;
    await expect(profileApi.uploadAvatar('user-1', 'file:///p.jpg', null)).rejects.toThrow(
      'not_a_jpeg',
    );
    mockJpeg.value = 'RmlsZSBub3QgZm91bmQ='; // "File not found"
    await expect(profileApi.uploadAvatar('user-1', 'file:///p.jpg', null)).rejects.toThrow(
      'not_a_jpeg',
    );
    expect(bucket.upload).not.toHaveBeenCalled();
  });

  it('stops when the upload is refused', async () => {
    const refused = new Error('too big');
    bucket.upload.mockResolvedValueOnce({ error: refused });
    await expect(profileApi.uploadAvatar('user-1', 'file:///p.jpg', null)).rejects.toBe(refused);
    expect(query.update).not.toHaveBeenCalled();
  });

  it('removes the new file when the profile cannot point to it', async () => {
    const refused = { code: '23514' };
    query.result = { data: null, error: refused };
    bucket.remove.mockRejectedValueOnce(new Error('offline'));
    await expect(profileApi.uploadAvatar('user-1', 'file:///p.jpg', null)).rejects.toBe(refused);
    const uploaded = bucket.upload.mock.calls[0][0] as string;
    expect(bucket.remove).toHaveBeenCalledWith([uploaded]);
  });

  it('removes the avatar', async () => {
    await profileApi.removeAvatar('user-1', 'user-1/a.jpg');
    expect(query.update).toHaveBeenCalledWith({ avatar_path: null });
    expect(bucket.remove).toHaveBeenCalledWith(['user-1/a.jpg']);
    await profileApi.removeAvatar('user-1', null);
    expect(bucket.remove).toHaveBeenCalledTimes(1);
  });

  it('keeps the change when the previous file cannot be deleted', async () => {
    bucket.remove.mockRejectedValue(new Error('offline'));
    await expect(
      profileApi.uploadAvatar('user-1', 'file:///p.jpg', 'user-1/old.jpg'),
    ).resolves.toMatch(/^user-1\//);
    await expect(profileApi.removeAvatar('user-1', 'user-1/a.jpg')).resolves.toBeUndefined();
  });

  it('names each picture differently, in the player folder', () => {
    expect(newAvatarPath('u')).toMatch(/^u\/[a-z0-9]{1,64}\.jpg$/);
    expect(newAvatarPath('u')).not.toBe(newAvatarPath('u'));
  });
});

describe('profileErrorMessage', () => {
  it.each([
    [
      { code: '23505', message: 'duplicate key ... "profiles_nickname_unique"' },
      'profile.errors.nicknameTaken',
    ],
    [
      { code: '23514', message: 'violates check constraint "profiles_nickname_check"' },
      'profile.errors.invalidNickname',
    ],
    [
      { code: '23514', message: 'violates check constraint "profiles_phone_check"' },
      'auth.errors.invalidPhone',
    ],
    [{ code: '23514' }, 'profile.errors.saveFailed'],
    [null, 'profile.errors.saveFailed'],
  ])('%j -> %s', (error, key) => {
    expect(profileErrorMessage(error)).toEqual({ key });
  });
});

describe('base64ToBytes', () => {
  it('decodes standard base64, with or without padding', () => {
    expect(Array.from(base64ToBytes(''))).toEqual([]);
    expect(Array.from(base64ToBytes('TQ=='))).toEqual([77]);
    expect(Array.from(base64ToBytes('TWE='))).toEqual([77, 97]);
    expect(Array.from(base64ToBytes('TWFu'))).toEqual([77, 97, 110]);
    expect(Array.from(base64ToBytes('/+8\nAA'))).toEqual([0xff, 0xef, 0x00]);
  });
  it('matches Node for random bytes', () => {
    const data = Uint8Array.from({ length: 1000 }, (_, i) => (i * 7919) % 256);
    expect(Array.from(base64ToBytes(Buffer.from(data).toString('base64')))).toEqual(
      Array.from(data),
    );
  });
  it('recognizes a JPEG', () => {
    expect(isJpeg(base64ToBytes('/9j/4AAQ'))).toBe(true);
    expect(isJpeg(base64ToBytes('RmlsZSBub3QgZm91bmQ='))).toBe(false);
    expect(isJpeg(new Uint8Array([0xff, 0xd8]))).toBe(false);
  });
});
