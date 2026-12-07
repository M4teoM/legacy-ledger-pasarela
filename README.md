# Pasarela Legacy Ledger

**Donar en pesos, sin saber qué es una wallet.** Quien dona abre un enlace o escanea un QR, elige un monto en pesos y paga con PSE, Nequi o tarjeta. Por detrás, la pasarela convierte el aporte a USDC con la TRM oficial, lo deposita en la tesorería de la fundación en Stellar y lo registra con el contrato `budget-treasury` de [Truway](https://truway.gitbook.io/docs). La persona recibe un comprobante que cualquiera puede verificar contra la red.

Proyecto para el bounty **Pasarela de pagos** del hackathon Legacy Ledger (Truway × Comunidad JaveBlockchain, Stellar).

## Qué ve cada persona

| Quien dona | La fundación |
|---|---|
| Un enlace con la campaña, montos en pesos y el avance de la meta | Un panel con el saldo de su tesorería en pesos y en USDC |
| "Donas $50.000 · la fundación recibe US$14,19 · TRM del día" | La lista de donaciones leída directamente de Stellar |
| Tres pasos de progreso y un comprobante con código `LL-XXXX-XXXX-XXXX` | Enlaces de pago con QR para WhatsApp o impresión |
| "✓ Verificado en Stellar": su navegador compara el hash de su código con el evento en la red | El enlace a su contrato de tesorería en Stellar Expert |

Quien dona nunca ve llaves, XLM, la palabra wallet ni pasos de firma. Las palabras USDC y Stellar solo aparecen en "¿Cómo funciona?" y en los detalles técnicos del comprobante.

## Cómo funciona una donación

```
Donante (pesos)                Pasarela (servidor)                       Stellar testnet
───────────────                ───────────────────                       ───────────────
Elige $50.000  ──► cotiza con la TRM oficial (datos.gov.co)
Paga con PSE   ──► [SIMULADO] cobro aprobado
                   compra exactamente 14,19 USDC  ─────────────────────►  path payment XLM → USDC (DEX)
                   Truway fund(from, project, source, amount)  ─────────►  USDC → tesorería de la fundación
                                                                          evento project_funded
Comprobante    ◄── código LL-…, enlaces a las transacciones  ◄─────────  lectura del evento (RPC getEvents)
```

1. **Cotización.** La tasa viene de la TRM que publica la Superintendencia Financiera en [datos.gov.co](https://www.datos.gov.co/resource/32sa-8pi3.json). Los pesos se convierten a dólares redondeando hacia abajo al centavo, para que la fundación nunca reciba menos de lo que se mostró.
2. **Cobro en pesos (simulado).** Aquí iría la confirmación de PSE, Nequi o una pasarela local. En la demo se aprueba automáticamente.
3. **Conversión.** La cuenta de la pasarela compra en el DEX de Stellar exactamente los USDC que corresponden, con un `pathPaymentStrictReceive` y un margen de deslizamiento del 3 %.
4. **Registro en Truway.** La pasarela llama a `fund(from, project, source, amount)` en la instancia `budget-treasury` de la fundación. El contrato mueve el USDC a la tesorería y emite `project_funded`.
   - `project` = SHA-256 de `pasarela:proyecto:<slug-del-enlace>`
   - `source` = SHA-256 de `pasarela:donacion:<código-del-comprobante>`
   - Nunca se publican nombres ni datos personales: solo hashes opacos, como pide el estándar *Proof of Spend*.
5. **Verificación.** El comprobante consulta el evento en la red (no en nuestra base de datos), calcula en el navegador el SHA-256 del código y compara `source`, `project` y el monto.

La tesorería es **de la fundación**: un contrato `budget-treasury` v0.4.0 propio, desplegado desde el WASM que Truway ya instaló en testnet (`183dd156…262ca`) y con dos admins de la fundación. La pasarela no es miembro de la tesorería: puede depositar, pero no puede mover ni gastar los fondos.

## Qué es real y qué es simulado

| Real, en Stellar testnet | Simulado |
|---|---|
| Despliegue de la tesorería Truway de la fundación | El cobro en pesos (PSE, Nequi o tarjeta): no se mueve dinero real |
| Compra de USDC en el DEX (path payment XLM → USDC) | El retiro a cuenta bancaria de la fundación (botón deshabilitado) |
| `fund()` en la tesorería y el evento `project_funded` | Los XLM de la pasarela salen de Friendbot (testnet) |
| Lectura de donaciones y saldo desde la red | |
| TRM oficial del día, leída en vivo de datos.gov.co | |

En producción, el cobro en pesos y la conversión a USDC los haría un anchor regulado (SEP-24 o SEP-38) o un proveedor de pagos local, y el retiro a pesos usaría un anchor del lado de la fundación.

## Probarlo

Necesitas Node.js 20 o superior. No hace falta Rust ni la CLI de Stellar.

```bash
git clone https://github.com/M4teoM/legacy-ledger-pasarela
cd legacy-ledger-pasarela
npm install
npm run setup     # crea las cuentas de testnet y despliega la tesorería de la fundación (~20 s)
npm start         # http://localhost:3000
```

1. Abre http://localhost:3000. Es el panel de la fundación.
2. Crea un enlace de pago (por ejemplo "Mercados para 30 familias", meta $2.000.000) y pulsa **Abrir**.
3. Elige un monto, un medio de pago y pulsa **Donar**. En unos 10 segundos llegas al comprobante con "✓ Verificado en Stellar".
4. Pulsa **Ver el registro público**. En Stellar Expert verás la llamada `fund(...)` al contrato de la fundación con el monto. Los eventos `project_funded` aparecen en la pestaña **Events** del contrato (el botón "Tesorería en Stellar" del panel abre directamente esa pestaña).
5. Vuelve al panel: la donación aparece leída de la red y el saldo de la tesorería subió.

Otros comandos:

```bash
npm run donate -- 80000   # donación de punta a punta desde la terminal
npm test                  # pruebas unitarias (montos, TRM, hashes, límites)
npm run topup             # recarga ~10.000 XLM de testnet a la cuenta de la pasarela
```

Para escanear el QR desde un celular en la misma red Wi-Fi, arranca con la IP de tu computador:

```bash
PUBLIC_URL=http://192.168.1.50:3000 npm start
```

`npm run setup` guarda las llaves de testnet en `data/state.json`, y las donaciones en `data/db.json`. Esa carpeta no se sube al repo.

## Evidencia en testnet

Instancia de la demo, creada el 6 de diciembre de 2026:

- Tesorería de la fundación (Truway `budget-treasury` v0.4.0): [`CAJGQF4V…EZXX`](https://stellar.expert/explorer/testnet/contract/CAJGQF4VPIR5OAQFRI6DUPNURQ6VXCJOLZUSTSE6GTJEWUNNBGFWEZXX) · [sus eventos `project_funded`](https://stellar.expert/explorer/testnet/contract/CAJGQF4VPIR5OAQFRI6DUPNURQ6VXCJOLZUSTSE6GTJEWUNNBGFWEZXX?filter=events)
- Despliegue con dos admins de la fundación: [`848f5a06…`](https://stellar.expert/explorer/testnet/tx/848f5a066feba3e24c078104fd9861ce998d30913c41195018df64f71e5e7aa9)
- Donación `LL-2VU2-QJPR-LUXX` de $50.000 por Nequi (simulado) = 14,19 USDC con TRM 3.523,12:
  - compra de USDC: [`4dcc0664…`](https://stellar.expert/explorer/testnet/tx/4dcc0664cc3d9352f4c80e7b4146f49255ae11b4dff6573c12496fe9c1545585)
  - `fund()` y `project_funded`: [`7218cd1a…`](https://stellar.expert/explorer/testnet/tx/7218cd1ae3ecf79236c894f2ff4d365b7a39ad8b6f94964359f9d3c174d1bee1)

## Estructura

```
src/
  server.mjs      API HTTP y páginas (sin framework)
  donations.mjs   flujo de la donación: cotizar, cobrar (simulado), convertir, registrar
  stellar.mjs     Stellar: path payment, despliegue, fund(), lectura de eventos
  trm.mjs         TRM oficial y conversión pesos → USDC
  links.mjs       enlaces de pago
  db.mjs          almacenamiento local en JSON (fuera de la cadena)
public/
  index.html      panel de la fundación
  donate.html     página de donación
  receipt.html    comprobante verificable
scripts/          setup, donación por terminal, recarga de XLM
test/             pruebas unitarias (node:test)
```

Única dependencia de Stellar: `@stellar/stellar-sdk`. El contrato es el de [truway-xyz/soroban-contracts](https://github.com/truway-xyz/soroban-contracts) (Apache-2.0); este repo no lo modifica.

## Límites conocidos

- Solo testnet. Monto por donación entre $5.000 y $2.000.000 para que el XLM de Friendbot alcance.
- El panel de la fundación no tiene inicio de sesión: es una demo.
- Las donaciones se procesan una a la vez porque las firma la misma cuenta.
- El RPC público guarda unos 7 días de eventos. Para un historial más largo haría falta un indexador o la API de Truway.
- Las donaciones registradas aquí no aparecen en el panel de Truway: la API pública de Truway es de solo lectura y no tiene un endpoint para registrar donaciones. El registro es el evento `project_funded` del estándar en la tesorería de la fundación.

## Licencia

Apache-2.0
