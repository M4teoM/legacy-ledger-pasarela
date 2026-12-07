// Everything that touches the Stellar network lives here.
import { createHash, randomBytes } from 'node:crypto';
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { NETWORK, USDC, USDC_SAC, TREASURY_WASM_HASH } from './config.mjs';

export const horizon = new Horizon.Server(NETWORK.horizonUrl);
export const soroban = new rpc.Server(NETWORK.rpcUrl);

const STROOPS = 10_000_000n;

/** SHA-256 of an opaque identifier, as Truway expects for `project` and `source`. */
export function hashId(text) {
  return createHash('sha256').update(text, 'utf8').digest();
}

/** "12.3456789" -> 123456789n (7 decimals, truncating). */
export function toStroops(amount) {
  const [whole, frac = ''] = String(amount).split('.');
  return BigInt(whole) * STROOPS + BigInt((frac + '0000000').slice(0, 7));
}

/** 123456789n -> "12.3456789" */
export function fromStroops(value) {
  const v = BigInt(value);
  const sign = v < 0n ? '-' : '';
  const abs = v < 0n ? -v : v;
  return `${sign}${abs / STROOPS}.${(abs % STROOPS).toString().padStart(7, '0')}`;
}

export function txUrl(hash) {
  return `${NETWORK.explorer}/tx/${hash}`;
}
export function contractUrl(id) {
  return `${NETWORK.explorer}/contract/${id}`;
}
export function accountUrl(id) {
  return `${NETWORK.explorer}/account/${id}`;
}

export async function friendbot(publicKey) {
  const res = await fetch(`${NETWORK.friendbotUrl}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    const body = await res.text();
    if (!body.includes('createAccountAlreadyExist')) {
      throw new Error(`Friendbot ${res.status}: ${body.slice(0, 200)}`);
    }
  }
}

async function submitClassic(keypair, ops, memo) {
  const account = await horizon.loadAccount(keypair.publicKey());
  const builder = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 10),
    networkPassphrase: NETWORK.passphrase,
  });
  ops.forEach((op) => builder.addOperation(op));
  if (memo) builder.addMemo(memo);
  const tx = builder.setTimeout(60).build();
  tx.sign(keypair);
  try {
    const res = await horizon.submitTransaction(tx);
    return res.hash;
  } catch (err) {
    const codes = err?.response?.data?.extras?.result_codes;
    throw new Error(`Transacción rechazada: ${JSON.stringify(codes || err.message)}`);
  }
}

export async function addUsdcTrustline(keypair) {
  const account = await horizon.loadAccount(keypair.publicKey());
  const has = account.balances.some(
    (b) => b.asset_code === USDC.code && b.asset_issuer === USDC.issuer,
  );
  if (has) return null;
  return submitClassic(keypair, [Operation.changeTrust({ asset: USDC })]);
}

/** XLM needed to receive `usdc` USDC on the DEX right now. */
export async function quoteXlmForUsdc(usdc) {
  const res = await horizon.strictReceivePaths([Asset.native()], USDC, usdc).call();
  if (!res.records.length) throw new Error('No hay liquidez XLM→USDC en testnet en este momento');
  const best = res.records.reduce((a, b) =>
    Number(a.source_amount) <= Number(b.source_amount) ? a : b,
  );
  return { xlm: best.source_amount, path: best.path };
}

/**
 * Buys exactly `usdc` USDC with the platform's XLM through a path payment
 * to itself, allowing 3 % slippage over the current quote.
 */
export async function buyUsdc(keypair, usdc) {
  const quote = await quoteXlmForUsdc(usdc);
  const sendMax = (Number(quote.xlm) * 1.03).toFixed(7);
  const path = quote.path.map((p) =>
    p.asset_type === 'native' ? Asset.native() : new Asset(p.asset_code, p.asset_issuer),
  );
  const hash = await submitClassic(keypair, [
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax,
      destination: keypair.publicKey(),
      destAsset: USDC,
      destAmount: usdc,
      path,
    }),
  ]);
  return { hash, xlmQuoted: quote.xlm, sendMax };
}

export async function sendSoroban(keypair, op) {
  const account = await soroban.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: NETWORK.passphrase,
  })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const prepared = await soroban.prepareTransaction(tx);
  prepared.sign(keypair);
  const sent = await soroban.sendTransaction(prepared);
  if (sent.status === 'ERROR') {
    throw new Error(`Error enviando transacción: ${sent.errorResult?.toXDR('base64')}`);
  }
  for (let i = 0; i < 60; i++) {
    const got = await soroban.getTransaction(sent.hash);
    if (got.status === 'SUCCESS') {
      return { hash: sent.hash, ledger: got.ledger, returnValue: got.returnValue };
    }
    if (got.status === 'FAILED') throw new Error(`Transacción fallida: ${sent.hash}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Tiempo de espera agotado para ${sent.hash}`);
}

/** Deploys a new budget-treasury instance owned by the foundation's admins. */
export async function deployTreasury(deployer, adminPublicKeys) {
  const op = Operation.createCustomContract({
    address: Address.fromString(deployer.publicKey()),
    wasmHash: Buffer.from(TREASURY_WASM_HASH, 'hex'),
    salt: randomBytes(32),
    constructorArgs: [
      xdr.ScVal.scvVec(adminPublicKeys.map((a) => Address.fromString(a).toScVal())),
      Address.fromString(USDC_SAC).toScVal(),
      xdr.ScVal.scvSymbol('USDC'),
    ],
  });
  const res = await sendSoroban(deployer, op);
  return { contractId: Address.fromScVal(res.returnValue).toString(), ...res };
}

/** Truway `fund(from, project, source, amount)`: records the donation on the treasury. */
export async function fundTreasury(keypair, treasuryId, projectHash, sourceHash, amountStroops) {
  const op = new Contract(treasuryId).call(
    'fund',
    Address.fromString(keypair.publicKey()).toScVal(),
    xdr.ScVal.scvBytes(projectHash),
    xdr.ScVal.scvBytes(sourceHash),
    nativeToScVal(BigInt(amountStroops), { type: 'i128' }),
  );
  const res = await sendSoroban(keypair, op);
  return { hash: res.hash, ledger: res.ledger, funds: scValToNative(res.returnValue) };
}

export async function simulateView(contractId, method, args = []) {
  // Any funded account works as the simulation source; the platform account is used.
  const source = process.env.__VIEW_SOURCE;
  const account = await soroban.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK.passphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await soroban.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result.retval);
}

export function setViewSource(publicKey) {
  process.env.__VIEW_SOURCE = publicKey;
}

/** USDC held by the treasury contract, in stroops. */
export async function treasuryBalance(treasuryId) {
  return simulateView(USDC_SAC, 'balance', [Address.fromString(treasuryId).toScVal()]);
}

export async function treasuryMembers(treasuryId) {
  return simulateView(treasuryId, 'members');
}

/** Reads every `project_funded` event of the treasury from the network. */
export async function projectFundedEvents(treasuryId, startLedger) {
  const latest = await soroban.getLatestLedger();
  // Public RPC keeps about 7 days of events.
  const oldest = latest.sequence - 120_000;
  let start = Math.max(startLedger, oldest);
  const topic = xdr.ScVal.scvSymbol('project_funded').toXDR('base64');
  const out = [];
  let cursor;
  for (let page = 0; page < 20; page++) {
    const req = {
      filters: [{ type: 'contract', contractIds: [treasuryId], topics: [[topic, '*']] }],
      limit: 200,
    };
    if (cursor) req.cursor = cursor;
    else req.startLedger = start;
    const res = await soroban.getEvents(req);
    for (const e of res.events) {
      const value = scValToNative(e.value);
      out.push({
        txHash: e.txHash,
        ledger: e.ledger,
        closedAt: e.ledgerClosedAt,
        project: Buffer.from(scValToNative(e.topic[1])).toString('hex'),
        source: Buffer.from(value.source).toString('hex'),
        from: value.from,
        amount: fromStroops(value.amount),
        funds: fromStroops(value.funds),
      });
    }
    if (res.events.length < 200) break;
    cursor = res.cursor;
  }
  return out;
}

/** USDC the account holds (classic balance, 7 decimals as a string). */
export async function usdcBalance(publicKey) {
  const account = await horizon.loadAccount(publicKey);
  return account.balances.find((b) => b.asset_code === USDC.code && b.asset_issuer === USDC.issuer)?.balance ?? '0';
}

export async function xlmBalance(publicKey) {
  const account = await horizon.loadAccount(publicKey);
  return account.balances.find((b) => b.asset_type === 'native')?.balance ?? '0';
}

export { Keypair };
