// Receipt: how the foundation spent this donation, read from Stellar.
import { api, cop, usd, date, esc } from '/assets/common.js';

const $ = (id) => document.getElementById(id);
const id = location.pathname.split('/').pop();

async function load() {
  let u;
  try {
    u = await api(`/api/donations/${id}/usage`);
  } catch {
    return;
  }
  $('usage').classList.remove('hidden');
  const used = Number(u.usedUsdc);
  const donated = Number(u.donatedUsdc);
  if (!u.payments.length) {
    $('usage-summary').textContent = `Tus ${usd(donated)} están en la tesorería de la fundación, esperando su primer pago. Cuando la fundación pague a un proveedor con ellos, lo verás aquí.`;
    $('usage-list').innerHTML = '';
    return;
  }
  const pct = Math.min(100, Math.round((used / donated) * 100));
  $('usage-summary').textContent = `La fundación ya usó ${usd(used)} de tus ${usd(donated)} (${pct} %). El resto sigue en su tesorería.`;
  $('usage-list').innerHTML = u.payments.map((p) => `<li style="border-top:1px solid var(--line);padding:12px 0">
      <strong>${esc(p.supplier || 'Pago a un proveedor')}</strong>${p.concept ? ` · ${esc(p.concept)}` : ''}<br>
      <small>${p.cop ? `${esc(cop(p.cop))} en pesos · ` : ''}${esc(usd(p.amount))} de tu donación · ${esc(date(p.closedAt))}${p.invoice ? ` · Factura ${esc(p.invoice)}` : ''}</small><br>
      <a href="${esc(p.txUrl)}" target="_blank" rel="noopener" class="hint">Ver el pago en el registro público ↗</a>
    </li>`).join('');
}

load();
