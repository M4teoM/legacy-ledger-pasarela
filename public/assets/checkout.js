// Simulated checkout in pesos: what a donor would see with PSE, Nequi or a
// card. No money moves and nothing typed here leaves the browser.
import { cop, esc } from '/assets/common.js';

const BANKS = ['Bancolombia', 'Banco de Bogotá', 'Davivienda', 'BBVA Colombia', 'Banco de Occidente', 'Banco Popular', 'Scotiabank Colpatria', 'Banco Caja Social', 'Nu Colombia'];

const style = document.createElement('style');
style.textContent = `
  dialog.checkout { border: 0; border-radius: var(--radius); padding: 0; width: min(420px, calc(100vw - 32px)); box-shadow: 0 20px 60px rgba(0,0,0,.25); color: var(--ink); }
  dialog.checkout::backdrop { background: rgba(0, 32, 63, .55); }
  .checkout header { padding: 16px 20px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  .checkout header strong { font-size: 1.05rem; }
  .checkout .body { padding: 20px; }
  .checkout .amount { font-size: 1.8rem; font-weight: 700; letter-spacing: -.02em; color: var(--navy); margin: 4px 0 12px; }
  .checkout .sim { font-size: .8rem; background: var(--warn-bg); color: var(--warn-ink); border-radius: 99px; padding: 3px 10px; white-space: nowrap; }
  .checkout .card-test { border: 1px solid var(--line); border-radius: 12px; padding: 14px; font-family: var(--mono); margin: 12px 0; }
  .checkout .row { display: flex; gap: 8px; margin-top: 16px; }
  .checkout .row > * { flex: 1; }
  .checkout .spin { display: inline-block; width: 18px; height: 18px; border: 2px solid var(--line); border-top-color: var(--brand); border-radius: 50%; animation: co-spin .8s linear infinite; vertical-align: middle; margin-right: 8px; }
  @keyframes co-spin { to { transform: rotate(360deg); } }
`;
document.head.append(style);

const TITLES = { pse: 'PSE · Pagos Seguros en Línea', nequi: 'Nequi', card: 'Pago con tarjeta' };

/** Shows the checkout for `method`; resolves true when the donor approves, false if they cancel. */
export function checkout({ method, amount, foundation }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'checkout';
    dlg.setAttribute('aria-labelledby', 'co-title');
    document.body.append(dlg);

    const done = (ok) => {
      dlg.close();
      dlg.remove();
      resolve(ok);
    };
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(false);
    });

    const frame = (inner) => {
      dlg.innerHTML = `<header><strong id="co-title">${esc(TITLES[method])}</strong><span class="sim">Simulado</span></header>
        <div class="body"><div class="muted" style="font-size:.9rem">Donación a ${esc(foundation)}</div><div class="amount">${esc(cop(amount))}</div>${inner}</div>`;
      dlg.querySelector('[data-cancel]')?.addEventListener('click', () => done(false));
    };
    const buttons = (label) => `<div class="row"><button type="button" class="btn-ghost" data-cancel>Cancelar</button><button type="button" data-ok>${esc(label)}</button></div>`;

    const approving = (text) => {
      frame(`<p aria-live="polite"><span class="spin" aria-hidden="true"></span>${esc(text)}</p>`);
      setTimeout(() => done(true), 1400);
    };

    if (method === 'pse') {
      frame(`<label for="co-bank" style="margin-top:0">¿Desde qué banco pagas?</label>
        <select id="co-bank">${BANKS.map((b) => `<option>${esc(b)}</option>`).join('')}</select>
        <p class="hint">Te llevamos a tu banco para aprobar el pago. En esta demo no sales de la página.</p>${buttons('Continuar a mi banco')}`);
      dlg.querySelector('[data-ok]').addEventListener('click', () => {
        const bank = dlg.querySelector('#co-bank').value;
        frame(`<p><strong>${esc(bank)}</strong> · Sucursal virtual</p>
          <p class="muted" style="font-size:.92rem">Vas a pagar ${esc(cop(amount))} por PSE a ${esc(foundation)}.</p>${buttons('Aprobar pago')}`);
        dlg.querySelector('[data-ok]').addEventListener('click', () => approving(`${bank} está aprobando tu pago…`));
      });
    } else if (method === 'nequi') {
      frame(`<label for="co-phone" style="margin-top:0">Tu número de celular Nequi</label>
        <input id="co-phone" inputmode="tel" autocomplete="tel-national" maxlength="10" placeholder="300 123 4567">
        <p class="hint">Solo se usa en esta pantalla: no se guarda ni se envía.</p>
        <div class="error" id="co-err" role="alert"></div>${buttons('Enviar notificación')}`);
      dlg.querySelector('[data-ok]').addEventListener('click', () => {
        const phone = dlg.querySelector('#co-phone').value.replace(/\D/g, '');
        if (!/^3\d{9}$/.test(phone)) {
          dlg.querySelector('#co-err').textContent = 'Escribe un celular de 10 dígitos que empiece por 3.';
          return;
        }
        frame(`<p>Te enviamos una notificación a tu Nequi terminado en <strong>${esc(phone.slice(-4))}</strong>. Ábrela y acepta el pago.</p>${buttons('Ya la acepté')}`);
        dlg.querySelector('[data-ok]').addEventListener('click', () => approving('Confirmando con Nequi…'));
      });
    } else {
      frame(`<div class="card-test">Tarjeta de prueba<br>•••• •••• •••• 4242 · 12/30</div>
        <p class="hint">En la demo se usa siempre esta tarjeta de prueba: no escribas datos de una tarjeta real.</p>${buttons(`Pagar ${cop(amount)}`)}`);
      dlg.querySelector('[data-ok]').addEventListener('click', () => approving('Autorizando con tu banco…'));
    }

    dlg.showModal();
    dlg.querySelector('select, input, [data-ok]')?.focus();
  });
}
