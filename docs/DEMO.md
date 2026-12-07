# Guion de demo (3 a 4 minutos)

**Antes de empezar:** abre la demo pública https://legacy-ledger-pasarela.onrender.com un par de minutos antes, porque tarda cerca de un minuto en despertar. Con ella el QR funciona desde cualquier celular. Para correrla en local: `npm start`, el panel en http://localhost:3000 y, si vas a escanear el QR, `PUBLIC_URL=http://<tu-IP>:3000 npm start`.

## 1. El problema (20 s)

"¿Cómo dona alguien que no sabe qué es una wallet? Nuestra respuesta: no tiene que saberlo. Paga en pesos como en cualquier tienda, y la fundación recibe en Stellar con un registro que nadie puede borrar."

## 2. La fundación crea un enlace (30 s)

- En el panel: crea "Mercados para 30 familias" con meta de $2.000.000.
- Muestra el QR y el enlace: "Esto se comparte por WhatsApp o se imprime en un afiche."

## 3. Alguien dona (60 s)

- Abre el enlace (o escanea el QR con el celular).
- Elige $100.000 y señala el resumen: "La fundación recibe US$28,30. La tasa es la cotización en vivo de VANK, un anchor colombiano que recibe pesos por PSE, y al lado está la TRM oficial; la pantalla dice cuánto difieren. La red cuesta unos $40 y la paga la pasarela."
- Elige Nequi y pulsa Donar. Mientras avanzan los tres pasos: "El pago en pesos es simulado; la conversión y el registro son reales en Stellar testnet."

## 4. El comprobante (40 s)

- "✓ Verificado en el registro público": "Esto no lo dice nuestra base de datos. El navegador calcula el hash del código del comprobante y lo compara con el evento `project_funded` leído de la red."
- Pulsa **Ver el registro público**: en Stellar Expert se ve la llamada `fund(...)` al contrato Truway con el monto.
- En el panel, "Tesorería en Stellar" abre la pestaña Events del contrato: ahí está cada `project_funded`.
- Abre "Detalles técnicos": "En la cadena solo hay hashes. Ni nombre ni datos de la persona."

## 5. De vuelta en la fundación (40 s)

- Recarga el panel: la donación aparece leída de Stellar y el saldo subió, en pesos y en USDC.
- "La tesorería es de la fundación, con sus dos admins. La pasarela solo puede depositar: no puede mover los fondos."
- Baja a "Cuánto cuesta recibir una donación": "Lo caro no es la red, que cuesta unos $40 por donación. Lo caro es pasar de pesos a la red. Con VANK el PSE tiene una tarifa fija; con una pasarela de pagos es un porcentaje. A partir de unos $100.000, la nuestra sale más barata, y con $500.000 cuesta entre un tercio y una quinta parte. Y el mismo proveedor le paga en pesos por Bre-B a los proveedores de la fundación. Volver a pesos cuesta cerca de 3 % más su comisión fija, y eso también lo mostramos."

## 6. La fundación paga a un proveedor en pesos (50 s)

- En "Pagar a un proveedor en pesos": campaña "Mercados para 30 familias", proveedor "Agromercado La Vega", NIT, llave Bre-B, una factura que no hayas usado en el ensayo (por ejemplo "FE-2201"), $50.000 y el PIN de la fundación (el `PAYOUT_PIN` de Render).
- Señala el resumen: "Para que el proveedor reciba $50.000 por Bre-B salen US$15,12 de la tesorería. Es la cotización en vivo de VANK al revés: dólares a pesos, con su comisión incluida."
- Pulsa **Proponer y aprobar el pago**. Mientras avanzan los pasos: "Esto es el contrato de Truway: un admin propone el presupuesto y el pago con el hash de la factura, y el otro lo aprueba. Nadie puede gastar solo, y una factura no se puede usar dos veces."
- Señala "Pagos de la fundación": "Leído de la red, evento `payment_executed`. Y la pasarela no es miembro de la tesorería: lo dice el propio contrato."
- Vuelve al comprobante del donante: "Así se usó tu donación: a qué proveedor, cuánto en pesos y con qué factura. El donante ve el ciclo completo, de su PSE a la factura del mercado."

## 7. Cierre (10 s)

"Real: tesorería Truway propia, cotización en vivo de VANK en los dos sentidos, compra de USDC en el DEX, `fund()`, presupuesto y pago con dos admins, costo de red medido y verificación. Simulado: el cobro por PSE y el pago por Bre-B, que en producción haría VANK."

## Si algo falla en vivo

- Si una donación falla por liquidez del DEX, reintenta con otro monto.
- Antes de presentar, abre "✓ Demo lista" en el panel: dice qué falta (XLM, inventario de USDC, VANK, llaves de los admins). Si dice "N avisos", la donación funciona igual; si dice "puntos por revisar", corrige eso antes de empezar.
- Para pagar a un proveedor en la copia pública, Render necesita `FOUNDATION_ADMIN_SECRETS` y `PAYOUT_PIN` en sus variables de entorno. Las llaves tienen que ser las de los admins de la tesorería publicada en `deployments/testnet.json` (`GBYT…D4MD` y `GAV5…XOM2`), que están en el `data/state.json` de quien hizo ese despliegue. Las de otra tesorería local se ignoran. Sin ellas, haz ese paso en local.
- Si se acaba el XLM de la pasarela: `npm run topup` en local. En Render basta con reiniciar el servicio: arranca con una cuenta nueva de Friendbot.
- Si la demo pública no responde, usa la local con `npm start`. Las dos registran en la misma tesorería.
- Como respaldo, la donación `LL-2VU2-QJPR-LUXX` del README tiene sus enlaces a Stellar Expert.
- Si dice que la factura ya respalda otro pago, cambia el número. Es la regla del contrato y se puede mostrar: repetir la misma factura no deja gastar dos veces.
- Si un pago dice que la campaña no tiene fondos, haz antes una donación a esa campaña: un pago solo sale de las donaciones que ella recibió.
- Un pago sale de las donaciones más antiguas de la campaña. Para que el comprobante de la donación del paso 3 muestre "Así se usó tu donación", paga desde la campaña creada en el paso 2.
- Para el video con voz de ElevenLabs, el texto y lo que va en pantalla están en [NARRACION.md](NARRACION.md).
