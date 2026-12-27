# Rasgasobres con Supabase y Vercel: requisitos

## Qué hace
Login con invitación, apertura de sobres, sellado (1 a 6), salas de draft de 2 a 8 sin bots (Pick-Two o clásico) y mazo descargable como lista plana `.txt`.

## Arquitectura
- Web estática (`web/`) en Vercel.
- Supabase: Auth, base de datos y toda la lógica en funciones SQL.
- Las salas se actualizan consultando cada 2 segundos.

## Seguridad
- Sin invitación no se puede crear cuenta.
- Las tablas están en un esquema no expuesto, con RLS activado; solo se accede por funciones que comprueban el usuario.
- El servidor genera sobres y valida picks; cada jugador solo recibe lo suyo.
- La clave publicable puede estar en la web. La secret o service_role, nunca.
- La sesión se guarda en el navegador (localStorage).

## Puesta en marcha
1. Crea un proyecto en Supabase.
2. Base de datos: conecta GitHub en Supabase (Project Settings > Integrations > GitHub), directorio de trabajo `.`, rama `main` y activa "Deploy to production". Haz un push que incluya `supabase/`. Hazlo antes de los pasos 4 y 7. Sin integración: pega el archivo de `supabase/migrations/` en el SQL Editor (entonces no actives después la integración sin marcarlo como aplicado).
3. Authentication: activa el proveedor Email, desactiva "Confirm email" y pon longitud mínima de contraseña 10.
4. SQL Editor: `insert into app.invites(code) values ('UN-CODIGO-LARGO-Y-SECRETO');`
5. Pon la URL y la clave publicable en `web/config.js`.
6. Sube la carpeta a GitHub (puede ser privado). En Vercel: "Add New Project", importa el repositorio, pon **Root Directory** = `web` y pulsa Deploy.
7. Regístrate en la web con tu código y hazte administrador:
   `update app.profiles set admin = true where uid = (select id from auth.users where email = 'tu@correo.es');`
8. En la web, "Importar colección" con su código de Scryfall.

## Mantenimiento
- El plan gratuito pausa el proyecto tras una semana sin actividad: "Resume project" en el panel.
- Cambiar una contraseña olvidada:
  `update auth.users set encrypted_password = extensions.crypt('NuevaClaveTemporal', extensions.gen_salt('bf')) where email = 'x@y.es';`

## Limitaciones
- Reparto aproximado: 10 comunes, 3 infrecuentes y 1 rara o mítica; sin foils.
- Las últimas cartas se guardan solo en ese navegador.

## Pendiente
Consejero con IA, sonido, ampliar carta, más de 8 jugadores, cambiar la propia contraseña.

## Actualizar
Cambia los archivos, `git commit` y `git push`: Vercel publica solo. Con la integración de GitHub, cada archivo nuevo en `supabase/migrations/` se aplica solo al llegar a `main`.
- Proyecto no oficial; las imágenes de las cartas vienen de Scryfall.

## Despliegue: llevar los cambios a `main`
1. Crea una rama: `git switch -c cambio-x`
2. Haz el cambio, comprueba `node --check web/app.js`, anótalo en `CHANGELOG.md` y haz commit.
3. `git push -u origin cambio-x`. Vercel crea una vista previa de la web. Ojo: usa la **misma base de datos** que producción, y los cambios de SQL aún no están aplicados.
4. Revisa el diff (sobre todo `supabase/`) y fusiona en `main` con un Pull Request.
5. Al llegar a `main`, Vercel publica la web y Supabase aplica las migraciones nuevas. Comprueba que ambos terminan sin error.

Van por separado y sin orden garantizado: procura que la base de datos siga sirviendo a la web anterior.

## Desarrollo en local
Necesitas Docker, Node.js y Python. Usa una base de datos propia en tu equipo: no toca la de producción.
1. `npx supabase start` (aplica las migraciones). Copia la clave publicable o anon en la parte local de `web/config.js`.
2. En http://127.0.0.1:54323 (SQL Editor) crea tu invitación y hazte administrador como en la puesta en marcha.
3. `python -m http.server 8000 -d web` y abre http://localhost:8000
4. Tras crear una migración, `npx supabase db reset` la prueba desde cero (borra solo los datos locales).

## Colaborar con un amigo
- En GitHub: Settings > Collaborators. Protege `main` para exigir Pull Request.
- En Vercel Hobby con repositorio **privado** no se despliegan los commits de otra persona. Usa un repositorio **público** (sin secretos) o un plan de pago.
- Quien pueda fusionar en `main` puede cambiar la base de datos de producción: revisa sus cambios en `supabase/`.
- No necesita acceso a tus paneles de Supabase ni de Vercel.
