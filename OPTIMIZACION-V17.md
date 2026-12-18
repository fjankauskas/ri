# v17 · Velocidad y facilidad de uso

Esta versión no cambia qué hace la app ni los permisos: cambia **cómo carga** y **cómo responde** a cada clic.

## Qué vas a notar

- **Pantallas más rápidas.** El encabezado y el menú aparecen enseguida y el contenido llega apenas está listo. En una prueba con las 29 pantallas (300 productos, con una demora de red simulada), la carga completa bajó en promedio un 27 %, y hasta un 48 % en Ventas, Compras, Proveedores, Facturas, Pedidos y Usuarios.
- **Esqueleto de carga.** Al cambiar de submenú se ve enseguida la forma de la pantalla en lugar de quedar todo congelado.
- **Barra de progreso** fina arriba de todo mientras carga la pantalla siguiente.
- **Botones que muestran que están trabajando.** Al guardar, el botón muestra un círculo girando y no se puede apretar dos veces: un doble clic ya no crea dos productos, dos ventas ni dos pedidos (en v16 sí pasaba).
- **Búsqueda instantánea.** En los buscadores, la tabla se filtra mientras escribís. Enter sigue haciendo la búsqueda completa en el servidor.
- **Búsquedas y filtros sin recargar la página.** Los buscadores, el lector GS1, el comparador de precios, los filtros de Facturas y el escáner de lotes ya no recargan toda la página.
- **Avisos.** El aviso verde «Listo» se cierra solo a los 8 segundos (los de error quedan hasta que los cierres) y vuelve a aparecer aunque repitas la misma acción.
- **Si algo falla al cargar** (por ejemplo, se cortó la conexión con Supabase), aparece un aviso con «Reintentar» en lugar de una pantalla en blanco. El menú sigue funcionando.
- **Celulares:** el encabezado ya no queda fijo tapando media pantalla, y el buscador ocupa todo el ancho.
- **Página 404 en castellano.**

## Qué se cambió por dentro

- `lib/ctx.ts`: el usuario y su empresa se piden **en paralelo** y una sola vez por pantalla. También toma siempre **tu** membresía (antes podía tomar la de otro miembro de la empresa para el rol de respaldo).
- `lib/perms-server.ts`, `lib/badges.ts`, `lib/shared-rpc.ts`: los permisos, los globitos y las listas compartidas (pedidos, envíos, alertas, conexiones) se consultan una sola vez por pantalla.
- 13 vistas piden los permisos **a la vez** que sus datos, en lugar de uno después del otro.
- `components/Workspace.tsx`: la vista se carga en paralelo con el menú y llega por streaming, con esqueleto y manejo de errores.
- `components/NavProgress.tsx`: barra de progreso y bloqueo de doble envío. Solo observa los clics y envíos: no cambia qué hace ningún formulario.
- `components/SearchBar.tsx`: buscador con filtro instantáneo.
- El importador de stock antiguo se descarga solo al abrir su pestaña: el JavaScript de Inventario bajó de 160 kB a 123 kB.
- `middleware.ts`: los archivos estáticos ya no consultan la sesión en Supabase.
- **Arreglo:** en producción (`npm run build` + `npm start`, o Vercel), después de «Ingresar» o «Crear empresa» la pantalla podía quedar trabada en /login. Ahora va directo a Inventario.

## Base de datos: migración 0017 (recomendada)

`supabase/migrations/0017_indices_rendimiento.sql` **solo agrega 64 índices** (organization_id y claves foráneas que no tenían índice). No toca tablas, datos, funciones ni permisos, y se puede correr más de una vez sin problema. Con pocos datos casi no se nota; con miles de productos y movimientos es la diferencia más grande.

La app funciona igual si todavía no la corriste.

## Cómo se probó

- `npm run typecheck`, `npm run build`, `npm run test:import` (45 pruebas) y `npm run test:off` (13 pruebas): todo OK.
- Migraciones 0001 a 0017 en Postgres 16 limpio: OK. La 0017 también se corrió dos veces seguidas: OK.
- App real (build de producción) contra PostgREST con una base de 300 productos, en Chrome:
  - las 29 pantallas cargan sin errores y con el mismo contenido que v16;
  - búsqueda instantánea, búsqueda con Enter, crear producto, doble clic (se guarda una vez), ingreso de stock, menús, lector GS1, aviso que se cierra solo: todo OK.
- No se probó contra tu Supabase real ni contra ARCA o GS1 Argentina.
