// One-time testnet setup: platform account, the foundation's two admins and
// the foundation's own Truway budget-treasury instance.
import { Keypair } from '@stellar/stellar-sdk';
import { loadState, saveState, STATE_FILE } from '../src/config.mjs';
import {
  addUsdcTrustline,
  contractUrl,
  deployTreasury,
  friendbot,
  txUrl,
} from '../src/stellar.mjs';

const force = process.argv.includes('--force');
const existing = loadState();
if (existing && !force) {
  console.log(`Ya existe ${STATE_FILE}. Tesorería: ${existing.treasuryId}`);
  console.log('Usa --force para crear una nueva fundación demo.');
  process.exit(0);
}

const platform = Keypair.random();
const admins = [Keypair.random(), Keypair.random()];

console.log('1/4 Fondeando cuentas de testnet con Friendbot…');
await friendbot(platform.publicKey());
for (const a of admins) await friendbot(a.publicKey());

console.log('2/4 Trustline USDC para la cuenta de la pasarela…');
const trustHash = await addUsdcTrustline(platform);

console.log('3/4 Desplegando la tesorería Truway (budget-treasury v0.4.0) de la fundación…');
const deploy = await deployTreasury(platform, admins.map((a) => a.publicKey()));

const state = {
  network: 'testnet',
  createdAt: new Date().toISOString(),
  foundation: {
    name: process.env.FOUNDATION_NAME || 'Fundación Semillas del Cerro',
    admins: admins.map((a) => ({ publicKey: a.publicKey(), secret: a.secret() })),
  },
  platform: { publicKey: platform.publicKey(), secret: platform.secret() },
  treasuryId: deploy.contractId,
  deployTx: deploy.hash,
  deployLedger: deploy.ledger,
  trustlineTx: trustHash,
};
saveState(state);

console.log('4/4 Listo.');
console.log(`  Tesorería: ${contractUrl(deploy.contractId)}`);
console.log(`  Despliegue: ${txUrl(deploy.hash)}`);
console.log(`  Estado guardado en ${STATE_FILE} (contiene llaves de testnet, no se sube al repo).`);
