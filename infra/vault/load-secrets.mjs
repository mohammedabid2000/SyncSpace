// Container entrypoint for the services that need secrets.
// Reads this service's secrets from Vault with its own token, adds them to
// the environment, then runs the real command (the arguments), forwarding
// signals and its exit code. Secret values are never printed.
//
//   VAULT_ADDR         http://vault:8200
//   VAULT_SECRET_PATH  e.g. secret/data/auth (the KV v2 API path)
//   VAULT_TOKEN_FILE   file written by vault-init, mounted read-only
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const addr = process.env.VAULT_ADDR ?? 'http://vault:8200';
const path = process.env.VAULT_SECRET_PATH;
const tokenFile = process.env.VAULT_TOKEN_FILE ?? '/run/vault/token';
const [command, ...args] = process.argv.slice(2);
const ATTEMPTS = 30;

function fail(message) {
  console.error(`[vault] ${message}`);
  process.exit(1);
}

if (!path || !command) fail('VAULT_SECRET_PATH and a command to run are required');

let token;
try {
  token = readFileSync(tokenFile, 'utf8').trim();
} catch {
  fail(`cannot read the token file ${tokenFile}; has vault-init run?`);
}

async function readSecrets() {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetch(`${addr}/v1/${path}`, {
        headers: { 'X-Vault-Token': token },
      });
      if (response.ok) return (await response.json()).data.data;
      // A refused token will not get better by retrying.
      if (response.status === 403) fail(`permission denied for ${path}`);
      // 503 while Vault is still sealed.
      console.error(`[vault] ${path}: HTTP ${response.status}, retry ${attempt}/${ATTEMPTS}`);
    } catch {
      console.error(`[vault] cannot reach ${addr}, retry ${attempt}/${ATTEMPTS}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  fail(`gave up reading ${path}`);
}

const secrets = await readSecrets();
console.log(`[vault] loaded ${Object.keys(secrets).length} secrets from ${path}`);

const child = spawn(command, args, {
  stdio: 'inherit',
  env: { ...process.env, ...secrets },
});
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(signal, () => child.kill(signal));
}
child.on('error', (error) => fail(`cannot start ${command}: ${error.message}`));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
