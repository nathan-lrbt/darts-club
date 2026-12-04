import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import type { Language } from '@dartclub/shared/i18n';
import type { ErrorMessage } from './authErrors';
import { supabase } from './supabase';

/** The player's own profile, as shown and edited in the app. */
export interface Profile {
  firstName: string;
  lastName: string;
  nickname: string | null;
  phone: string | null;
  language: Language;
  avatarPath: string | null;
  /** YYYY-MM-DD; shown only: players cannot change it. */
  birthdate: string;
}

/** What a player may change (the database refuses any other column). */
export type ProfileChanges = Pick<Profile, 'firstName' | 'lastName' | 'nickname' | 'phone'>;

export const AVATAR_BUCKET = 'avatars';
/** Avatars are stored as small square JPEGs, well under the bucket's 1 MiB limit. */
const AVATAR_SIZE = 512;
/** Signed links are short-lived: the bucket is private. */
const AVATAR_URL_SECONDS = 3600;

interface ProfileRow {
  first_name: string;
  last_name: string;
  nickname: string | null;
  phone: string | null;
  language: Language;
  avatar_path: string | null;
  birthdate: string;
}

const fromRow = (row: ProfileRow): Profile => ({
  firstName: row.first_name,
  lastName: row.last_name,
  nickname: row.nickname,
  phone: row.phone,
  language: row.language,
  avatarPath: row.avatar_path,
  birthdate: row.birthdate,
});

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Decodes standard base64 (padding and whitespace ignored) into bytes. */
export function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const char of clean) {
    value = (value << 6) | BASE64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = (value >> bits) & 0xff;
    }
  }
  return bytes;
}

/** A JPEG starts with FF D8 FF. */
export const isJpeg = (bytes: Uint8Array): boolean =>
  bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

/** "<player id>/<random>.jpg": a new name for each picture, in the player's own folder. */
export const newAvatarPath = (userId: string): string =>
  `${userId}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.jpg`;

/** Updates the caller's own row; zero rows (refused by the server) is an error too. */
async function updateOwn(userId: string, values: Record<string, unknown>): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update(values)
    .eq('id', userId)
    .select('id')
    .single();
  if (error) throw error;
}

/** Removes a previous picture; a failure only leaves an unused file behind. */
async function removeFile(path: string | null): Promise<void> {
  if (path) await supabase.storage.from(AVATAR_BUCKET).remove([path]);
}

export const profileApi = {
  async load(userId: string): Promise<Profile> {
    const { data, error } = await supabase
      .from('profiles')
      .select('first_name, last_name, nickname, phone, language, avatar_path, birthdate')
      .eq('id', userId)
      .single();
    if (error) throw error;
    return fromRow(data as ProfileRow);
  },

  async save(userId: string, changes: ProfileChanges): Promise<void> {
    await updateOwn(userId, {
      first_name: changes.firstName.trim(),
      last_name: changes.lastName.trim(),
      nickname: changes.nickname?.trim() || null,
      phone: changes.phone?.trim() || null,
    });
  },

  /** A temporary link to show an avatar; null when there is none or it cannot be read. */
  async avatarUrl(path: string | null): Promise<string | null> {
    if (!path) return null;
    const { data, error } = await supabase.storage
      .from(AVATAR_BUCKET)
      .createSignedUrl(path, AVATAR_URL_SECONDS);
    return error ? null : data.signedUrl;
  },

  /** Opens the photo library with a square crop; the picked file's local URI, or null. */
  async pickImage(): Promise<string | null> {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 1,
    });
    return result.canceled ? null : (result.assets[0]?.uri ?? null);
  },

  /**
   * Shrinks the picture, uploads it as a new file, points the profile to it, then
   * deletes the previous one. Returns the new path.
   */
  async uploadAvatar(userId: string, localUri: string, previous: string | null): Promise<string> {
    const context = ImageManipulator.manipulate(localUri);
    context.resize({ width: AVATAR_SIZE });
    // The bytes come back as base64: React Native's fetch cannot read local file:// URIs.
    const image = await (
      await context.renderAsync()
    ).saveAsync({
      format: SaveFormat.JPEG,
      compress: 0.8,
      base64: true,
    });
    const bytes = base64ToBytes(image.base64 ?? '');
    if (!isJpeg(bytes)) throw new Error('not_a_jpeg');
    const body = bytes.buffer as ArrayBuffer;
    const path = newAvatarPath(userId);
    const uploaded = await supabase.storage
      .from(AVATAR_BUCKET)
      .upload(path, body, { contentType: 'image/jpeg', upsert: false });
    if (uploaded.error) throw uploaded.error;
    try {
      await updateOwn(userId, { avatar_path: path });
    } catch (error) {
      await removeFile(path).catch(() => undefined);
      throw error;
    }
    await removeFile(previous).catch(() => undefined);
    return path;
  },

  async removeAvatar(userId: string, previous: string | null): Promise<void> {
    await updateOwn(userId, { avatar_path: null });
    await removeFile(previous).catch(() => undefined);
  },
};
export type ProfileApi = typeof profileApi;

/** Translation key for a refused profile change (constraint names from the database). */
export function profileErrorMessage(error: unknown): ErrorMessage {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  const text = typeof message === 'string' ? message : '';
  if (code === '23505' && text.includes('nickname')) return { key: 'profile.errors.nicknameTaken' };
  if (code === '23514' && text.includes('nickname')) {
    return { key: 'profile.errors.invalidNickname' };
  }
  if (code === '23514' && text.includes('phone')) return { key: 'auth.errors.invalidPhone' };
  return { key: 'profile.errors.saveFailed' };
}
