# Instrucciones para asistentes de código
Rasgasobres: web estática en `web/` (HTML, CSS y JS sin frameworks ni compilación) en Vercel, con Supabase (`supabase/migrations/`). Textos en español.

- Haz cambios pequeños y solo en lo que se pide.
- La clave secret o service_role nunca va en el repositorio ni en la web.
- No sobrescribas `web/config.js`.
- No quites RLS, comprobaciones de usuario ni los `revoke`. No expongas el esquema `app`.
- No edites migraciones ya aplicadas. Para cambiar la base de datos crea `supabase/migrations/AAAAMMDDHHMMSS_descripcion.sql` (usa `create or replace function`). Al llegar a `main` se aplica sola en producción.
- Pinta texto con `textContent`, nunca con `innerHTML`.
- Comprueba con `node --check web/app.js` y enseña el diff antes de terminar.
- En cada cambio, añade una línea en `CHANGELOG.md`.
