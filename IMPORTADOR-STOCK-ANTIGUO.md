# Cargar stock antiguo: importador inteligente (v16)

Menú **Inventario › Cargar stock antiguo**. Sirve para subir el stock que ya tenías en otro sistema o en planillas, tal como esté el archivo: reconoce las columnas, normaliza unidades, números y monedas, valida todo y carga solo lo aprobado.

## Instalación

1. En Supabase › SQL Editor, ejecutá `supabase/migrations/0016_importador_stock_antiguo.sql` (después de la 0015). No borra ni modifica datos existentes.
2. En la carpeta del proyecto: `npm install` (agrega la dependencia `exceljs`, que lee los Excel en el navegador).
3. `npm run test:import` corre las 45 pruebas del motor (lectura, mapeo, unidades, números, validaciones).

## Cómo funciona (4 pasos)

1. **Subir archivo**: Excel `.xlsx` (todas las hojas; se elige cuáles importar y en qué fila están los encabezados, aunque haya títulos arriba), JSON (lista de objetos, objeto con listas, objetos anidados como `precio.valor`) o CSV (`;`, `,` o tabulador, UTF-8 o el ANSI de Excel en Windows). Máximo 25 MB y 10.000 filas por importación. El `.xls` viejo no se lee: guardalo como `.xlsx`. Acá se elige el depósito, el lote para filas sin lote, la moneda por defecto, si se crean los productos que no existen y si se actualizan precios.
2. **Interpretar columnas**: cada columna se asigna sola a un campo estándar (nombre, categoría, subcategoría, descripción, cantidad, unidad, precio unitario, moneda, ubicación/depósito, SKU, código de barras, estado, fecha de actualización, lote, vencimiento) o a un campo personalizado. Se marca si fue reconocida, sugerida (revisar) o no reconocida, y se corrige a mano. Las correcciones se pueden guardar como sinónimos de la empresa.
3. **Normalizar unidades**: tabla con cada unidad recibida, cómo se interpretó y a qué se convierte. Las ambiguas («K», «oz», «gal», «C»…) y las desconocidas **no se importan hasta que elijas** a qué equivalen (con cantidad: «1 bolsa25 = 25 kg»). Las decisiones se pueden guardar en el diccionario. También se elige el formato de los números si el archivo es ambiguo («1.500» ¿mil quinientos o uno coma cinco?).
4. **Validar e importar**: vista previa ya normalizada, con filtros (válidos, con advertencias, a revisar, duplicados, errores, excluidos), corrección de campos fila por fila, excluir/incluir, detalle con dato original + estructura estándar + reglas aplicadas, y descarga de las filas a corregir (CSV). Se importan solo las filas válidas y con advertencias, en **una sola operación**: si algo falla no se carga nada.

## Reglas de normalización

- **Diccionario maestro de unidades y conversiones** (ver pestaña Diccionarios › Diccionario maestro): masa (kg, g, mg, t, lb, oz), volumen (l, ml/cc, cl, dl, m³, galones, onza líquida), longitud (m, cm, mm, km, pulgada), conteo (u, docena, mil unidades) y presentaciones (caja, pack, bolsa, que no se convierten).
- Productos **existentes**: la cantidad se convierte a la unidad del producto (5.000 g → 5 kg si el producto está en kg; 1,5 kg → 1.500 g si está en g). Unidad incompatible (litros para un producto en kg) es error.
- Productos **nuevos**: se crean en la unidad estándar de su magnitud (kg, l, m, u; caja/pack/bolsa quedan igual). La app usa «u» para unidades.
- El precio se convierte con la misma regla (2 $/g → 2.000 $/kg). Solo se aplica al producto si está en pesos; en otra moneda queda registrado en la importación.
- «$» es la moneda por defecto de la empresa; «U$S», «US$», «dólares» son USD, etc.
- Fechas siempre día/mes/año; también fechas de Excel y AAAA-MM-DD.
- Se guardan siempre tres datos por fila: **valor original, valor normalizado y regla aplicada** (incluidas las correcciones hechas a mano en la vista previa).

## Validaciones (nunca se importan filas con errores críticos)

Cantidad negativa o faltante, precio con formato incorrecto, moneda desconocida o inconsistente (símbolo ≠ columna), unidad desconocida o ambigua sin confirmar, producto sin nombre, SKU de un producto dado de baja, código de barras de otro producto, vencimiento inválido, unidad incompatible con el producto, mismo SKU nuevo con unidades distintas. Advertencias (se importan): decimales en unidades que se cuentan, redondeos, lote vencido, vinculado por nombre, SKU generado, posible duplicado por nombre, ubicación que no es un depósito. Duplicados exactos (mismo producto + lote + depósito) quedan aparte salvo que los incluyas. Las filas de totales y las vacías se detectan solas.

## Diccionarios y formatos de proveedores

- **Diccionarios** (pestaña): unidades (alias = cantidad × unidad del maestro), sinónimos de columnas, categorías equivalentes, monedas, campos personalizados, formato numérico, moneda y lote por defecto. Lo de la empresa tiene prioridad sobre lo incorporado (por ejemplo «K = kg»).
- **Formatos de proveedores**: al importar, «Recordar este formato» guarda columnas, decisiones de unidades, formato numérico, lote, moneda y depósito, opcionalmente asociado a un proveedor. Cuando llega un archivo con los mismos encabezados (sin importar mayúsculas, acentos u orden; al menos 75 % en común) se aplica solo.
- **Historial**: cada importación con sus filas importadas, no importadas y excluidas, el dato original, el normalizado y la regla; descarga de las filas a corregir o del detalle completo.

## Permisos (matriz de Usuarios y permisos)

- Importar: `Inventario › Crear` (también lo exige la función SQL).
- Editar diccionarios y guardar formatos: `Inventario › Editar`. Eliminar formatos: `Inventario › Eliminar`.
- Ver historial: `Inventario › Consultar`. El auditor ve historial, diccionarios y formatos, sin modificar.

## Estructura estándar guardada por fila

```json
{ "producto": "Harina de trigo", "categoria": "Alimentos", "subcategoria": null, "descripcion": null,
  "cantidad": 250, "unidad": "kg", "precio_unitario": 1200, "moneda": "ARS", "sku": "HAR001",
  "codigo_barras": null, "ubicacion": "Central", "deposito": "Central", "lote": "INICIAL", "vencimiento": null,
  "estado": null, "fecha_actualizacion": null, "disponible": true, "campos_personalizados": {} }
```

Los productos nuevos guardan además categoría, subcategoría, descripción y campos personalizados (columnas nuevas de `products`, opcionales).

## Archivos

- `lib/importer/`: motor puro (lectura, columnas, unidades, números, validación) que usan el navegador y el servidor.
- `app/api/stock-import/route.ts`: el servidor vuelve a analizar el archivo con los datos actuales de la base y solo importa si coincide con lo que se aprobó en la vista previa.
- `app/inventory/_views/Import.tsx`, `components/importer/StockImporter.tsx`, `app/import-actions.ts`.
- `supabase/migrations/0016_importador_stock_antiguo.sql`, `tests/importer.test.ts`.
