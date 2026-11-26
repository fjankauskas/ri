# Open Facts: Food, Pet Food, Beauty y Products

El catálogo público ahora usa **los cuatro proyectos de la familia Open Facts**, con la misma estructura que Open Food Facts: catálogo local por proyecto, consulta puntual por escaneo y sincronización con las exportaciones oficiales.

| Proyecto | Código | Categoría |
|---|---|---|
| Open Food Facts | `off` | Alimentos y bebidas |
| Open Pet Food Facts | `opff` | Alimentos para mascotas |
| Open Beauty Facts | `obf` | Belleza e higiene |
| Open Products Facts | `opf` | Productos generales |

## Puesta en marcha (en este orden)
1. Supabase: ejecutá `0013_open_facts_multifuente.sql` (después de la 0012). **Es obligatoria antes de usar esta versión.**
2. Descomprimí `ri-v14.zip` sobre `ri\` y reiniciá `npm run dev`.
3. Opcional: `OFF_SOURCES=off,obf` en `.env.local` para habilitar solo algunos proyectos (por defecto, los cuatro).
4. `npx tsx scripts/off-sync.ts check` verifica las exportaciones de cada proyecto.
5. Primera carga: `npx tsx scripts/off-sync.ts full` (todos) o `full obf` (uno solo).
6. Diario: `npx tsx scripts/off-sync.ts auto` (cada proyecto por separado: si uno falla, los demás siguen). La plantilla de GitHub Actions ya lo hace.

## Cómo busca un GTIN
1. **GS1 Argentina primero** (si no está conectado o falla, sigue sin cortar).
2. **Catálogo local** de todos los proyectos habilitados.
3. Si falta: consulta puntual a la API de cada proyecto, **en orden de probabilidad** (alimentos → mascotas → belleza → productos) y **se detiene en cuanto lo encuentra**.
4. Si se elige una categoría (selector «Fuente» junto al botón del GTIN y en «Catálogo público → Probar un código»), **solo se consulta ese proyecto**.
5. La caché negativa es **por proyecto**: lo que un proyecto dijo que no existe no se vuelve a preguntar durante 7 días, y un error de conexión nunca se guarda como «no existe». Si uno falla y los demás no lo tienen, el resultado es «no disponible», no «no existe».

## Límite de consultas: corrección importante
La documentación oficial vigente dice **15 consultas de producto por minuto por IP** (y 10 búsquedas). Mi entrega anterior usaba 60, tomado de fuentes de terceros desactualizadas. Ahora el tope propio es de **12 por minuto, compartido entre los cuatro proyectos** (porque no está confirmado que cada proyecto tenga su propio contador). Una búsqueda de un código desconocido puede gastar hasta 4 consultas; por eso conviene elegir la categoría cuando se sabe, y la caché negativa evita repetirlas. Se ajusta con `OFF_PRODUCT_RPM`.

## Diferencias con el texto que me pasaste
- **API v3, no v2:** el ejemplo usa `/api/v2/product/{código}.json` con `status !== 1`. Uso la v3, que es la que recomienda la documentación, con una verificación extra: un 404 solo cuenta como «no existe» si trae el JSON de la API.
- **Sin imágenes ni ingredientes:** el ejemplo trae `image_front_url`. Mantengo la restricción que pediste al principio: solo GTIN, nombre, nombre genérico, marca, cantidad y fecha de modificación.
- **Sin recorrer las APIs para cargar el catálogo:** los proyectos piden no hacerlo; la carga masiva usa sus exportaciones oficiales.
- **Un único módulo, no cuatro:** una sola tabla con la columna del proyecto (`source`), de modo que GS1 u otras fuentes se suman igual.

## Licencias y procedencia
Cada proyecto figura en `catalog_sources` con su licencia (ODbL 1.0) y su leyenda de atribución, que se muestra junto a los datos. Cada registro guarda su proyecto, y los productos que copiás a tu empresa quedan marcados (`product_gs1.data_source`: `off`, `opff`, `obf`, `opf`, `gs1ar` o combinaciones). **Verificá la licencia de cada proyecto en su sitio y revisá legalmente las obligaciones de ODbL antes de comercializar o redistribuir.**

## Verificado y pendiente
- **Probado (61 pruebas con datos de ejemplo):** orden de búsqueda y parada al encontrar, categoría respetada, mismo GTIN en dos proyectos, caché negativa por proyecto, un proyecto caído sin impedir encontrarlo en otro, «no disponible» distinto de «no existe», límite compartido, 404 sin JSON, proyectos habilitados, sincronización separada por proyecto y que un proyecto chico no falle si no tiene productos de Argentina.
- **No probado contra los servidores reales** (sin acceso a internet). De la documentación oficial confirmé las rutas de los CSV de los cuatro proyectos y los archivos delta de Open Beauty Facts; **los delta de los otros tres y el funcionamiento de la API v3 en cada uno los asumo por ser la misma plataforma**: `check` te lo confirma.
- Es posible que Open Pet Food Facts u Open Products Facts tengan pocos o ningún producto de Argentina; no es un error.
