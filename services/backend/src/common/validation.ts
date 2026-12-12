import { Transform } from 'class-transformer';

// Limits shared by the DTOs. They match the frontend forms and the auth
// service's schemas, so a request that skips the browser is held to the same rules.
export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,32}$/;
export const USERNAME_MESSAGE = 'username must be 3 to 32 letters, numbers or underscores';
export const EMAIL_MAX_LENGTH = 255;
export const DISPLAY_NAME_MAX_LENGTH = 100;
export const ROOM_NAME_MIN_LENGTH = 3;
export const ROOM_NAME_MAX_LENGTH = 40;
export const ROOM_DESCRIPTION_MAX_LENGTH = 500;

// An avatar is an inline image (the upload route accepts at most 256 KiB, about
// 350 000 characters once base64-encoded) or an empty string to remove it.
export const AVATAR_PATTERN = /^(data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2})?$/;
export const AVATAR_MAX_LENGTH = 400_000;
export const AVATAR_MESSAGE = 'avatar must be a JPEG, PNG or WebP image, or empty to remove it';

/** Trims strings before validation; other values pass through for the validators to reject. */
export const Trim = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));
