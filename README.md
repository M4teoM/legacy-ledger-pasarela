# Pasarela Legacy Ledger

**Donar en pesos, sin saber qué es una wallet.** Quien dona abre un enlace o escanea un QR, elige un monto en pesos y paga con PSE, Nequi o tarjeta. Por detrás, la pasarela convierte el aporte a USDC con la tasa en vivo de VANK (un anchor colombiano de Stellar que recibe pesos por PSE), lo deposita en la tesorería de la fundación en Stellar y lo registra con el contrato `budget-treasury` de [Truway](https://truway.gitbook.io/docs). La persona recibe un comprobante que cualquiera puede verificar contra la red.

Proyecto para el bounty **Pasarela de pagos** del hackathon Legacy Ledger (Truway × Comunidad JaveBlockchain, Stellar).

## Demo pública

- **Video de la demo (2:54): https://youtu.be/PjgltxEOeuw**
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
| "✓ Verificado en el registro público": su navegador compara el hash de su código con el evento en Stellar | El enlace a su contrato de tesorería en Stellar Expert |
| Lo que costó su donación en la red (unos $34) | Cuánto cuesta recibir cada donación, comparado con una pasarela de pagos |
| "Así se usó tu donación": a qué proveedor se pagó, cuánto en pesos y con qué factura | Un formulario para pagar a un proveedor en pesos con las donaciones de una campaña, aprobado por sus dos admins |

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

## Cómo la fundación usa las donaciones: pagos a proveedores en pesos

La fundación no retira las donaciones a ciegas: le paga a un proveedor (el mercado, el vivero, la ferretería) con las donaciones de una campaña, en pesos y con la factura como soporte. El pago usa las reglas del contrato `budget-treasury` de Truway, así que nadie puede gastar solo.

```
Fundación (panel)                    Pasarela (servidor)                          Stellar testnet
─────────────────                    ───────────────────                          ───────────────
Paga $50.000 a un proveedor  ──►  cotiza con VANK (SEP-38, USDC → COP por Bre-B)
                                  reparte el pago entre las donaciones de la campaña
                                  admin 1: propose(SetBudget)   admin 2: approve  ──►  budget_set
                                  admin 1: propose(Pay)         admin 2: approve  ──►  payment_executed
                                                                                       USDC → cuenta de VANK
                                  [SIMULADO] VANK paga $50.000 a la llave Bre-B
Donante (comprobante)        ◄──  "Así se usó tu donación"  ◄──────────────────────  lectura del evento
```

1. **Cotización de salida.** VANK cotiza en vivo cuántos USDC necesita para entregar esos pesos por Bre-B, con su comisión incluida (`GET /price` con `buy_asset=iso4217:COP` y `buy_delivery_method=breb`). Los USDC se redondean hacia arriba al centavo, para que el proveedor reciba al menos lo facturado. Si VANK no responde, se estima con la TRM.
2. **De qué donaciones sale.** En la tesorería, cada donación es una fuente (`source`) con sus propios fondos para el proyecto (`funds(project, source)`). El pago se reparte entre las donaciones de la campaña que todavía tienen saldo, de la más antigua a la más reciente.
3. **Presupuesto.** Por cada donación, el admin 1 propone una línea `SetBudget` (plan de cuentas `CO_PUC`, la cuenta que indique la fundación, en `USDC`) y el admin 2 la aprueba.
4. **Pago.** El admin 1 propone `Pay` con el destino (la cuenta de VANK), el monto, `receipt_hash` = SHA-256 de `pasarela:factura:<número>:parte:<n>` y `reference` = SHA-256 del identificador del pago. El admin 2 lo aprueba y el contrato mueve el USDC.

El contrato hace cumplir las reglas: quien aprueba no puede ser quien propone, todo pago lleva un soporte que no se puede reutilizar, y un pago nunca supera lo que tiene la donación ni su presupuesto. El NIT y la llave Bre-B del proveedor no salen del servidor.

El comprobante del donante lee los eventos `payment_executed` cuyo `source` es su donación y muestra cuánto de su aporte ya se usó, en qué y con qué factura.

## Qué es real y qué es simulado

| Real, en Stellar testnet | Simulado |
|---|---|
| Despliegue de la tesorería Truway de la fundación | El cobro en pesos (PSE, Nequi o tarjeta): no se mueve dinero real |
| Compra de USDC en el DEX (path payment XLM → USDC) | El pago en pesos al proveedor por Bre-B (lo haría VANK) |
| Presupuesto y pago a proveedores en la tesorería Truway (`SetBudget`, `Pay`, dos admins) y sus eventos `budget_set` y `payment_executed` | La cuenta de VANK que recibe el USDC: es una cuenta de testnet creada por la pasarela |
| Cotización de salida de VANK (USDC → COP por Bre-B, SEP-38, solo lectura) | |
| `fund()` en la tesorería y el evento `project_funded` | Los XLM de la pasarela salen de Friendbot (testnet) |
| Lectura de donaciones y saldo desde la red | El depósito por PSE a través de VANK: su sandbox de testnet no respondió, así que no se ejecuta |
| Costo de red de cada donación (`fee_charged` de sus dos transacciones) | |
| Cotización de VANK (SEP-38 de producción, solo lectura) | Las pantallas de PSE, Nequi y tarjeta: lo que se escribe en ellas no sale del navegador |
| TRM oficial del día, leída en vivo de datos.gov.co | |
| Costo de cada pago a proveedor: comisión de VANK más el `fee_charged` de sus cuatro transacciones | |

En producción, el cobro en pesos y la conversión a USDC los haría VANK (SEP-24 o SEP-6, con su cotización firme SEP-38), y VANK le pagaría en pesos al proveedor de la fundación por Bre-B con el USDC que sale de la tesorería.

## Costos y proveedor de pagos locales

Lo caro de recibir donaciones digitales es pasar de pesos a la red, no la red. Por eso medimos los dos costos.

**La red Stellar.** Cada donación son dos transacciones: la compra de USDC y `fund()`. Juntas cuestan unos 0,08 a 0,10 XLM. Al precio de hoy son unos **$34 a $42 por donación**, sin importar el monto, y la pasarela los paga. El comprobante muestra lo que cobró la red en cada caso (`fee_charged`), convertido a pesos con el precio de XLM de CoinGecko o, si CoinGecko no responde, el de Kraken en dólares por la TRM.

**El cobro en pesos.** Proponemos a [VANK](https://vank.co/en/anchor-stellar): recibe pesos por PSE desde cualquier banco y entrega USDC en Stellar, y en sentido contrario paga a una llave Bre-B. Sirve a la vez para el cobro local y para los pagos de la fundación a sus proveedores.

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

**Cuando la fundación paga en pesos.** Pagarle a un proveedor por Bre-B devuelve los dólares a pesos, y eso también cuesta. El 6 de diciembre de 2026, VANK vendía el dólar a $3.538,31 y lo compraba a $3.432,95, una diferencia de 3,07 %. Su comisión de salida fue de $1.785 más 0,1 % ($1.819 por 10 USDC, $2.128 por 100 y $5.218 por 1.000). Ida y vuelta, pasar por dólares cuesta alrededor de 3 % más las comisiones fijas, parecido a una pasarela por porcentaje. Esta pasarela sale más barata cuando la fundación guarda los dólares o paga en USDC, y conviene pagar montos grandes, no donación por donación. Lo que no cambia es que cada peso queda registrado en público.

El panel mide lo que costó cada pago a proveedor. En la demo, pagar $50.000 costó $2.088 (4,2 %): $1.837 de comisión de VANK y $251 de red por las cuatro transacciones de Truway (presupuesto y pago, cada uno propuesto y aprobado). Pagar $15.000 costó $2.053 (13,7 %). Con la comisión fija, la salida a pesos también conviene en pagos grandes.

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

1. Abre http://localhost:3000. Es el panel de la fundación. Arriba, **"✓ Demo lista"** revisa contra los servicios reales la red, el XLM de la pasarela, la liquidez del DEX, el inventario de USDC, la TRM, VANK en los dos sentidos y las llaves de los admins, y dice qué corregir si algo falla. Separa lo que rompe la demo (red, XLM, liquidez) de los avisos, que solo quitan un respaldo o un paso opcional. Al arrancar, si la pasarela no tiene USDC, compra un inventario de 20 USDC (`FLOAT_USDC` cambia la cantidad; `0` lo desactiva) para que una donación pase aunque el DEX se quede sin liquidez.
2. Crea un enlace de pago (por ejemplo "Mercados para 30 familias", meta $2.000.000) y pulsa **Abrir**.
3. Elige un monto, un medio de pago y pulsa **Donar**. Aparece la pantalla simulada de PSE, Nequi o tarjeta; al aprobar, en unos 10 segundos llegas al comprobante con "✓ Verificado en el registro público". Desde ahí se comparte por WhatsApp o se guarda en PDF.
4. Pulsa **Ver el registro público**. En Stellar Expert verás la llamada `fund(...)` al contrato de la fundación con el monto. Los eventos `project_funded` aparecen en la pestaña **Events** del contrato (el botón "Tesorería en Stellar" del panel abre directamente esa pestaña).
5. Vuelve al panel: la donación aparece leída de la red y el saldo de la tesorería subió.
6. En **Pagar a un proveedor en pesos**, elige la campaña, llena proveedor, NIT, llave Bre-B, factura y monto. Verás cuántos USDC salen con la cotización de VANK. Pulsa **Proponer y aprobar el pago**: en unos 30 segundos pasan el presupuesto, la propuesta del admin 1 y la aprobación del admin 2, y el pago aparece en **Pagos de la fundación**, leído de la red.
7. Abre otra vez el comprobante de la donación: en **Así se usó tu donación** aparece el pago al proveedor.

Pagar a proveedores necesita las llaves de los dos admins. En local salen de `npm run setup`. Una copia pública arrancada sin estado muestra los pagos, pero solo puede hacerlos si su proveedor de hosting define estas variables (nunca en el repo):

- `FOUNDATION_ADMIN_SECRETS`: las dos llaves secretas de testnet de los admins, separadas por coma. Solo se usan las que corresponden a los admins de la tesorería que usa ese servidor: para la demo pública, los dos admins de `deployments/testnet.json`.
- `PAYOUT_PIN`: un PIN que el panel pide antes de pagar, para que ningún visitante gaste la tesorería de la demo.

Otros comandos:

```bash
npm run donate -- 80000   # donación de punta a punta desde la terminal
npm run payout -- 30000   # pago de $30.000 a un proveedor con las donaciones de la primera campaña
npm test                  # pruebas unitarias (montos, TRM, hashes, límites)
npm run topup             # recarga ~10.000 XLM de testnet a la cuenta de la pasarela
npm run float -- 50       # compra 50 USDC de inventario, por si el DEX se queda sin liquidez en vivo
```

Si el servidor se reinicia a mitad de una donación, al arrancar la retoma desde el paso en que quedó y nunca compra USDC dos veces. Si `fund()` falla, se reintenta, y antes de cada intento se revisa en la red que la donación no haya quedado registrada ya. Si el DEX no tiene liquidez, la donación usa el inventario de USDC de la pasarela, y el comprobante lo dice.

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

Donación hecha desde un celular en la demo pública: `LL-PL4R-ZSTM-RXRG`, $50.000 por PSE (simulado) = 14,13 USDC con la tasa de VANK ($3.536,58), costo de red $35:
  - compra de USDC: [`dbfd6a56…`](https://stellar.expert/explorer/testnet/tx/dbfd6a56ec0bc8a72077bfe7f6ff1502deff31232e3c5169333111fa043b7111)
  - `fund()` y `project_funded`: [`4fc26219…`](https://stellar.expert/explorer/testnet/tx/4fc262196d84bfa9cdfb885451c5638808961153263fd78990e636086a8c1f7a)

Pago a un proveedor en la misma tesorería: `PG-RWP2-JW6L`, $20.000 por Bre-B (simulado) = 6,36 USDC con la cotización de VANK, desde la donación `LL-3RRV-7R5J-CG4C`. Costó $2.133 (10,7 %): $1.807 de comisión de VANK y $326 de red por las cuatro transacciones:
  - presupuesto propuesto y aprobado: [`bd4f7a19…`](https://stellar.expert/explorer/testnet/tx/bd4f7a19e2ef380aab35f1adae0e5c9c77eb34a86d33db129ad668d3b32c6e85) · [`41147025…`](https://stellar.expert/explorer/testnet/tx/41147025ba652904476c562601da59f51ed74faacf4bd038b1dc46ad5af02987)
  - pago propuesto por el admin 1: [`f73904c4…`](https://stellar.expert/explorer/testnet/tx/f73904c4e6242666b1ecec2206e7635be8a3313cb2ad17adc74b66d59a8f9249)
  - pago aprobado por el admin 2 y `payment_executed`: [`3579a16f…`](https://stellar.expert/explorer/testnet/tx/3579a16fccd22cf0d88b65c98b9cf71a3610f12aedb32b4565b6e7da2afd9aa6)

La del video: la donación `LL-FXZ3-39FJ-EKSL` de $100.000 por PSE (simulado) = 28,27 USDC ([`fund()`](https://stellar.expert/explorer/testnet/tx/12effebe4fd31351529945cb537f70253d951dc6516b3d6e542ccfbacf984e23)) y el pago de $50.000 a "Agromercado La Vega" con la factura FE-4221 = 15,11 USDC, que costó $2.155 ([pago aprobado y `payment_executed`](https://stellar.expert/explorer/testnet/tx/176f46bf2c2f11b1a6758dfa4b43ec028b9abef9e47c698bb4cb0f68a50cfa0a)). Se grabó con el servidor local, conectado a esta misma tesorería.

Primer pago a un proveedor, en una instancia de desarrollo ([tesorería `CDYIRQTH…RWD7`](https://stellar.expert/explorer/testnet/contract/CDYIRQTHDYRCJ4YBAZRFFXOVKIIOUY64EXNVQD55FX66JOGCH25IRWD7?filter=events)): $30.000 a "Distribuidora El Cerro SAS" = 9,28 USDC con la cotización de VANK, desde la donación `LL-JSRN-2CXT-6HXR`:
  - presupuesto propuesto y aprobado: [`63f8b1e7…`](https://stellar.expert/explorer/testnet/tx/63f8b1e7fc2d42dc4ae9f9a7783621931ddedfd08c6b6f145a78a4bc8103e84f) · [`443e2ab7…`](https://stellar.expert/explorer/testnet/tx/443e2ab79c0d24e281aa96e83302166d38cbbdbbf9e41e4a17897d629d453126)
  - pago propuesto por el admin 1: [`c216ddff…`](https://stellar.expert/explorer/testnet/tx/c216ddff846d18340c4dd338ac5694883f1c42f539cf3c5026057cb04194ccd1)
  - pago aprobado por el admin 2 y `payment_executed`: [`f80841af…`](https://stellar.expert/explorer/testnet/tx/f80841af6bc3b7548246e46f4bf5f5bcd1e19fe59f8bea10910394f3d8cbd687)

## Estructura

```
src/
  server.mjs      API HTTP y páginas (sin framework)
  donations.mjs   flujo de la donación: cotizar, cobrar (simulado), convertir, registrar
  stellar.mjs     Stellar: path payment, despliegue, fund(), lectura de eventos
  trm.mjs         TRM oficial y conversión pesos → USDC
  links.mjs       enlaces de pago
  spend.mjs       Truway: SetBudget, Pay, propose/approve y lectura de payment_executed
  payouts.mjs     pago a proveedores: cotizar, repartir entre donaciones, presupuestar, pagar
  offramp.mjs     salida a pesos: cotización de VANK por Bre-B y su cuenta de testnet
  routes-spend.mjs API de pagos, miembros de la tesorería y uso de cada donación
  preflight.mjs   revisión previa de la demo contra los servicios reales
  db.mjs          almacenamiento local en JSON (fuera de la cadena)
public/
  index.html      panel de la fundación
  donate.html     página de donación
  receipt.html    comprobante verificable
scripts/          setup, donación y pago por terminal, recarga de XLM, inventario de USDC
test/             pruebas unitarias (node:test)
```

Única dependencia de Stellar: `@stellar/stellar-sdk`. El contrato es el de [truway-xyz/soroban-contracts](https://github.com/truway-xyz/soroban-contracts) (Apache-2.0); este repo no lo modifica.

## Límites conocidos

- Solo testnet. Monto por donación entre $5.000 y $2.000.000 para que el XLM de Friendbot alcance.
- El panel de la fundación no tiene inicio de sesión: es una demo.
- Las donaciones se procesan una a la vez porque las firma la misma cuenta.
- En la demo, las llaves de los dos admins están en el mismo servidor para poder mostrar el pago completo. En producción cada admin propondría o aprobaría desde su propio dispositivo; el contrato ya exige que sean dos personas distintas.
- El RPC público guarda unos 7 días de eventos. Para un historial más largo haría falta un indexador o la API de Truway.
- Las donaciones registradas aquí no aparecen en el panel de Truway: la API pública de Truway es de solo lectura y no tiene un endpoint para registrar donaciones. El registro es el evento `project_funded` del estándar en la tesorería de la fundación.

## Licencia

Apache-2.0
