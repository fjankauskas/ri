# Módulo de contadores (v18)

La empresa vincula a uno o varios contadores **sin compartir contraseñas ni crear usuarios duplicados**. Cada contador entra con su propia cuenta al **Portal contable** y trabaja con todas sus empresas desde ahí. Cada empresa decide qué puede ver cada contador y puede revocar el acceso en cualquier momento. Todo lo que el contador consulta o hace queda registrado.

## Qué hay que hacer para activarlo

1. **Correr la migración** `supabase/migrations/0018_contadores.sql` en el SQL Editor de Supabase (después de 0017). No borra datos.
2. **Archivos:** la migración crea el bucket privado `accounting` en Supabase Storage. Si no aparece en *Storage*, crealo a mano con ese nombre y **privado** (sin reglas: lo usa solo el servidor).
3. **Variable de entorno** `SUPABASE_SERVICE_ROLE_KEY` en Vercel (la misma que usa ARCA). Sin ella se puede usar todo salvo subir y descargar documentos.

## Para la empresa: menú «Contador»

- **Mis contadores:** invitar por email (o desde «Buscar contador»), elegir permisos y vencimiento del acceso, cambiar permisos, revocar.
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
- **Por empresa** (solo lo autorizado): resumen y datos fiscales, comprobantes (con estado Recibido / Revisado / Observado), resumen de IVA mensual, controles de compras (facturas sin mercadería, mercadería sin factura, diferencias de importe, posibles duplicados), documentación, stock valorizado, ventas y margen, tareas y mensajes. Exporta CSV de comprobantes, IVA y stock.

## Notas

- **Verificación de matrícula:** por ahora es manual. Para marcar a un contador como verificado:
  `update public.accountant_profiles set verification_status = 'VERIFIED' where user_id = '…';`
- El resumen de IVA es una estimación con lo registrado en el sistema (sin percepciones ni retenciones). No reemplaza los libros de ARCA.
- No se comparten credenciales de ARCA: el contador solo lee lo que la app ya guardó.
- Seguridad: las lecturas del contador pasan por funciones de la base que verifican el vínculo vigente y el permiso en cada llamada y dejan registro. Los archivos están en un bucket privado y se bajan con links firmados de 1 minuto después de verificar el acceso.

## Qué queda para después (fases 3 y 4 de la propuesta)

Presupuestos y contratación en el marketplace, calificaciones, estudios con varios contadores y asistentes, notificaciones por email, importación automática de comprobantes desde ARCA y planes pagos.
