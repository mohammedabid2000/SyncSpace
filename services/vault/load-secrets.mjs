import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const addr = process.env.VAULT_ADDR ?? 'http://vault:8200';
const secretPath = process.env.VAULT_SECRET_PATH;
const tokenFile = process.env.VAULT_TOKEN_FILE ?? '/run/vault/token';
const [cmd, ...args] = process.argv.slice(2);

const token = readFileSync(tokenFile, 'utf8').trim();

const response = await fetch(`${addr}/v1/${secretPath}`, {
  headers: { 'X-Vault-Token': token },
});

if (!response.ok) {
  console.error(`[vault] Failed to read ${secretPath}: HTTP ${response.status}`);
  process.exit(1);
}

const body = await response.json();
const secrets = body.data.data;

console.log(`[vault] loaded ${Object.keys(secrets).length} secrets from ${secretPath}`);

const child = spawn(cmd, args, {
  stdio: 'inherit',
  env: { ...process.env, ...secrets },
});

process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));
child.on('exit', (code) => process.exit(code ?? 1));
