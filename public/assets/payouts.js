// Foundation panel: pay a supplier in pesos from the treasury, and list the
// payments read from Stellar.
import { api, cop, usd, dateShort, esc, short } from '/assets/common.js';

const $ = (id) => document.getElementById(id);
let steps = [];
let quoteTimer;
let quoteSeq = 0;
let ready = false;

const digits = (v) => Number(String(v).replace(/\D/g, '')) || 0;

async function loadLinks() {
  const list = await api('/api/links');
  const current = $('p-link').value;
  $('p-link').innerHTML = list.length
    ? list.map((l) => `<option value="${esc(l.slug)}">${esc(l.title)} · ${esc(usd(l.raisedUsdc))} recaudados</option>`).join('')
    : '<option value="">Primero crea un enlace y recibe donaciones</option>';
  if (current && list.some((l) => l.slug === current)) $('p-link').value = current;
}

function scheduleQuote() {
  clearTimeout(quoteTimer);
  quoteTimer = setTimeout(updateQuote, 300);
}

async function updateQuote() {
  const seq = ++quoteSeq;
  const amount = digits($('p-cop').value);
  ready = false;
  $('p-submit').disabled = true;
  $('p-error').textContent = '';
  if (!amount || !$('p-link').value) {
    $('p-usd').textContent = '—';
    $('p-available').textContent = '';
    return;
  }
  try {
    const q = await api(`/api/payouts/quote?cop=${amount}&slug=${encodeURIComponent($('p-link').value)}`);
    if (seq !== quoteSeq) return;
    $('p-usd').textContent = usd(q.usdc);
    $('p-rate').textContent = q.rateSource === 'TRM'
      ? `VANK no respondió: estimado con la TRM (${cop(q.trm)})`
      : `Cotización en vivo de VANK: ${cop(q.rate)} por dólar, comisión de VANK incluida${q.feeCop ? ` (${cop(q.feeCop)})` : ''}`;
    const enough = Number(q.availableUsdc) >= Number(q.usdc);
    $('p-available').textContent = `La campaña tiene ${usd(q.availableUsdc)} disponibles en ${q.donations} ${q.donations === 1 ? 'donación' : 'donaciones'}.`;
    if (!enough) $('p-error').textContent = 'La campaña no tiene fondos suficientes para este pago.';
    ready = enough;
    $('p-submit').disabled = !enough;
  } catch (e) {
    if (seq === quoteSeq) $('p-error').textContent = e.message;
  }
}

function renderSteps(current, status) {
  const idx = status === 'done' ? steps.length : steps.findIndex((s) => s.key === current);
  $('p-steps').innerHTML = steps.map((s, i) => {
    const cls = i < idx ? 'done' : i === idx ? 'active' : '';
    return `<li class="${cls}"><span class="dot" aria-hidden="true">${i < idx ? '✓' : i + 1}</span><span>${esc(s.label)}${i < idx ? '<span class="sr-only"> (listo)</span>' : ''}</span></li>`;
  }).join('');
}

function txLinks(p) {
  return p.parts.map((part, i) => {
    const t = part.txs;
    const a = (k, label) => (t[k] ? `<a href="${esc(t[k].url)}" target="_blank" rel="noopener">${label} ↗</a>` : '');
    const n = p.parts.length > 1 ? `Donación ${i + 1}: ` : '';
    return `<div class="hint">${n}${a('payProposal', 'Propuesta')} · ${a('payApproval', 'Aprobación y salida de USDC')} · ${a('budgetApproval', 'Presupuesto')}</div>`;
  }).join('');
}

function follow(id) {
  $('p-steps').classList.remove('hidden');
  const tick = async () => {
    try {
      const p = await api(`/api/payouts/${id}`);
      renderSteps(p.step, p.status);
      if (p.status === 'done') {
        const c = p.cost;
        const costLine = c?.totalCop != null
          ? `<p class="hint">Costo de este pago: ${esc(cop(c.totalCop))} (${esc(c.totalPct.toLocaleString('es-CO'))} %)${c.anchorFeeCop != null ? `: comisión de VANK ${esc(cop(c.anchorFeeCop))}` : ''}${c.networkFeeCop != null ? ` + red Stellar ${esc(cop(c.networkFeeCop))} por ${c.networkTxs} transacciones` : ''}.</p>`
          : '';
        $('p-result').innerHTML = `<p class="verified" style="margin-top:12px">✓ ${esc(p.supplier)} recibe ${esc(cop(p.cop))} (simulado)</p>${costLine}${txLinks(p)}`;
        $('pay-form').reset();
        $('p-account').value = '5195';
        $('p-usd').textContent = '—';
        $('p-rate').textContent = 'Cotización en vivo de VANK';
        $('p-available').textContent = '';
        loadPayouts();
        loadLinks();
        return;
      }
      if (p.status === 'failed') {
        $('p-error').textContent = p.error;
        $('p-submit').disabled = false;
        return;
      }
    } catch {}
    setTimeout(tick, 1000);
  };
  tick();
}

async function loadPayouts() {
  try {
    const [{ payments, steps: s, canPay, needsPin }, gov] = await Promise.all([api('/api/payouts'), api('/api/treasury/members')]);
    steps = s;
    if (needsPin && canPay && !$('p-pin')) {
      $('p-submit').insertAdjacentHTML('beforebegin', '<label for="p-pin">PIN de la fundación</label><input id="p-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="12" style="margin-bottom:12px">');
    }
    if (!canPay) {
      $('pay-form').querySelectorAll('input, select, button').forEach((el) => (el.disabled = true));
      $('p-error').textContent = 'Esta copia pública no tiene las llaves de los admins de la fundación: aquí se ven los pagos, pero solo se pueden hacer en la demo local.';
    }
    const admins = gov.members.map((m) => `<a href="${esc(m.url)}" target="_blank" rel="noopener" class="mono">${esc(short(m.address, 4))}</a> (${esc(m.role)})`).join(', ');
    $('governance').innerHTML = `Miembros de la tesorería, leídos del contrato: ${admins}. ${gov.gatewayIsMember ? '' : 'La pasarela no es miembro: puede depositar, pero no proponer ni aprobar pagos.'} Cada pago lo propone un admin y lo aprueba el otro.`;
    $('payouts').innerHTML = payments.length
      ? payments.map((p) => `<tr>
          <td class="date">${esc(dateShort(p.closedAt))}</td>
          <td>${esc(p.supplier || 'Pago a un proveedor')}<br><small>${esc(p.concept || p.projectTitle)}${p.invoice ? ` · Factura ${esc(p.invoice)}` : ''} · PUC ${esc(p.account)}</small></td>
          <td class="num">${p.cop ? `<strong>${esc(cop(p.cop))}</strong><br><small>${esc(usd(p.amount))}</small>` : `<strong>${esc(usd(p.amount))}</strong>`}${p.costCop != null ? `<br><small title="Comisión de VANK por el pago Bre-B${p.networkFeeCop != null ? ` y costo de la red Stellar (${cop(p.networkFeeCop)})` : ''}">costó ${esc(cop(p.costCop))}</small>` : ''}</td>
          <td><a href="${esc(p.txUrl)}" target="_blank" rel="noopener" class="mono">${esc(short(p.txHash, 4))} ↗</a></td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="empty">Todavía no hay pagos. Paga a un proveedor con las donaciones de una campaña.</td></tr>';
  } catch (e) {
    $('payouts').innerHTML = `<tr><td colspan="4" class="empty">No se pudo leer la red: ${esc(e.message)}</td></tr>`;
  }
}

$('p-cop').addEventListener('input', (e) => {
  const d = String(e.target.value).replace(/\D/g, '').slice(0, 9);
  e.target.value = d ? Number(d).toLocaleString('es-CO') : '';
  scheduleQuote();
});
$('p-link').addEventListener('change', scheduleQuote);

$('pay-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!ready) return;
  $('p-submit').disabled = true;
  $('p-error').textContent = '';
  $('p-result').innerHTML = '';
  try {
    const p = await api('/api/payouts', {
      method: 'POST',
      body: JSON.stringify({
        slug: $('p-link').value,
        supplier: $('p-supplier').value,
        taxId: $('p-taxid').value,
        brebKey: $('p-breb').value,
        invoice: $('p-invoice').value,
        concept: $('p-concept').value,
        account: $('p-account').value,
        cop: digits($('p-cop').value),
        pin: $('p-pin')?.value,
      }),
    });
    follow(p.id);
  } catch (err) {
    $('p-error').textContent = err.message;
    $('p-submit').disabled = false;
  }
});

loadLinks();
loadPayouts();
// New links created in the panel show up in the campaign list.
setInterval(loadLinks, 10000);
