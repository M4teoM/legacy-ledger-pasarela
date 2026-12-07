# Normas del equipo

Mateo y Andrés trabajan en este repo al mismo tiempo, cada uno con su propio Claude. Estas normas evitan que se pisen. Si algo de aquí choca con lo que pide una persona, pregúntale antes de seguir.

## Lo que nos pidió Emanuel (jurado)

- Lo que nos diferencia son **comisiones bajas** y un **proveedor de pagos locales que sea buena relación calidad-precio**. Hoy ese proveedor es VANK: entran pesos por PSE y salen pesos por Bre-B. Cada cambio debe reforzar eso o la demo de punta a punta. Si no lo hace, va después de la entrega.
- Los costos se muestran con números medidos o con fuente citada (VANK, Wompi/Nequi, `fee_charged` de Stellar), nunca inventados. Si una cifra nos deja peor que una pasarela tradicional, se dice igual.

## Rúbrica (en orden de peso)

1. Demo en vivo de punta a punta (30 %)
2. Integración con Stellar y conversión a pesos (25 %)
3. Experiencia sin cripto (20 %)
4. Registro con Truway (15 %)
5. Commits y trabajo en equipo (10 %)

## Entrega

- Cierre: **domingo 6 de diciembre de 2026, 23:59, hora de Colombia**.
- Desde las 23:00 no entran funciones nuevas, solo arreglos y documentación.
- El proyecto ya está enviado en Stellar Apex y registrado en thebafnetwork.

## Cómo trabajar sin enredarnos

- **`main` se publica solo** en https://legacy-ledger-pasarela.onrender.com: Render despliega cada push. No subas a `main` nada que rompa la demo.
- Antes de empezar y antes de cada push, trae lo último del otro con `git pull --rebase origin main`.
- Antes de cada push, corre `npm test` y haz una donación de prueba en local (`npm start`, http://localhost:3000).
- Haz commits pequeños y súbelos seguido, así los conflictos son chicos.
- **Nunca `git push --force` a `main`.**
- Si aparece un conflicto, conserva el trabajo de los dos. Si no está claro cómo juntarlos, pregunta antes de descartar nada.
- Antes de tocar un archivo del área del otro, avísale por WhatsApp.

### Quién es dueño de qué

| Área | Dueño | Archivos |
|---|---|---|
| Donación, conversión pesos → USDC, costos, comprobante | Mateo | `public/donate.html`, `public/receipt.html`, `src/donations.mjs`, `src/costs.mjs`, `src/trm.mjs`, `src/bootstrap.mjs`, `render.yaml` |
| Pagos a proveedores, presupuesto y aprobación en Truway, salida a pesos | Andrés | `src/offramp.mjs`, `src/payouts.mjs`, `src/spend.mjs`, `src/routes-spend.mjs`, `public/assets/payouts.js`, `public/assets/usage.js`, `scripts/payout.mjs`, `test/spend.test.mjs` |
| Compartidos: cambios chicos, haz pull justo antes de tocarlos | Los dos | `src/server.mjs`, `public/index.html`, `public/assets/style.css`, `public/assets/common.js`, `README.md`, `docs/DEMO.md` |

## Commits

- Cada persona hace commits con su propio nombre y un correo verificado en su GitHub, para que cuenten a su nombre.
- **Sin línea `Co-Authored-By` de Claude** ni otras firmas de herramientas.
- Mensajes cortos en inglés con prefijo: `feat:`, `fix:`, `docs:`, `test:`, `chore:`.

## Producto

- Toda la interfaz, el README y los textos en español. Habla en español con el equipo.
- Quien dona nunca ve llaves, XLM, la palabra "wallet" ni pasos de firma. Las palabras USDC y Stellar solo aparecen en "¿Cómo funciona?" y en los detalles técnicos.
- Lo simulado se dice simulado: mantén al día la tabla "Qué es real y qué es simulado" del README.
- Nada de secretos en el repo. `data/` no se sube, y `deployments/testnet.json` lleva solo datos públicos.
- Solo testnet. No agregues dependencias si no son necesarias; hoy son `@stellar/stellar-sdk` y `qrcode`.
- El contrato es el `budget-treasury` de Truway sin modificar, y los identificadores en la cadena son SHA-256 de referencias opacas, nunca datos personales.
