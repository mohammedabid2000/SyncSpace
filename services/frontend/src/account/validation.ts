// Limits match the auth service's schemas (services/auth/src/routes/auth.js).
export const USERNAME_MAX_LENGTH = 32;
export const EMAIL_MAX_LENGTH = 255;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export function validateEmail(value: string): string {
  const email = value.trim();
  return /^\S+@\S+\.\S+$/.test(email) && email.length <= EMAIL_MAX_LENGTH ? "" : "Enter a valid email";
}

export function validateUsername(value: string): string {
  return /^[A-Za-z0-9_]{3,32}$/.test(value.trim())
    ? ""
    : "Use 3 to 32 letters, numbers, or underscores";
}

export function validateNewPassword(value: string): string {
  if (value.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters`;
  if (value.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters`;
  return "";
}
