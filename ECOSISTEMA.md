# Ri dentro del ecosistema

Otras apps pueden consultar y descontar stock por API. Hoy lo hace la App Hospital: una clínica ve sus insumos y descuenta lo que usa en cada atención sin salir de su pantalla. **Ri sigue siendo la dueña del stock.** Compras, ventas, facturación ARCA, GS1, trazabilidad y la red de empresas se usan acá.

## Puesta en marcha (en este orden)

1. En Supabase ejecutá `0018_ecosistema.sql`. Sólo agrega tablas y funciones.
2. En las variables del servidor: `ECOSYSTEM_HUB_URL` con la dirección de la App Hospital (por ejemplo, `http://localhost:4000`), y `SUPABASE_SERVICE_ROLE_KEY` si todavía no estaba.
3. No hay paquetes nuevos. Si corrés las dos apps en la misma computadora, usá otro puerto para Ri: `npx next dev -p 3200` y `NEXT_PUBLIC_SITE_URL=http://localhost:3200`.
4. En **Red**, **Otras apps**, tocá **Conectar con la App Hospital**. Da un código que se pega allá. Sirve una vez y dura 15 minutos.

## Contrato v1

Todo va a `/api/ecosystem/v1`, con `Authorization: Bearer <clave>`. La empresa sale de la clave: no se indica en el pedido.

| Pedido | Qué hace |
| --- | --- |
| `POST /connect` | Canjea el código por la clave. Se entrega una sola vez |
| `GET /status` | Empresa, depósitos, qué se puede pedir y los enlaces a cada sección (compras, ventas, facturas, trazabilidad, GS1) |
| `DELETE /connection` | Corta la conexión |
| `GET /stock?q&warehouses&products&limit&offset` | Productos con su stock disponible por depósito y lote |
| `GET /alerts?days&warehouses` | Lo que está bajo el mínimo y lo que vence |
| `POST /consumptions` | Descuenta. Exige `Idempotency-Key`: repetir el pedido no descuenta dos veces |
| `POST /consumptions/:id/undo` | Anula un descuento hecho por esta vía y devuelve el stock a los mismos lotes |

Los errores traen `{ "error": { "code", "message" } }`: `insufficient_stock`, `invalid_product`, `authorizer_lost_permission`, `invalid_code`.

## Reglas

- Si no se indica lote, se usa primero el que vence antes. Nunca uno vencido.
- Se respeta lo reservado para pedidos de la red.
- El descuento es un ajuste de `inventory_apply`, en nombre de quien autorizó la conexión y con los permisos que tenga en ese momento. Si esa persona deja la empresa, la conexión deja de funcionar y hay que autorizarla de nuevo.
- La API no entrega precios, costos, clientes, proveedores ni facturas. La App Hospital no manda datos de pacientes.

## Pruebas

`supabase/tests/ecosistema.sql` comprueba las reglas en una base de prueba y deshace todo al terminar: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/ecosistema.sql`.
