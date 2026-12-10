# GrowAgentAI 🌱

[![GitHub License](https://img.shields.io/github/license/hvilleg-dev/GrowAgentAI?style=flat-square)](../LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/hvilleg-dev/GrowAgentAI?style=social)](https://github.com/hvilleg-dev/GrowAgentAI)
[![GitHub Forks](https://img.shields.io/github/forks/hvilleg-dev/GrowAgentAI?style=social)](https://github.com/hvilleg-dev/GrowAgentAI)
[![Discord Community](https://img.shields.io/badge/chat-discord-7289da?style=flat-square)](https://discord.gg/growagentai)

**Una plataforma de coaching conversacional con IA que adapta el marco GROW a una experiencia sencilla de cinco pasos para acompañar y dar seguimiento a objetivos.**

[English](../README.md) | **Español**

**Versión:** 2.0.0  
**Estado:** en producción; el refuerzo de seguridad y las nuevas funciones están en curso (ver [CHANGELOG.md](../CHANGELOG.md) y [SECURITY.md](../SECURITY.md))

### Qué hace
- Sesiones de coaching conversacionales guiadas por el marco GROW, mostradas en cinco pasos con seguimiento de fase
- Metas con contexto GROW estructurado (realidad, opciones, voluntad)
- Temporizador de sesión con pausa por inactividad y límite de 45 minutos
- Autenticación en dos pasos (TOTP), opcional por usuario
- Interfaz bilingüe: español e inglés
- Detección de crisis (por palabras clave) con mensajes de derivación
- Recuperación de conocimiento (RAG) desde PostgreSQL + pgvector

### Proveedores de IA
OpenAI es el proveedor principal (`gpt-6-luna` por defecto) y un segundo modelo de OpenAI actúa como respaldo
automático (`gpt-6.1-terra`). Anthropic Claude es opcional: solo se registra si están definidas `ANTHROPIC_API_KEY`
y `ANTHROPIC_MODEL`. Los modelos y el esfuerzo de razonamiento se configuran con variables de entorno
(ver `backend/.env.example` y `backend/src/config/providers.ts`). Las respuestas en streaming no están implementadas.

## 🚀 Inicio Rápido (desarrollo local)

### Requisitos Previos
- Node.js 18 o superior (la CI usa 18 y 22)
- PostgreSQL con la extensión [pgvector](https://github.com/pgvector/pgvector) (producción y CI usan PostgreSQL 18), o una base gratuita en [Neon](https://neon.tech)
- Una clave de API de OpenAI (necesaria para el chat)

### Ejecutarlo

```bash
git clone https://github.com/hvilleg-dev/GrowAgentAI.git
cd GrowAgentAI/backend

cp .env.example .env        # el backend solo lee backend/.env
# edita .env: DATABASE_URL, JWT_SECRET, OPENAI_API_KEY (CORS_ORIGIN ya permite el servidor de desarrollo de Vite)

npm install                 # pnpm también funciona; el lockfile es el de pnpm
npm run dev                 # API en http://localhost:3000 (las migraciones pendientes se aplican al arrancar)

# en otra terminal
cd ../frontend/packages/web
echo 'VITE_API_URL=http://localhost:3000' > .env.development.local   # sustituye a .env.development
npm install
npm run dev                 # aplicación web en http://localhost:5173
```

Detalles, solución de problemas y el resto de comandos: [Guía de instalación](01_INSTALLATION.md).
Producción **no** se despliega con Docker: corre como unidad systemd de usuario detrás de Caddy; ver [`deploy/README.md`](../deploy/README.md).

Para el método de coaching simplificado, consulta [Método de coaching en cinco pasos](COACHING_METHOD_5_STEPS.md).

## 📚 Documentación

| Documento | Propósito |
|-----------|-----------|
| [**Empieza aquí**](00_START_HERE.md) | Orientación y orden de lectura |
| [**Inicio rápido**](02_QUICK_START.md) | El camino más corto a una copia local en marcha |
| [**Instalación**](01_INSTALLATION.md) | Configuración local paso a paso |
| [**Arquitectura**](03_ARCHITECTURE.md) | Diseño del sistema y componentes |
| [**Referencia API**](04_API_REFERENCE.md) | Endpoints del backend |
| [**Guía del frontend**](05_FRONTEND.md) | Estructura de la aplicación web |
| [**Base de datos**](06_DATABASE.md) | Tablas, migraciones y carga de datos |
| [**Pruebas**](07_TESTING.md) | Pruebas unitarias, de integración y del frontend |
| [**Despliegue**](08_DEPLOYMENT.md) y [`deploy/`](../deploy/README.md) | Cómo se despliega producción |
| [**Notas de seguridad**](09_SECURITY.md) | Prácticas de seguridad (la política es [SECURITY.md](../SECURITY.md)) |
| [**Estado de cumplimiento**](10_COMPLIANCE.md) | Qué hay y qué no hay |
| [**FAQ**](11_FAQ.md) | Preguntas frecuentes |
| [**Solución de problemas**](12_TROUBLESHOOTING.md) | Problemas comunes y arreglos |
| [**Roadmap**](13_ROADMAP.md) | Dirección del proyecto |
| [**Método de cinco pasos**](COACHING_METHOD_5_STEPS.md) | Flujo de coaching de cara al usuario |
| [**Motor de progreso**](PROGRESS_ENGINE_SPEC.md) | Hitos, compromisos y progreso medible (especificación) |

## 🏗️ Stack Tecnológico

### Backend
- **Runtime:** Node.js 18+ con TypeScript
- **Framework:** Express
- **ORM:** TypeORM; el esquema solo cambia mediante migraciones
- **Base de datos:** PostgreSQL + pgvector (embeddings / RAG)
- **Proveedores de IA:** OpenAI (principal y respaldo); Anthropic Claude opcional
- **Autenticación:** tokens de sesión JWT (24 h), contraseñas con scrypt, autenticación en dos pasos TOTP opcional
- **Logs / errores:** Winston y Sentry (opcional)
- **Validación:** Joi (rutas de autenticación; aún no aplicada en todas partes)
- **Middleware de seguridad:** Helmet, lista de orígenes CORS, límites de peticiones

### Frontend
- **Web:** React 18 + Vite + TailwindCSS (`frontend/packages/web`)
- **Escritorio:** paquete Electron (`frontend/packages/desktop`)
- **Componentes de UI:** Headless UI + Radix UI
- **Estado y datos:** Redux Toolkit, React Query, Axios
- **Pruebas:** Vitest y Testing Library (unitarias), Playwright (extremo a extremo)

### Infraestructura
- **Servidor del backend:** VM de Oracle, unidad systemd de usuario, proxy inverso Caddy (HTTPS), Postgres en Neon
- **Alojamiento del frontend:** Vercel (compila `main` automáticamente)
- **CI:** GitHub Actions (tipos, pruebas con cobertura y build del backend en Node 18 y 22 contra PostgreSQL + pgvector, prueba de humo del servidor compilado, auditoría de dependencias, escaneo de secretos)

## 📂 Estructura del Proyecto

```
GrowAgentAI/
├── README.md                       # Archivo principal
├── LICENSE                         # Licencia GNU AGPLv3
├── CLA.md                          # Acuerdo de Licencia de Contribuidor
├── CONTRIBUTING.md                 # Guía de contribución
├── CODE_OF_CONDUCT.md              # Normas de la comunidad
├── SECURITY.md                     # Política de seguridad y estado actual
├── CHANGELOG.md                    # Historial de versiones
│
├── .github/workflows/              # ci.yml, security-scan.yml, deploy-lint.yml, release.yml (manual)
│
├── backend/                        # API Express + TypeORM
│  ├── src/                         # app.ts (entrada), createApp.ts, controllers/, routes/, services/,
│  │                                # database/ (entidades y migraciones), middleware/, utils/, scripts/
│  ├── tests/                       # unit/ e integration/ (supertest contra un Postgres real)
│  ├── base_conocimientos/          # Plantillas de system prompt en tiempo de ejecución
│  ├── start.js                     # Entrada del build compilado (npm start)
│  └── .env.example                 # Plantilla de entorno (copiar a backend/.env)
│
├── frontend/packages/
│  ├── web/                         # Aplicación React (Vite); desplegada en Vercel
│  └── desktop/                     # Aplicación Electron
│
├── deploy/                         # unidad systemd, bloque de Caddy (solo documentación), deploy.sh, guía
├── docs/                           # Documentación
├── docker-compose*.yml, Dockerfile # Archivos de contenedores para pruebas locales; no es como corre producción
└── pnpm-workspace.yaml, pnpm-lock.yaml   # Workspace del backend y lockfile
```

## 🎓 Base de Conocimiento

GrowAgentAI recupera conocimiento de coaching de un índice PostgreSQL/pgvector (`knowledge_chunks`, consultado por
`backend/src/utils/knowledgeSearch.ts`). El corpus fuente no se distribuye en este repositorio; los fragmentos se
cargan manualmente con `npm run seed:kb` (desde `backend/`; haz una copia de seguridad antes de ejecutarlo contra datos reales).
`backend/base_conocimientos/` contiene solo las plantillas de system prompt en tiempo de ejecución.

Marcos y metodologías en los que se apoya el contenido: el modelo GROW, las competencias ICF, el modelo C.O.A.C.H.
(Ortiz & Webb), bancos de preguntas (McPheat), preguntas de liderazgo (Posner) y pensamiento crítico (Elder & Paul).

## 🤝 Contribuir

¡Las contribuciones son bienvenidas! Consulta [CONTRIBUTING.md](../CONTRIBUTING.md) para reportar errores, proponer
funciones, preparar el entorno, estándares de código y el proceso de PR.

### Flujo Rápido de Contribución
```bash
# 1. Haz fork y clona
git clone https://github.com/<tu-usuario>/GrowAgentAI.git
cd GrowAgentAI

# 2. Crea una rama
git checkout -b feature/tu-funcion

# 3. Haz cambios y compruébalos (backend; desde backend/)
npm run typecheck
npm test                                   # las pruebas de integración necesitan TEST_DATABASE_URL, ver 07_TESTING.md
# frontend (desde frontend/packages/web): npm test -- --run

# 4. Commit, push y abre un PR
git add <los archivos que cambiaste>
git commit -m "feat(scope): descripción"
git push origin feature/tu-funcion
```

## 🔐 Seguridad

**NO reportes vulnerabilidades de seguridad en issues públicos.**

Consulta [SECURITY.md](../SECURITY.md) para el proceso de divulgación responsable, cómo reportar vulnerabilidades y un
resumen honesto de lo que está y no está implementado.

## 📄 Licencia

Este proyecto está licenciado bajo la **Licencia GNU Affero General Public License v3** - ver archivo [LICENSE](../LICENSE) para detalles.

**Estás libre de:**
- Usar comercialmente
- Modificar el código
- Distribuir copias
- Usar privadamente

**Debes:**
- Incluir la licencia & aviso de copyright
- Divulgar el código fuente

## 🙋 Soporte & Comunidad

- **¿Preguntas?** Consulta la [FAQ](11_FAQ.md)
- **¿Problemas?** Revisa la [Solución de problemas](12_TROUBLESHOOTING.md)
- **Discusiones:** [GitHub Discussions](https://github.com/hvilleg-dev/GrowAgentAI/discussions)
- **Discord:** [Únete a la comunidad](https://discord.gg/growagentai)
- **Email:** support@growagentai.com (placeholder)

## 🛣️ Roadmap

Consulta [13_ROADMAP.md](13_ROADMAP.md) para la dirección del proyecto.

## 👥 Créditos

Construido con cariño por la comunidad de coaching para el crecimiento personal y profesional.

### Marcos & Metodologías
- ICF (International Coach Federation)
- Ortiz & Webb (Modelo C.O.A.C.H.)
- Sean McPheat (400 Preguntas)
- James Posner (Liderazgo)
- Richard Paul & Linda Elder (Pensamiento Crítico)

## ⭐ Apoyo

Si GrowAgentAI te resulta útil, dale una estrella al repositorio, compártelo, reporta errores y sugiere funciones.

## 📝 Changelog

Consulta [CHANGELOG.md](../CHANGELOG.md) para el historial de versiones.

---

**Hecho para el coaching y el crecimiento personal** | [Licencia](../LICENSE) | [Seguridad](../SECURITY.md) | [Contribuir](../CONTRIBUTING.md)
