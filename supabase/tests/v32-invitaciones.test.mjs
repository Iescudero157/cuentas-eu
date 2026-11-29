// V32 · Programa de invitaciones (29-nov-2026): la migración 20261129100000_invitaciones.sql sobre PGlite, con el
// esquema y todas las migraciones. Comprueba que el alta con ?inv= apunta la invitación, que un código malo o un fallo
// de la tabla de invitaciones NO impiden el alta, el código propio (mi_codigo_invitacion), la RLS y un premio por NIF.
import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const SUPA = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIGRACION = join(SUPA, 'migrations', '20261129100000_invitaciones.sql')
const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
let fallos = 0
const ok = (n) => console.log(`  ok  ${n}`)
const ko = (n, m) => {
  fallos++
  console.log(`  MAL ${n}: ${m}`)
}
const check = (n, cond, det = '') => (cond ? ok(n) : ko(n, det))

await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create or replace function auth.role() returns text language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
  grant usage on schema public to anon, authenticated, service_role;
  grant usage on schema auth to anon, authenticated, service_role;
`)
const ficheros = [
  join(SUPA, 'schema.sql'),
  join(SUPA, 'schema-update.sql'),
  ...readdirSync(join(SUPA, 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => join(SUPA, 'migrations', f)),
]
for (const f of ficheros) {
  try {
    await db.exec(readFileSync(f, 'utf8'))
  } catch (e) {
    ko(`aplica ${f.split(/[\\/]/).pop()}`, e.message)
  }
}
check(`esquema y ${ficheros.length - 2} migraciones aplicadas`, fallos === 0)
try {
  await db.exec(readFileSync(MIGRACION, 'utf8'))
  ok('la migración se puede volver a ejecutar')
} catch (e) {
  ko('la migración se puede volver a ejecutar', e.message)
}

const comoUsuario = async (uid, sql) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false), set_config('request.jwt.claim.role', 'authenticated', false); set role authenticated;`)
  try {
    return await db.query(sql)
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', '', false);`)
  }
}
const filas = async (sql) => (await db.query(sql)).rows

const P = '11111111-1111-4111-8111-111111111111' // padrino
const I = '22222222-2222-4222-8222-222222222222' // invitada con el enlace
const J = '33333333-3333-4333-8333-333333333333' // alta con un código que no existe
const K = '44444444-4444-4444-8444-444444444444' // alta con la tabla de invitaciones rota
const L = '55555555-5555-4555-8555-555555555555' // otra invitada con el mismo NIF

await db.exec(`insert into auth.users (id, email) values ('${P}', 'padrino@ejemplo.es')`)
check('el alta normal crea el perfil', (await filas(`select 1 from public.profiles where id = '${P}'`)).length === 1)

const c1 = (await comoUsuario(P, `select public.mi_codigo_invitacion() as c`)).rows[0].c
const c2 = (await comoUsuario(P, `select public.mi_codigo_invitacion() as c`)).rows[0].c
check('mi_codigo_invitacion crea un código de 8 caracteres', /^[A-Z0-9]{8}$/.test(c1 ?? ''), String(c1))
check('y devuelve siempre el mismo', c1 === c2, `${c1} / ${c2}`)
check('sin sesión no hay código', (await filas(`select public.mi_codigo_invitacion() as c`))[0].c === null)

await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${I}', 'invitada@ejemplo.es', '{"name":"Ana","inv":" ${c1.toLowerCase()} "}')`)
const inv = await filas(`select padrino_id, estado, codigo from public.invitaciones where invitado_id = '${I}'`)
check(
  'el alta con ?inv= apunta la invitación pendiente',
  inv.length === 1 && inv[0].padrino_id === P && inv[0].estado === 'pendiente' && inv[0].codigo === c1,
  JSON.stringify(inv)
)
check('y crea el perfil', (await filas(`select 1 from public.profiles where id = '${I}'`)).length === 1)

await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${J}', 'j@ejemplo.es', '{"inv":"NOEXISTE9"}')`)
check(
  'un código que no existe no apunta nada y el alta sale',
  (await filas(`select 1 from public.profiles where id = '${J}'`)).length === 1 &&
    (await filas(`select 1 from public.invitaciones where invitado_id = '${J}'`)).length === 0
)

await db.exec(`alter table public.invitaciones add constraint prueba_rota check (codigo = 'imposible') not valid`)
let altaSale = true
try {
  await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${K}', 'k@ejemplo.es', '{"inv":"${c1}"}')`)
} catch (e) {
  altaSale = false
  ko('alta con la tabla de invitaciones rota', e.message)
}
await db.exec(`alter table public.invitaciones drop constraint prueba_rota`)
check(
  'si falla lo de la invitación, el alta sale igual',
  altaSale && (await filas(`select 1 from public.profiles where id = '${K}'`)).length === 1 &&
    (await filas(`select 1 from public.invitaciones where invitado_id = '${K}'`)).length === 0
)

let bloqueada = false
try {
  await comoUsuario(P, `select * from public.invitaciones`)
} catch {
  bloqueada = true
}
check('los usuarios no pueden leer public.invitaciones', bloqueada)
const vePadrino = (await comoUsuario(P, `select count(*)::int as n from public.codigos_invitacion`)).rows[0].n
const veInvitada = (await comoUsuario(I, `select count(*)::int as n from public.codigos_invitacion`)).rows[0].n
check('cada usuario solo ve su propio código (RLS)', vePadrino === 1 && veInvitada === 0, `${vePadrino} / ${veInvitada}`)
let directo = false
try {
  await comoUsuario(I, `insert into public.codigos_invitacion (user_id, codigo) values ('${I}', 'ELEGIDO1')`)
} catch {
  directo = true
}
check('nadie se pone un código a mano', directo)

await db.exec(`update public.invitaciones set estado = 'premiada', nif_huella = 'h-nif', email_huella = 'h-email-1', resuelta_at = now() where invitado_id = '${I}'`)
await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${L}', 'l@ejemplo.es', '{"inv":"${c1}"}')`)
let repetido = false
try {
  await db.exec(`update public.invitaciones set estado = 'premiada', nif_huella = 'h-nif', email_huella = 'h-email-2' where invitado_id = '${L}'`)
} catch {
  repetido = true
}
check('no puede haber dos premios con el mismo NIF', repetido)

console.log(fallos ? `\n${fallos} FALLOS` : '\nTODO OK')
process.exit(fallos ? 1 : 0)
