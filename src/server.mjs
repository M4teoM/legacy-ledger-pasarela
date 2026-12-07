import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import QRCode from 'qrcode';
import { PORT, PUBLIC_URL, ROOT, MIN_COP, MAX_COP, USDC_SAC } from './config.mjs';
import { bootState } from './bootstrap.mjs';
import { donations, links } from './db.mjs';
import { publicDonation, quote, resumePending, settleFees, startDonation, sourceRef, validateAmount } from './donations.mjs';
import { ANCHOR, CARD_GATEWAY_REFERENCE, costTable, gatewayCosts, xlmPriceCop } from './costs.mjs';
import { createLink } from './links.mjs';
import { spendRoutes } from './routes-spend.mjs';
import {
  accountUrl,
  contractUrl,
  fromStroops,
  hashId,
  projectFundedEvents,
  setViewSource,
  treasuryBalance,
  txUrl,
} from './stellar.mjs';
import { getTrm } from './trm.mjs';

const state = await bootState();
setViewSource(state.platform.publicKey);

const PUBLIC_DIR = join(ROOT, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000) throw Object.assign(new Error('Solicitud muy grande'), { status: 413 });
  }
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw Object.assign(new Error('JSON inválido'), { status: 400 });
  }
}

async function serveFile(res, file) {
  const path = normalize(join(PUBLIC_DIR, file));
  if (!path.startsWith(PUBLIC_DIR)) return send(res, 404, { error: 'No encontrado' });
  try {
    const body = await readFile(path);
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    send(res, 404, { error: 'No encontrado' });
  }
}

const linkUrl = (slug) => `${PUBLIC_URL}/d/${slug}`;

// A public demo spends a shared testnet float: cap writes per visitor.
const LIMITS = {
  donation: { max: 6, windowMs: 10 * 60 * 1000 },
  link: { max: 10, windowMs: 60 * 60 * 1000 },
  payout: { max: 6, windowMs: 10 * 60 * 1000 },
};
const hits = new Map();
function rateLimit(req, kind) {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
  const { max, windowMs } = LIMITS[kind];
  const key = `${kind}:${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    throw Object.assign(new Error('Demasiadas solicitudes seguidas. Intenta de nuevo en unos minutos.'), { status: 429 });
  }
  recent.push(now);
  hits.set(key, recent);
}

// On-chain reads are cached briefly so a busy demo does not hammer the RPC.
let chainCache = { at: 0, data: null };
async function chainSnapshot(force = false) {
  if (!force && chainCache.data && Date.now() - chainCache.at < 4000) return chainCache.data;
  const [events, balance] = await Promise.all([
    projectFundedEvents(state.treasuryId, state.deployLedger),
    treasuryBalance(state.treasuryId),
  ]);
  chainCache = { at: Date.now(), data: { events, balance: fromStroops(balance) } };
  return chainCache.data;
}

// Typical network fee of one donation in pesos: the median of what past
// donations really paid, or 0.1 XLM (a fund() call) before there are any.
async function networkFeeEstimateCop() {
  const paid = donations.all().map((d) => d.feeCop).filter((v) => v != null).sort((a, b) => a - b);
  if (paid.length) return paid[Math.floor(paid.length / 2)];
  const xlmCop = await xlmPriceCop();
  return xlmCop ? Math.max(1, Math.round(0.1 * xlmCop)) : null;
}

const sourceHashOf = (id) => hashId(sourceRef(id)).toString('hex');

// A free host can restart with an empty disk, losing the off-chain details
// (pesos, payment method). The donation itself is on Stellar, so a receipt is
// rebuilt from its project_funded event, found by the hash of its code.
async function donationFromChain(id) {
  const { events } = await chainSnapshot();
  const sourceHash = sourceHashOf(id);
  const ev = events.find((e) => e.source === sourceHash);
  if (!ev) return null;
  const link = links.all().find((l) => l.projectHash === ev.project);
  return {
    id,
    fromChain: true,
    status: 'done',
    linkTitle: link?.title || null,
    usdc: ev.amount,
    projectHash: ev.project,
    sourceHash,
    sourceRef: sourceRef(id),
    txs: { record: { hash: ev.txHash, url: txUrl(ev.txHash) } },
    createdAt: ev.closedAt,
    completedAt: ev.closedAt,
    foundation: state.foundation.name,
    treasuryUrl: contractUrl(state.treasuryId),
  };
}

function raisedByProject(events) {
  const out = {};
  for (const e of events) out[e.project] = (out[e.project] || 0) + Number(e.amount);
  return out;
}

const routes = [
  ['GET', /^\/$/, () => ({ file: 'index.html' })],
  ['GET', /^\/d\/([a-z0-9-]+)$/, () => ({ file: 'donate.html' })],
  ['GET', /^\/r\/(LL-[A-Z0-9-]+)$/, () => ({ file: 'receipt.html' })],

  ['GET', /^\/api\/health$/, async () => ({ ok: true, treasuryId: state.treasuryId })],

  ['GET', /^\/api\/config$/, async () => {
    const trm = await getTrm();
    const settled = donations.all().filter((d) => d.status === 'done' && d.feeCop != null);
    const donatedCop = settled.reduce((a, d) => a + d.cop, 0);
    const feesCop = settled.reduce((a, d) => a + d.feeCop, 0);
    const [sample, feeEstimate] = await Promise.all([quote(100000).catch(() => null), networkFeeEstimateCop()]);
    return {
      costs: {
        table: costTable([50000, 100000, 200000, 500000], {
          spreadPct: sample?.rateSource === ANCHOR.name ? sample.spreadPct : 0,
          networkFeeCop: feeEstimate,
        }),
        spreadPct: sample?.rateSource === ANCHOR.name ? sample.spreadPct : null,
        depositFeeCop: ANCHOR.depositFeeCop,
        networkFeeCop: feeEstimate,
        donations: settled.length,
        donatedCop,
        feesCop,
        avgFeeCop: settled.length ? Math.round(feesCop / settled.length) : null,
        feesPct: donatedCop ? Number(((feesCop / donatedCop) * 100).toFixed(3)) : null,
        gatewayCop: gatewayCosts(donatedCop),
        gatewaySource: CARD_GATEWAY_REFERENCE.source,
        anchor: { name: ANCHOR.name, url: ANCHOR.url },
      },
      foundation: state.foundation.name,
      treasuryId: state.treasuryId,
      treasuryUrl: contractUrl(state.treasuryId),
      deployTxUrl: txUrl(state.deployTx),
      platformUrl: accountUrl(state.platform.publicKey),
      admins: state.foundation.admins.map((a) => ({ publicKey: a.publicKey, url: accountUrl(a.publicKey) })),
      token: USDC_SAC,
      minCop: MIN_COP,
      maxCop: MAX_COP,
      trm,
    };
  }],

  ['GET', /^\/api\/quote$/, async (_req, _m, url) => {
    const cop = Number(url.searchParams.get('cop'));
    const err = validateAmount(cop);
    if (err) throw Object.assign(new Error(err), { status: 400 });
    const [q, feeCop] = await Promise.all([quote(cop), networkFeeEstimateCop()]);
    return { ...q, networkFeeCop: feeCop, gateway: gatewayCosts(cop) };
  }],

  ['GET', /^\/api\/links$/, async () => {
    const { events } = await chainSnapshot().catch(() => ({ events: [] }));
    const raised = raisedByProject(events);
    return links.all().map((l) => ({
      ...l,
      url: linkUrl(l.slug),
      raisedUsdc: (raised[l.projectHash] || 0).toFixed(2),
      donations: events.filter((e) => e.project === l.projectHash).length,
    }));
  }],

  ['POST', /^\/api\/links$/, async (req) => {
    rateLimit(req, 'link');
    const body = await readJson(req);
    const l = createLink(body);
    return { ...l, url: linkUrl(l.slug) };
  }],

  ['GET', /^\/api\/links\/([a-z0-9-]+)$/, async (_req, m) => {
    const l = links.get(m[1]);
    if (!l) throw Object.assign(new Error('Enlace no encontrado'), { status: 404 });
    const { events } = await chainSnapshot().catch(() => ({ events: [] }));
    const mine = events.filter((e) => e.project === l.projectHash);
    return {
      ...l,
      url: linkUrl(l.slug),
      foundation: state.foundation.name,
      raisedUsdc: mine.reduce((s, e) => s + Number(e.amount), 0).toFixed(2),
      donations: mine.length,
    };
  }],

  ['GET', /^\/api\/links\/([a-z0-9-]+)\/qr\.svg$/, async (_req, m) => {
    if (!links.get(m[1])) throw Object.assign(new Error('Enlace no encontrado'), { status: 404 });
    const svg = await QRCode.toString(linkUrl(m[1]), { type: 'svg', margin: 1, color: { dark: '#00203f', light: '#ffffff' } });
    return { raw: svg, type: 'image/svg+xml' };
  }],

  ['POST', /^\/api\/donations$/, async (req) => {
    rateLimit(req, 'donation');
    const body = await readJson(req);
    const d = await startDonation(
      { slug: body.slug, cop: Number(body.cop), method: body.method, displayName: body.displayName },
      { state },
    );
    return publicDonation(d);
  }],

  ['GET', /^\/api\/donations\/(LL-[A-Z0-9-]+)$/, async (_req, m) => {
    let d = donations.get(m[1]);
    if (!d) {
      const rebuilt = await donationFromChain(m[1]);
      if (!rebuilt) throw Object.assign(new Error('Comprobante no encontrado'), { status: 404 });
      return rebuilt;
    }
    if (d.status === 'done' && d.feeXlm == null) d = (await settleFees(d.id).catch(() => d)) || d;
    return {
      ...publicDonation(d),
      foundation: state.foundation.name,
      treasuryUrl: contractUrl(state.treasuryId),
      anchor: { name: ANCHOR.name, url: ANCHOR.url },
      gatewaySource: CARD_GATEWAY_REFERENCE.source,
    };
  }],

  // Independent check: read the event back from Stellar, not from our database.
  // The receipt code alone is enough, since the event's source is its SHA-256.
  ['GET', /^\/api\/donations\/(LL-[A-Z0-9-]+)\/onchain$/, async (_req, m) => {
    const { events } = await chainSnapshot(true);
    const ev = events.find((e) => e.source === sourceHashOf(m[1]));
    return { found: Boolean(ev), event: ev || null, sourceRef: sourceRef(m[1]), treasuryId: state.treasuryId };
  }],

  ['GET', /^\/api\/foundation$/, async () => {
    const { events, balance } = await chainSnapshot();
    const trm = await getTrm();
    const byHash = Object.fromEntries(links.all().map((l) => [l.projectHash, l.title]));
    const settled = donations.all().filter((d) => d.status === 'done' && d.feeCop != null);
    const donatedCop = settled.reduce((a, d) => a + d.cop, 0);
    const feesCop = settled.reduce((a, d) => a + d.feeCop, 0);
    const [sample, feeEstimate] = await Promise.all([quote(100000).catch(() => null), networkFeeEstimateCop()]);
    return {
      costs: {
        table: costTable([50000, 100000, 200000, 500000], {
          spreadPct: sample?.rateSource === ANCHOR.name ? sample.spreadPct : 0,
          networkFeeCop: feeEstimate,
        }),
        spreadPct: sample?.rateSource === ANCHOR.name ? sample.spreadPct : null,
        depositFeeCop: ANCHOR.depositFeeCop,
        networkFeeCop: feeEstimate,
        donations: settled.length,
        donatedCop,
        feesCop,
        avgFeeCop: settled.length ? Math.round(feesCop / settled.length) : null,
        feesPct: donatedCop ? Number(((feesCop / donatedCop) * 100).toFixed(3)) : null,
        gatewayCop: gatewayCosts(donatedCop),
        gatewaySource: CARD_GATEWAY_REFERENCE.source,
        anchor: { name: ANCHOR.name, url: ANCHOR.url },
      },
      foundation: state.foundation.name,
      treasuryId: state.treasuryId,
      treasuryUrl: contractUrl(state.treasuryId),
      balanceUsdc: balance,
      balanceCop: Math.round(Number(balance) * trm.value),
      trm,
      donations: events
        .slice()
        .reverse()
        .map((e) => ({ ...e, projectTitle: byHash[e.project] || 'Otro proyecto', txUrl: txUrl(e.txHash) })),
    };
  }],
];
routes.push(...spendRoutes({ state, readJson, rateLimit }));

const server = createServer(async (req, res) => {
  const url = new URL(req.url, PUBLIC_URL);
  try {
    if (req.method === 'GET' && url.pathname.startsWith('/assets/')) {
      return await serveFile(res, url.pathname.slice(1));
    }
    for (const [method, re, handler] of routes) {
      const m = url.pathname.match(re);
      if (!m || req.method !== method) continue;
      const out = await handler(req, m, url);
      if (out?.file) return await serveFile(res, out.file);
      if (out?.raw) return send(res, 200, out.raw, out.type);
      return send(res, 200, out);
    }
    send(res, 404, { error: 'No encontrado' });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    send(res, status, { error: status >= 500 ? 'Error interno, intenta de nuevo' : err.message });
  }
});

// Donations left half-way by a restart are finished, without buying twice.
if (state.platform?.secret) resumePending({ state });

// Donations made before fees were tracked get theirs read from the network.
(async () => {
  for (const d of donations.all()) {
    if (d.status === 'done' && d.feeXlm == null) await settleFees(d.id).catch(() => {});
  }
})();

server.listen(PORT, () => {
  console.log(`Pasarela lista en ${PUBLIC_URL}`);
  console.log(`  Panel de la fundación: ${PUBLIC_URL}/`);
  console.log(`  Tesorería Truway: ${contractUrl(state.treasuryId)}`);
});
