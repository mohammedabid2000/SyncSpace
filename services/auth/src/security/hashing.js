import crypto from 'node:crypto';
import argon2 from 'argon2';

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
};

const dummyHashPromise = argon2.hash(
  'syncspace-dummy-timing-shield-never-matched',
  ARGON2_OPTIONS,
);

export async function hashPassword(plainPassword) {
  return argon2.hash(plainPassword, ARGON2_OPTIONS);
}

export async function verifyPassword(storedHash, plainPassword) {
  if (!storedHash) {
    const dummyHash = await dummyHashPromise;
    await argon2.verify(dummyHash, plainPassword);
    return false;
  }

  try {
    return await argon2.verify(storedHash, plainPassword);
  } catch {
    return false;
  }
}

export function generateRefreshToken() {
  return crypto.randomBytes(64).toString('base64url');
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}