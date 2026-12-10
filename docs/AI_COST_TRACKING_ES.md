# Costes de IA y presupuesto mensual

## Qué se registra

Cada respuesta del coach guarda una fila en `costes_por_proveedor` con los datos **reales** que devuelve el SDK (`usage`): tokens de entrada, de salida y de entrada en caché, el modelo que respondió (puede ser una versión con fecha del modelo configurado) y el coste en USD. Los campos `tokensEntrada`, `tokensSalida` y `costo` del mensaje del coach se rellenan con los mismos valores. Las respuestas de seguridad predefinidas no llaman al modelo y no generan fila.

- Si la API no informa `usage`, los tokens se estiman por longitud de texto y se marcan como estimados en el registro (`llm_usage`).
- Cada llamada deja una línea de log `llm_usage` (modelo, tokens, coste; nunca texto).
- Migración `AddCostAccountingColumns1796849448363` (aditiva, con `down`): `costeTotalUSD` admite NULL, `modelo`, `tokensCacheados`.
- Migración `DetachCostsFromDeletedSessions1796853000000` (con `down`): `sesionId` admite NULL y la clave foránea pasa a `ON DELETE SET NULL`. Al borrar una sesión sus filas de coste se conservan (el presupuesto mensual se suma desde ellas) y solo pierden el vínculo con la sesión; sin esto, una sesión con respuestas del modelo no se podía borrar.

## Precios

`backend/config/llm_pricing.json` (versionado, validado al arrancar). Hoy figuran 8 modelos (precio estándar por millón de tokens, verificado el 2026-12-09): `gpt-6-luna` y `claude-haiku-5-5` ($0.10 entrada / $0.01 caché / $0.50 salida), `gpt-6.1-terra` ($1 / $0.05 / $5), `gpt-6.2-sol` y `claude-sonnet-5-5` ($2 / $0.10 / $10), `claude-opus-5-5` ($4 / $0.20 / $20), `gpt-6.2-astra` ($8 / $0.40 / $40) y `claude-fable-5-2` ($8 / $0.20 / $40). El archivo solo lleva tarifas estándar: no modela el recargo por prompts muy largos (Haiku 5.5 por encima de 100K tokens; OpenAI por encima de 272K tokens de entrada), los descuentos de batch/flex, el recargo de residencia de datos ni la escritura en caché. Un modelo que no está en el archivo se registra con sus tokens y **coste NULL**: no se inventan precios. Al cambiar precios o añadir un modelo, se edita el archivo y se actualizan `version` y `updatedAt`.

## Presupuesto mensual

`AI_MONTHLY_BUDGET_USD` (por defecto 50; un valor vacío o inválido mantiene el valor por defecto).

| Gasto del mes | Efecto |
|---|---|
| < 80 % | Ninguno. |
| >= 80 % | Aviso (log + Sentry), una vez por mes. |
| >= 100 % | El servicio **no se corta**: el coach responde en modo ahorro (razonamiento `none`, tope de `AI_DEGRADED_MAX_COMPLETION_TOKENS`, por defecto 800, e instrucción de brevedad en el contexto) y se avisa una vez. |

El gasto del mes se lee de `costes_por_proveedor` (cada 60 s) más lo informado desde entonces y las llamadas del clasificador de seguridad (estas últimas solo en memoria: no pertenecen a una sesión). Los costes de modelos sin precio no suman. La detección de crisis y las respuestas de seguridad no se limitan nunca por presupuesto.

## Límites por usuario

El limitador de la API (`middleware/apiRateLimit.ts`) ya ofrece límites por minuto y por día para el chat (`CHAT_MAX_PER_MINUTE`, `CHAT_MAX_PER_DAY`), así que no se añade otro. El valor por defecto de `CHAT_MAX_PER_DAY` es **60 mensajes por usuario y día** (uso razonable); se puede cambiar con esa variable de entorno. Los mensajes con una frase explícita de riesgo (nivel `RISK`/`IMMINENT` de la capa de patrones) no cuentan en esos dos límites, porque se responden sin llamar al modelo.

## Nombres de variables

`LLM_MODEL_CHAT`, `LLM_MODEL_FALLBACK`, `LLM_MODEL_CLASSIFIER`, `LLM_REASONING_EFFORT_CHAT`, `LLM_REASONING_EFFORT_CLASSIFIER` y `LLM_PROVIDER_ORDER`. Los nombres `OPENAI_MODEL`, `OPENAI_FALLBACK_MODEL`, `OPENAI_REASONING_EFFORT` y `ANTHROPIC_*` siguen funcionando; si ambos existen, gana el nombre nuevo.
