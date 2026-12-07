import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Asset, Networks } from '@stellar/stellar-sdk';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const ROOT = root;
export const DATA_DIR = process.env.DATA_DIR || resolve(root, 'data');
export const STATE_FILE = resolve(DATA_DIR, 'state.json');
export const DB_FILE = resolve(DATA_DIR, 'db.json');
export const PORT = Number(process.env.PORT || 3000);
// Render sets RENDER_EXTERNAL_URL; elsewhere set PUBLIC_URL so QR codes point to the right host.
export const PUBLIC_URL = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;

export const NETWORK = {
  passphrase: Networks.TESTNET,
  rpcUrl: process.env.RPC_URL || 'https://soroban-testnet.stellar.org',
  horizonUrl: process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org',
  friendbotUrl: 'https://friendbot.stellar.org',
  explorer: 'https://stellar.expert/explorer/testnet',
};

// Circle's testnet USDC and its Stellar Asset Contract (the same token the
// Truway demo treasury uses, see truway-xyz/soroban-contracts deployments/testnet.json).
export const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
export const USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

// budget-treasury v0.4.0, already installed on testnet by Truway.
export const TREASURY_WASM_HASH = '183dd156444f4bd3a6073702e1eaf7df42ba4ec5720997429ab5cd793c6262ca';

// Donations are capped so the testnet float (Friendbot XLM) lasts the demo.
export const MIN_COP = 5_000;
export const MAX_COP = 2_000_000;

export function loadState() {
  if (!existsSync(STATE_FILE)) return null;
  return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
}

export function saveState(state) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
}

export function requireState() {
  const s = loadState();
  if (!s) {
    console.error('Falta data/state.json. Corre primero: npm run setup');
    process.exit(1);
  }
  return s;
}
