# Sincronización automática hoja → artefacto

Flujo completo, sin intervención manual:

1. **Captura** (`index.html`): cada registro se manda solo al Apps Script, que lo escribe
   en la pestaña **Registros** de la hoja «registros de apoyo»
   (`15tpqmvQ6Cqvd3VzdB7_JFNMFKJ0RWweYsrVXDliYtn4`). Si no hay señal, la app reintenta
   cada minuto y al volver el internet.
2. **Sincronización** (este directorio): una tarea programada lee la hoja y actualiza la
   base del artefacto «Auditoría Meta 35,000»
   (https://claude.ai/artifact/N15UeiJ99bc9RPv8aBq3kU), aunque nadie tenga la página abierta:
   - reemplaza el lote «Hoja de Google (automático)» (`lotes/` + `reg/`), igual que la página;
   - recalcula `resumen/avance`, que es lo que ven los integrantes del equipo sin permiso de edición.
   El mapa «Mapa de registros Pénjamo» ya lee la hoja directamente.

La página, cuando la abre alguien con permiso de edición, sigue sincronizando cada minuto;
ambos caminos producen el mismo resultado.

## Pasos de cada corrida

Rutas de ejemplo en `$S` (cualquier carpeta temporal vacía).

1. Leer la hoja con Google Sheets `get_values`, rango `Registros!A1:T20000`, y guardar la
   respuesta completa (JSON con `values`) en `$S/hoja.json`.
2. Volcar la base del artefacto con `ArtifactData` (url del artefacto, `out_dir` = `$S/db`):
   - `list` de `lotes` (limit 1000)
   - `list` de `reg` (limit 1000)
   - `get` de `resumen` / `avance` → anotar su `version`.
3. Ejecutar:
   ```bash
   node sync/sync.mjs --sheet $S/hoja.json --db $S/db --out $S/out --resumen-version <version>
   ```
4. Si imprime `SIN_CAMBIOS`, terminar. Si imprime `CAMBIOS`, aplicar cada `writes-N.json`
   (en orden) con `ArtifactData` `batch`, pasando su contenido como `writes`.
   Si un batch falla por versión, repetir desde el paso 2.

`secciones.json` es el catálogo sección → sector (114 secciones, 39 sectores) en el orden de la página.
