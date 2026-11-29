-- Programa de invitaciones de KUENTAS.EU: «un mes gratis por invitado» (29-nov-2026, aprobado por Iván).
--
-- · Cada usuario tiene un código (public.codigos_invitacion) y su enlace app.kuentas.eu/registro?inv=CODIGO. El código
--   se crea la primera vez que se pide desde Ajustes (función mi_codigo_invitacion). No se toca public.profiles.
-- · El alta guarda el código en los metadatos del usuario (signUp options.data.inv) y el trigger
--   on_auth_user_created_invitacion apunta la invitación en public.invitaciones. Es DEFENSIVO: si algo falla con el
--   código, deja un aviso (WARNING) y el alta sale igual. handle_new_user, el que crea el perfil, no cambia.
-- · El cron diario /api/cron/invitaciones (lib/invitaciones.ts) decide los premios con la service_role: alarga
--   profiles.plan_expires_at o, si el padrino está en Gratis, le da un mes del plan Autónomo. No toca Stripe ni el TPV.
--
-- Se aplica en el SQL Editor de Supabase (pegar y Run). Es idempotente y no cambia ninguna fila que ya exista.

BEGIN;

-- 1) Códigos de invitación: uno por usuario. Cada usuario lee el suyo; solo los crea la base.
CREATE TABLE IF NOT EXISTS public.codigos_invitacion (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  codigo text NOT NULL UNIQUE CHECK (codigo ~ '^[A-Z0-9]{6,16}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.codigos_invitacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.codigos_invitacion FROM anon, authenticated;
GRANT SELECT ON public.codigos_invitacion TO authenticated;
GRANT ALL ON public.codigos_invitacion TO service_role;
DROP POLICY IF EXISTS "Cada usuario ve su codigo de invitacion" ON public.codigos_invitacion;
CREATE POLICY "Cada usuario ve su codigo de invitacion" ON public.codigos_invitacion
  FOR SELECT USING (auth.uid() = user_id);

-- 2) Invitaciones: quién invitó a quién y en qué quedó. Solo la usan el servidor (service_role) y los triggers.
--    Si el padrino o el invitado borran su cuenta, la fila se queda sin su id y las huellas (SHA-256 del NIF y del
--    email normalizados) siguen impidiendo un segundo premio con el mismo NIF o email.
CREATE TABLE IF NOT EXISTS public.invitaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  padrino_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  invitado_id uuid UNIQUE REFERENCES auth.users (id) ON DELETE SET NULL,
  codigo text NOT NULL,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'premiada', 'descartada')),
  motivo text,
  nif_huella text,
  email_huella text,
  premio_plan text CHECK (premio_plan IS NULL OR premio_plan IN ('autonomo', 'creator', 'business')),
  premio_hasta timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  resuelta_at timestamptz
);
CREATE INDEX IF NOT EXISTS invitaciones_padrino_estado_idx ON public.invitaciones (padrino_id, estado);
CREATE INDEX IF NOT EXISTS invitaciones_pendientes_idx ON public.invitaciones (created_at) WHERE estado = 'pendiente';
-- Un premio por NIF y otro por email como mucho (y uno por invitado: invitado_id es único).
CREATE UNIQUE INDEX IF NOT EXISTS invitaciones_premio_nif_key
  ON public.invitaciones (nif_huella) WHERE estado = 'premiada';
CREATE UNIQUE INDEX IF NOT EXISTS invitaciones_premio_email_key
  ON public.invitaciones (email_huella) WHERE estado = 'premiada';
ALTER TABLE public.invitaciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invitaciones FROM anon, authenticated;
GRANT ALL ON public.invitaciones TO service_role;

-- 3) Código nuevo: 8 caracteres sin 0/O ni 1/I/L, para dictarlo y copiarlo sin errores.
CREATE OR REPLACE FUNCTION public.generar_codigo_invitacion()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  alfabeto constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  candidato text;
BEGIN
  FOR intento IN 1..20 LOOP
    candidato := '';
    FOR i IN 1..8 LOOP
      candidato := candidato || substr(alfabeto, 1 + floor(random() * length(alfabeto))::int, 1);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM public.codigos_invitacion ci WHERE ci.codigo = candidato) THEN
      RETURN candidato;
    END IF;
  END LOOP;
  RAISE EXCEPTION 'No hay un código de invitación libre';
END;
$$;
REVOKE ALL ON FUNCTION public.generar_codigo_invitacion() FROM PUBLIC, anon, authenticated;

-- 4) El código de quien lo pide desde Ajustes (su sesión): se crea la primera vez.
CREATE OR REPLACE FUNCTION public.mi_codigo_invitacion()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_usuario uuid := auth.uid();
  v_codigo text;
BEGIN
  IF v_usuario IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT ci.codigo INTO v_codigo FROM public.codigos_invitacion ci WHERE ci.user_id = v_usuario;
  IF v_codigo IS NULL THEN
    INSERT INTO public.codigos_invitacion (user_id, codigo)
    VALUES (v_usuario, public.generar_codigo_invitacion())
    ON CONFLICT DO NOTHING;
    SELECT ci.codigo INTO v_codigo FROM public.codigos_invitacion ci WHERE ci.user_id = v_usuario;
  END IF;
  RETURN v_codigo;
END;
$$;
REVOKE ALL ON FUNCTION public.mi_codigo_invitacion() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_codigo_invitacion() TO authenticated;

-- 5) Alta con invitación: apunta la invitación para el cron. DEFENSIVO: cualquier error se queda en un WARNING y el
--    alta (y el perfil que crea handle_new_user) sale igual.
CREATE OR REPLACE FUNCTION public.alta_con_invitacion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_codigo text;
  v_padrino uuid;
BEGIN
  BEGIN
    v_codigo := upper(btrim(coalesce(NEW.raw_user_meta_data ->> 'inv', '')));
    IF v_codigo ~ '^[A-Z0-9]{6,16}$' THEN
      SELECT ci.user_id INTO v_padrino FROM public.codigos_invitacion ci WHERE ci.codigo = v_codigo;
      IF v_padrino IS NOT NULL AND v_padrino <> NEW.id THEN
        INSERT INTO public.invitaciones (padrino_id, invitado_id, codigo)
        VALUES (v_padrino, NEW.id, v_codigo)
        ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'alta_con_invitacion: invitación de % sin apuntar (%)', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_invitacion ON auth.users;
CREATE TRIGGER on_auth_user_created_invitacion
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.alta_con_invitacion();

COMMIT;

-- Comprobación (lo que enseña el editor al terminar): todo a true y trigger_alta = 1.
SELECT to_regclass('public.codigos_invitacion') IS NOT NULL AS tabla_codigos,
       to_regclass('public.invitaciones') IS NOT NULL AS tabla_invitaciones,
       to_regprocedure('public.mi_codigo_invitacion()') IS NOT NULL AS funcion_codigo,
       (SELECT count(*) FROM pg_trigger WHERE tgname = 'on_auth_user_created_invitacion') AS trigger_alta;
