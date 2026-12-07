# Pasarela Legacy Ledger

**Donar en pesos, sin saber qué es una wallet.** Quien dona abre un enlace o escanea un QR, elige un monto en pesos y paga con PSE, Nequi o tarjeta. Por detrás, la pasarela convierte el aporte a USDC con la tasa en vivo de VANK (un anchor colombiano de Stellar que recibe pesos por PSE), lo deposita en la tesorería de la fundación en Stellar y lo registra con el contrato `budget-treasury` de [Truway](https://truway.gitbook.io/docs). La persona recibe un comprobante que cualquiera puede verificar contra la red.

Proyecto para el bounty **Pasarela de pagos** del hackathon Legacy Ledger (Truway × Comunidad JaveBlockchain, Stellar).

## Demo pública

- Panel de la fundación: https://legacy-ledger-pasarela.onrender.com
- Página de donación: https://legacy-ledger-pasarela.onrender.com/d/mercados-para-30-familias

Corre en el plan gratis de Render a partir de este repo ([`render.yaml`](render.yaml)) y no guarda secretos: al arrancar crea su propia cuenta de testnet con Friendbot y usa la tesorería publicada en [`deployments/testnet.json`](deployments/testnet.json).

- Si nadie la usa durante 15 minutos se apaga, y la primera visita tarda cerca de un minuto en despertarla.
- Su disco no es persistente. Al reiniciarse pierde los enlaces creados y los datos que no van a la red, como el monto en pesos y el medio de pago. Las donaciones siguen en Stellar: el panel las vuelve a leer de la red y cada comprobante se reconstruye desde su evento `project_funded`.

## Qué ve cada persona

| Quien dona | La fundación |
|---|---|
| Un enlace con la campaña, montos en pesos y el avance de la meta | Un panel con el saldo de su tesorería en pesos y en USDC |
| "Donas $100.000 · la fundación recibe US$28,30", con la tasa de VANK, la TRM y el costo de red | La lista de donaciones leída directamente de Stellar |
| Tres pasos de progreso y un comprobante con código `LL-XXXX-XXXX-XXXX` | Enlaces de pago con QR para WhatsApp o impresión |
| "✓ Verificado en Stellar": su navegador compara el hash de su código con el evento en la red | El enlace a su contrato de tesorería en Stellar Expert |
| Lo que costó su donación en la red (unos $34) | Cuánto cuesta recibir cada donación, comparado con una pasarela de pagos |

Quien dona nunca ve llaves, XLM, la palabra wallet ni pasos de firma. Las palabras USDC y Stellar solo aparecen en "¿Cómo funciona?" y en los detalles técnicos del comprobante.

## Cómo funciona una donación

```
Donante (pesos)                Pasarela (servidor)                       Stellar testnet
───────────────                ───────────────────                       ───────────────
Elige $50.000  ──► cotiza con VANK (SEP-38, en vivo) y la TRM oficial
Paga con PSE   ──► [SIMULADO] cobro aprobado
                   compra exactamente 14,19 USDC  ─────────────────────►  path payment XLM → USDC (DEX)
                   Truway fund(from, project, source, amount)  ─────────►  USDC → tesorería de la fundación
                                                                          evento project_funded
Comprobante    ◄── código LL-…, enlaces a las transacciones  ◄─────────  lectura del evento (RPC getEvents)
```

1. **Cotización.** La pasarela pide el precio en vivo a [VANK](https://vank.co/en/anchor-stellar), un anchor colombiano de Stellar, con su API de cotizaciones SEP-38 (`GET /price`, pesos por PSE → USDC). Es solo lectura: no mueve dinero ni necesita cuenta. Al lado muestra la TRM que publica la Superintendencia Financiera en [datos.gov.co](https://www.datos.gov.co/resource/32sa-8pi3.json), y la usa si VANK no responde. Los dólares se redondean hacia abajo al centavo, para que la fundación nunca reciba menos de lo que se mostró.
2. **Cobro en pesos (simulado).** En producción, el depósito PSE lo haría VANK por SEP-24 o SEP-6. En la demo se aprueba automáticamente.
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
| Lectura de donaciones y saldo desde la red | El depósito por PSE a través de VANK: su sandbox de testnet no respondió, así que no se ejecuta |
| Costo de red de cada donación (`fee_charged` de sus dos transacciones) | |
| Cotización de VANK (SEP-38 de producción, solo lectura) | |
| TRM oficial del día, leída en vivo de datos.gov.co | |

En producción, el cobro en pesos y la conversión a USDC los haría VANK (SEP-24 o SEP-6, con su cotización firme SEP-38), y la fundación retiraría a pesos con VANK a su llave Bre-B.

## Costos y proveedor de pagos locales

Lo caro de recibir donaciones digitales es pasar de pesos a la red, no la red. Por eso medimos los dos costos.

**La red Stellar.** Cada donación son dos transacciones: la compra de USDC y `fund()`. Juntas cuestan unos 0,08 a 0,10 XLM. Al precio de hoy son unos **$34 a $42 por donación**, sin importar el monto, y la pasarela los paga. El comprobante muestra lo que cobró la red en cada caso (`fee_charged`), convertido a pesos con el precio de XLM de CoinGecko.

**El cobro en pesos.** Proponemos a [VANK](https://vank.co/en/anchor-stellar): recibe pesos por PSE desde cualquier banco y entrega USDC en Stellar, y en sentido contrario paga a una llave Bre-B. Sirve a la vez para el cobro local y para el retiro de la fundación.

- Su cotización en vivo estuvo 0,29 % por encima de la TRM el 6 de diciembre de 2026.
- Su guía de integración indica una tarifa fija de $1.785 por depósito PSE, que su cotización SEP-38 no incluye.

Comparado con una pasarela que cobra un porcentaje ([tarifas de Wompi publicadas por Nequi](https://ayuda.nequi.com.co/hc/es/articles/38968957037069-Tarifas-de-la-app-Nequi-Negocios): 1,5 % Nequi o Bancolombia, 1,99 % tarjeta, 2,69 % PSE de otros bancos, más IVA):

| Donación | Esta pasarela (PSE con VANK + Stellar) | Pasarela por porcentaje |
|---:|---:|---:|
| $50.000 | $1.972 (3,9 %) | $893 a $1.601 |
| $100.000 | $2.117 (2,1 %) | $1.785 a $3.201 |
| $200.000 | $2.407 (1,2 %) | $3.570 a $6.402 |
| $500.000 | $3.277 (0,66 %) | $8.925 a $16.006 |

Con una tarifa fija, cuanto más grande la donación, más barata en proporción. Por debajo de unos $100.000, una pasarela por porcentaje cobra menos, pero el dinero se queda en pesos y sin registro público. El panel de la fundación muestra esta tabla con la tasa del momento.

Pendiente para producción: confirmar la tarifa con VANK, que pide registrar el dominio de la plataforma y certificar tres transacciones en su sandbox.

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
