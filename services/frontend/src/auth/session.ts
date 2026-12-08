// Access tokens stay in memory. The server restores the session using its HttpOnly cookie.
let accessToken: string | null = null;

export function readAccessToken() {
  return accessToken;
}

export function writeAccessToken(token: string | null) {
  accessToken = token;
}
