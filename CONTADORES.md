# Módulo de contadores (v18, v19 y v20)

La empresa vincula a uno o varios contadores **sin compartir contraseñas ni crear usuarios duplicados**. Cada contador entra con su propia cuenta al **Portal contable** y trabaja con todas sus empresas desde ahí. Cada empresa decide qué puede ver cada contador y puede revocar el acceso en cualquier momento. Todo lo que el contador consulta o hace queda registrado.

## Qué hay que hacer para activarlo

1. **Correr las migraciones** `supabase/migrations/0018_contadores.sql` y después `0019_contadores_estudios_marketplace_arca.sql` en el SQL Editor de Supabase (después de 0017). No borran datos.
2. **Archivos:** la migración crea el bucket privado `accounting` en Supabase Storage. Si no aparece en *Storage*, crealo a mano con ese nombre y **privado** (sin reglas: lo usa solo el servidor).
3. **Variable de entorno** `SUPABASE_SERVICE_ROLE_KEY` en Vercel (la misma que usa ARCA). Sin ella se puede usar todo salvo subir y descargar documentos y mandar emails.
4. **Emails de aviso (opcional):** crear una cuenta en [Resend](https://resend.com), verificar el dominio y cargar en Vercel `RESEND_API_KEY`, `NOTIFY_FROM` (p. ej. `Red de Inventario <avisos@tudominio.com>`) y `NEXT_PUBLIC_SITE_URL` (la dirección de la app, para el link del email). Sin estas variables no se manda ningún email y todo lo demás funciona igual.

5. **Cobro de planes (v20):** correr `0020_planes_cobro.sql`, darte de alta como administrador de la plataforma y configurar Mercado Pago (ver «Planes y cobro»).

## Para la empresa: menú «Contador»

- **Mis contadores:** invitar por email, elegir permisos y vencimiento del acceso, cambiar permisos, revocar y **calificar** (1 a 5 estrellas + comentario público sin el nombre de la empresa). **Buscar contador** muestra zona, especialidades, estudio, calificación y cantidad de empresas que atiende.
- **Presupuestos:** pedirle una propuesta de honorarios a un contador publicado (rubro, condición de IVA, comprobantes por mes, empleados, mensaje). Al aceptar la propuesta, el contador queda invitado.
- **Comprobantes ARCA:** importar el archivo de «Mis Comprobantes» (recibidos o emitidos, CSV o Excel), ver qué falta registrar y registrar con un clic las facturas de proveedor que falten (crea el proveedor por CUIT si no existe; si está en dólares, se pasa a pesos con el tipo de cambio del archivo).
- **Documentación:** subir comprobantes, extractos, etc. (hasta 4 MB por archivo), descargar lo que deja el estudio (DDJJ, VEP, balances) y ver el estado de revisión de cada documento. Arriba aparecen las **observaciones del estudio** sobre facturas.
- **Tareas y vencimientos:** lo que pide el contador (información faltante) y lo que hace el estudio.
- **Mensajes:** conversación con el estudio.
- **Registro de accesos:** quién vio o hizo qué y cuándo.

Permisos por empresa que se le dan a cada contador:

| Permiso | Qué habilita |
| --- | --- |
| Ver facturas | Comprobantes emitidos y recibidos, resumen de IVA, controles de compras, CSV |
| Documentación | Ver, descargar y subir documentos |
| Ver stock | Stock valorizado a costo promedio y movimientos |
| Información financiera | Ventas, costo y margen por producto |
| Gestionar tareas | Crear y actualizar tareas |

Dentro de la empresa, la matriz de **Equipo › Roles y permisos** tiene un módulo nuevo, **«Contador y documentación»**: consultar, crear (subir y escribir), editar (tareas), eliminar (documentos propios) y **autorizar (vincular, cambiar permisos y revocar contadores)**. Por defecto: administrador todo; encargado consultar, crear y editar; auditor consultar; trabajador nada.

## Para el contador: `/contador`

- Si la cuenta no tiene empresa propia, al ingresar va directo al portal. Si también tiene empresa, entra desde **Mi cuenta › Ir al portal contable**.
- **Perfil profesional:** nombre, estudio, matrícula y consejo, zona y especialidades. Opción de aparecer en «Buscar contador».
- **Mis clientes:** invitaciones para aceptar o rechazar y empresas activas con tareas abiertas y documentos sin revisar.
- **Agenda y vencimientos:** tareas abiertas de todas las empresas.
- **Pedidos de presupuesto:** responder con honorarios mensuales y qué incluye, o rechazar.
- **Mi estudio:** crear el estudio y sumar contadores y asistentes por email. Al aceptar una empresa se puede elegir «Aceptar para el estudio»: la ven todos sus integrantes, cada uno con su cuenta. Roles: administrador (suma y quita personas), contador (trabaja y acepta clientes para el estudio) y asistente (trabaja pero no ve la información financiera).
- **Por empresa** (solo lo autorizado): resumen y datos fiscales, comprobantes (con estado Recibido / Revisado / Observado), resumen de IVA mensual, **importar de ARCA**, controles (facturas sin mercadería, mercadería sin factura, diferencias de importe, posibles duplicados, en ARCA y sin registrar, registradas y no figuran en ARCA, emitidas por fuera del sistema), documentación, stock valorizado, ventas y margen, tareas y mensajes. Exporta CSV de comprobantes, IVA y stock.

## Notas

- **Verificación de matrícula:** por ahora es manual. Para marcar a un contador como verificado:
  `update public.accountant_profiles set verification_status = 'VERIFIED' where user_id = '…';`
- El resumen de IVA es una estimación con lo registrado en el sistema (sin percepciones ni retenciones). No reemplaza los libros de ARCA.
- No se comparten credenciales de ARCA: el contador solo lee lo que la app ya guardó.
- Seguridad: las lecturas del contador pasan por funciones de la base que verifican el vínculo vigente y el permiso en cada llamada y dejan registro. Los archivos están en un bucket privado y se bajan con links firmados de 1 minuto después de verificar el acceso.

## Avisos

- **Globitos en el menú:** «Contador» (empresa) cuenta las tareas que le tocan a la empresa y las propuestas por decidir; el portal cuenta invitaciones de empresas, del estudio y pedidos de presupuesto.
- **Emails** (si están configurados): invitación al contador, aceptación, mensaje nuevo, tarea nueva para la otra parte, documento subido, observación del estudio, importación de ARCA, pedido/propuesta/decisión de presupuesto e invitación al estudio.

## Qué no incluye

- **Factura electrónica de las suscripciones:** Mercado Pago cobra, pero la factura de Red de Inventario a cada cliente no se emite sola.
- **Descarga automática desde ARCA:** ARCA no ofrece un servicio web para bajar «Mis Comprobantes»; por eso se importa el archivo que se exporta desde la web.
- **Prueba en Supabase real:** todo se probó en una base local igual a la de Supabase, con Storage simulado.

## Planes y cobro (v20)

Planes iniciales (precios y límites editables en Administración › Planes y precios):

| Plan | Para | Precio inicial | Incluye |
| --- | --- | --- | --- |
| Gestión | Empresa | gratis | Todo el sistema de stock y facturación, 1 contador |
| Gestión + módulo contable | Empresa | $15.000/mes | Contadores sin límite e importación de Mis Comprobantes de ARCA |
| Profesional gratis | Contador | gratis | Aparece en el buscador, hasta 3 empresas |
| Panel profesional | Contador | $12.000/mes | Hasta 40 empresas, destacado en el buscador |
| Estudio inicial | Estudio | gratis | Hasta 2 integrantes y 5 empresas |
| Panel de estudio | Estudio | $35.000/mes | Empresas sin límite, hasta 15 integrantes, destacado |

- **Dónde se contrata:** la empresa en Contador › Plan (quien tiene el permiso de aprobar en «Contador»); el contador y el estudio en Portal contable › Mi plan (el estudio, su administrador).
- **Pago:** suscripción mensual de Mercado Pago (débito automático). El plan se activa cuando Mercado Pago confirma (webhook o al volver del checkout). Si un cobro se rechaza, hay 3 días de gracia. Se cancela desde la misma pantalla.
- **Límites:** no se aplican hasta que se activa *Administración › Ajustes › Aplicar los límites*. Al activarlos no se borra ni se corta nada existente: solo se frenan altas nuevas por encima del límite.
- **Comisión del marketplace:** cuando una empresa acepta un presupuesto pedido desde el buscador, se registra un % (10 por defecto) del primer mes de honorarios en Administración › Comisiones, para facturarla al contador.
- **Administración** (`/admin`, también desde Mi cuenta): métricas para validar el negocio (empresas con contador, contadores activos, revisiones, conversión de presupuestos, ingresos), planes y precios, suscripciones, plan asignado a mano (convenios o transferencias), comisiones y ajustes.
- **Darte de alta como administrador:** en el SQL Editor de Supabase:
  `insert into platform_admins(user_id) select id from auth.users where email = 'tu@email.com';`
- **Mercado Pago:** cargar en Vercel `MP_ACCESS_TOKEN` (credencial de producción), `MP_WEBHOOK_SECRET` y `NEXT_PUBLIC_SITE_URL`; en Tus integraciones › Webhooks poner la URL `https://<tu-dominio>/api/billing/webhook` con los eventos de «Planes y suscripciones». Requiere `SUPABASE_SERVICE_ROLE_KEY`.
