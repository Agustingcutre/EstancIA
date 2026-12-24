# EstancIA 2.0

Gestión agropecuaria con asistente por voz y texto dentro de la aplicación, pensada para trabajar también sin señal.

**Estado:** en desarrollo, no apto para uso real. Funcionan hacienda, sanidad, reproducción, calendario y forraje, en la web y en la app. Qué está hecho y qué falta: [STATUS.md](STATUS.md) y [matriz](docs/TRACEABILITY.md).

## Qué podés hacer hoy

- Crear la organización, los campos, los potreros con su contorno y los depósitos.
- Invitar gente con un rol y con acceso a todos los campos o a algunos.
- Llevar rodeos por potrero y categoría, con traslados, pesadas, servicio, tacto, nacimientos y destete.
- Registrar vacunaciones con lote y vencimiento, según protocolos que valida un veterinario.
- Ver en un calendario lo que viene, lo atrasado y si alcanza el insumo. Se arma solo con lo registrado.
- Hacer todo eso hablando, escribiendo o con un formulario, y anular un error dejando rastro.
- Trabajar desde el celular sin señal; se envía al recuperar la conexión.
- Ver quién cambió qué y cuándo.

La voz usa el reconocimiento del teléfono o del navegador, sin contratar nada. Falta probarla en un teléfono real.

## Desarrollo local

Hace falta Node.js 24, pnpm 12 y PostgreSQL 16 o 17 con PostGIS.

```bash
corepack enable
pnpm install
cp apps/api/.env.example apps/api/.env      # revisá las conexiones
cp apps/web/.env.example apps/web/.env.local
pnpm db:setup                               # crea base, usuario y tablas
pnpm db:seed                                # datos demo, sintéticos
pnpm dev:api                                # http://localhost:8787
pnpm dev:web                                # http://localhost:3000, en otra terminal
```

Ingresá con `demo@estancia.local`. En desarrollo no hay contraseña; ese ingreso no arranca con `NODE_ENV=production`.

¿No tenés PostgreSQL? `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgis/postgis:17-3.6`

### App móvil

```bash
cp apps/mobile/.env.example apps/mobile/.env   # IP de tu computadora, y HOST=0.0.0.0 en apps/api/.env
pnpm --filter @estancia/mobile android         # o ios
```

Requiere Android Studio o Xcode. No funciona en Expo Go, porque la base local va cifrada.

### Pruebas

```bash
pnpm test                               # reglas, API, base de datos y sincronización
pnpm --filter @estancia/web build
pnpm --filter @estancia/mobile export:web
pnpm exec playwright install chromium
pnpm test:e2e                           # recorridos en navegador
```

## Documentación

[Arquitectura](docs/ARCHITECTURE.md) · [Dominio](docs/DOMAIN.md) · [Diseño](docs/DESIGN.md) · [Decisiones](docs/DECISIONS.md) · [Seguridad](docs/SECURITY.md) · [Sin conexión](docs/OFFLINE.md) · [Asistente](docs/VOICE.md) · [Vision](docs/VISION_VALIDATION.md) · [Integraciones](docs/INTEGRATIONS.md) · [Pruebas](docs/QA.md) · [Especificación](docs/PRODUCT_SPEC.md)
