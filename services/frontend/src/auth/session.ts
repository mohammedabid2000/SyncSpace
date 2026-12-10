let accessToken: string | null = null;

export function readAccessToken() {
  return accessToken;
}

export function writeAccessToken(token: string | null) {
  accessToken = token;
}
