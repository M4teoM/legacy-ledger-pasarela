// Buys a USDC float for the gateway: `npm run float -- 50`. If the DEX has no
// liquidity during a live demo, donations are funded from this float.
import { Keypair } from '@stellar/stellar-sdk';
import { requireState } from '../src/config.mjs';
import { buyUsdc, txUrl, usdcBalance } from '../src/stellar.mjs';

const state = requireState();
const usdc = Number(process.argv[2] || 50).toFixed(2);
const platform = Keypair.fromSecret(state.platform.secret);
const buy = await buyUsdc(platform, usdc);
console.log(`Compra de ${usdc} USDC: ${txUrl(buy.hash)}`);
console.log(`Inventario de la pasarela: ${await usdcBalance(platform.publicKey())} USDC`);
