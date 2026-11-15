# Búsqueda de un GTIN: GS1 Argentina primero, Open Food Facts como respaldo

Se aplica sobre `ri-v12` (que ya trae el catálogo de Open Food Facts). No hay migraciones nuevas: descomprimí `ri-v13.zip` sobre `ri\` y reiniciá `npm run dev`.

## Cómo funciona
Cada vez que alguien busca un GTIN, la app:
1. **Pregunta primero a GS1 Argentina.** Si lo tiene, usa esos datos y no consulta nada más.
2. **Si GS1 no está conectado, falla, tarda o no tiene el producto**, la búsqueda **no se corta**: sigue con Open Food Facts (primero la base local y, si falta, una consulta puntual).
3. Muestra los datos de la fuente que respondió y, arriba, un aviso claro de por qué se usó la otra. Ejemplos:
   - *«GS1 Argentina todavía no está conectado: se usaron los datos de Open Food Facts. Para ver datos oficiales de GS1 Argentina, un administrador tiene que conectarlo en GS1 → Configuración.»*
   - *«GS1 Argentina no está disponible (…): se usaron los datos de Open Food Facts.»*
   - *«GS1 Argentina no tiene este producto: se usaron los datos de Open Food Facts.»*
4. Si **ninguna** fuente lo tiene, lo dice (y por qué en cada una) sin mostrar un error técnico.

| GS1 Argentina | Qué se muestra |
|---|---|
| Lo tiene | GS1 |
| No conectado / falla / sin conexión / deuda / credenciales | Open Food Facts + aviso (con enlace a conectar si falta) |
| No lo tiene | Open Food Facts + aviso |
| Ninguna de las dos | Mensaje claro, sin cortar nada |

## Dónde se aplica
- **GS1 → Lector** (al escanear o pegar un GTIN que no es de tu empresa, se busca solo; si ya es tuyo, botón «Consultar datos oficiales»).
- **GS1 → Productos GS1:** consultar y completar los datos maestros de un producto.
- **Alta de producto:** botón «Completar con datos del catálogo» en el campo GTIN.
- **Ingreso de stock:** al escanear una etiqueta cuyo GTIN no existe en tu inventario.
- **Crear producto** desde cualquiera de esas pantallas, con los datos de la fuente que respondió.
- **Completar fichas en lote:** por cada producto, GS1 primero y, si no, el catálogo **local** de Open Food Facts (en lote no se llama a la API externa de OFF: ella pide «una consulta por escaneo real»).
- El escáner no se modificó. «GS1 → Catálogo público → Probar un código» prueba **solo** Open Food Facts a propósito (para poder verificar ese catálogo).

## Velocidad
- GS1 se consulta con un tope de **6 segundos** (antes eran 15). Si no responde, la búsqueda pasa a Open Food Facts.
- Tras una falla de GS1, **no se insiste durante 1 minuto** (por empresa), así las búsquedas siguientes no esperan el tope cada vez. «Actualizar ahora» fuerza el reintento.
- Si GS1 todavía no está configurado, no se pierde ni un instante: se pasa directo a Open Food Facts.

## Procedencia
Los datos copiados a tus productos quedan anotados: `product_gs1.data_source` = `gs1ar`, `off` o `off+gs1ar`.

## Verificación
- 11 pruebas nuevas (`npx tsx tests/catalog.test.ts`): GS1 con datos, no conectado, con errores (credenciales, deuda, sin conexión), con excepción inesperada, sin el producto, ninguna fuente, GTIN inválido, pausa de 1 minuto por empresa, tope de espera y datos para formularios. Se repitieron todas las pruebas anteriores (GS1 Argentina, Open Food Facts, descargas, permisos y reportes) y el proyecto compila.
- Se comprobó que con un servidor de GS1 que nunca responde, la búsqueda falla por tiempo y sigue con Open Food Facts.
- **No probado contra GS1 ni Open Food Facts reales.**
