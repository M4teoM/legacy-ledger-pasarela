// Startup state. Locally, `npm run setup` writes data/state.json. On a fresh
// server (a public demo) there is none: the published foundation is read from
// deployments/testnet.json (public data only) and the gateway creates its own
// testnet account with Friendbot, so no secret ever lives in the repository.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { ROOT, loadState, saveState } from './config.mjs';
import { links } from './db.mjs';
import { createLink } from './links.mjs';
import { addUsdcTrustline, friendbot } from './stellar.mjs';

const DEPLOYMENT_FILE = resolve(ROOT, 'deployments', 'testnet.json');

function loadDeployment() {
  return existsSync(DEPLOYMENT_FILE) ? JSON.parse(readFileSync(DEPLOYMENT_FILE, 'utf8')) : null;
}

export async function bootState() {
  const existing = loadState();
  const deployment = loadDeployment();
  let state = existing;

  if (!state?.platform?.secret) {
    if (!deployment) {
      console.error('Falta data/state.json. Corre primero: npm run setup');
      process.exit(1);
    }
    console.log('Sin estado local: uso la fundación publicada y creo una cuenta de testnet para la pasarela…');
    const platform = Keypair.random();
    await friendbot(platform.publicKey());
    await addUsdcTrustline(platform);
    state = {
      network: deployment.network,
      createdAt: new Date().toISOString(),
      foundation: deployment.foundation,
      platform: { publicKey: platform.publicKey(), secret: platform.secret() },
      treasuryId: deployment.treasuryId,
      deployTx: deployment.deployTx,
      deployLedger: deployment.deployLedger,
    };
    saveState(state);
  }

  // Same titles give the same slugs, so the same on-chain project hashes.
  if (!links.all().length && deployment?.treasuryId === state.treasuryId) {
    for (const l of deployment.links || []) createLink(l);
  }
  return state;
}
