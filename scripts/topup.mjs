// Refills the platform's testnet XLM float: Friendbot funds a throwaway
// account that is then merged into the platform account (+~10,000 XLM).
import { Keypair, Operation, TransactionBuilder, BASE_FEE } from '@stellar/stellar-sdk';
import { NETWORK, requireState } from '../src/config.mjs';
import { friendbot, horizon, txUrl, xlmBalance } from '../src/stellar.mjs';

const state = requireState();
const temp = Keypair.random();
await friendbot(temp.publicKey());
const account = await horizon.loadAccount(temp.publicKey());
const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK.passphrase })
  .addOperation(Operation.accountMerge({ destination: state.platform.publicKey }))
  .setTimeout(60)
  .build();
tx.sign(temp);
const res = await horizon.submitTransaction(tx);
console.log(`Recarga: ${txUrl(res.hash)}`);
console.log(`Saldo de la pasarela: ${await xlmBalance(state.platform.publicKey)} XLM`);
