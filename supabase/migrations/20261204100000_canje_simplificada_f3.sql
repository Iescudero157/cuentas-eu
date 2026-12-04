-- 4-dic-2026 · Canje de una factura simplificada por una factura completa (F3).
--
-- Cuando el destinatario de una factura simplificada (F2) pide la factura completa a su nombre:
--   · no es una rectificativa (art. 15.6 RD 1619/2012: no lo son las facturas expedidas en sustitución o
--     canje de facturas simplificadas expedidas con anterioridad, si estas cumplían el art. 7.1);
--   · en VERI*FACTU se registra con TipoFactura F3 («factura emitida en sustitución de facturas
--     simplificadas facturadas y declaradas») e identifica la simplificada en FacturasSustituidas.
--
-- 1) invoices.sustituye_invoice_id: en la factura completa (F3), la simplificada a la que sustituye.
-- 2) Estado nuevo 'sustituida' para la simplificada canjeada (sus importes no se cuentan dos veces).
-- 3) invoices_fiscal_guard (idéntico a 20261126100000 más el canje): emitida → sustituida solo para una F2
--    con factura sustituta en vigor; sustituida → emitida solo si la sustituta se anuló;
--    sustituye_invoice_id es inmutable una vez emitida la factura.
-- 4) sif_emitir_factura (idéntica a 20261120100000 más el canje): una F3 exige sustituye_invoice_id; bloquea
--    la simplificada, comprueba que es una F2 emitida de los mismos importes y que el registro la identifica,
--    y la marca 'sustituida'. Una simplificada sustituida ya no se rectifica: se rectifica la completa.
-- 5) sif_anular_factura (idéntica a 20260913100000 más el canje): al anular una F3, su simplificada vuelve
--    a 'emitida' (el canje queda sin efecto y se puede repetir con los datos buenos).
--
-- Antes de aplicar este SQL la app no puede hacer canjes (falta la columna) y todo lo demás funciona igual.
-- Es idempotente: se puede volver a ejecutar.

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Columna, coherencia e índice
-- -----------------------------------------------------------------------------
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS sustituye_invoice_id uuid REFERENCES public.invoices(id) ON DELETE RESTRICT;
COMMENT ON COLUMN public.invoices.sustituye_invoice_id IS
  'Factura completa (F3) expedida en canje de una simplificada: id de la simplificada sustituida (art. 15.6 RD 1619/2012; FacturasSustituidas de VERI*FACTU).';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'invoices_sustituye_coherente' AND conrelid = 'public.invoices'::regclass
  ) THEN
    ALTER TABLE public.invoices ADD CONSTRAINT invoices_sustituye_coherente CHECK (
      sustituye_invoice_id IS NULL
      OR (sustituye_invoice_id <> id
          AND rectifica_invoice_id IS NULL
          AND (tipo_factura IS NULL OR tipo_factura = 'F3'))
    );
  END IF;
END;
$$;

-- Una simplificada tiene, como mucho, UNA factura sustituta en vigor.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_sustituta_en_vigor_unica
  ON public.invoices (sustituye_invoice_id)
  WHERE sustituye_invoice_id IS NOT NULL AND verifactu_estado IN ('emitida', 'rectificada');

-- -----------------------------------------------------------------------------
-- 2. Estado 'sustituida' (el CHECK original va en línea en 20260911100400, con nombre automático)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.invoices'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%verifactu_estado%'
       AND pg_get_constraintdef(oid) ILIKE '%rectificada%'
       AND pg_get_constraintdef(oid) NOT ILIKE '%sustituida%'
  LOOP
    EXECUTE format('ALTER TABLE public.invoices DROP CONSTRAINT %I', r.conname);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'invoices_verifactu_estado_check' AND conrelid = 'public.invoices'::regclass
  ) THEN
    ALTER TABLE public.invoices ADD CONSTRAINT invoices_verifactu_estado_check
      CHECK (verifactu_estado IN ('borrador', 'emitida', 'rectificada', 'anulada', 'sustituida'));
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Guard de inmutabilidad
-- -----------------------------------------------------------------------------
create or replace function public.invoices_fiscal_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if old.verifactu_estado <> 'borrador' then
      raise exception 'Factura emitida: DELETE prohibido (art. 11 RD 1007/2023). Genere un registro de anulación.';
    end if;
    return old;
  end if;

  if old.verifactu_estado = 'borrador' then
    return new;  -- borradores libres (el flujo de emisión de V07 fija los campos fiscales)
  end if;

  -- Transiciones de estado permitidas:
  --   emitida → rectificada | anulada
  --   emitida → sustituida  (canje: solo una simplificada F2 con factura sustituta en vigor)
  --   sustituida → emitida  (solo si su factura sustituta se anuló)
  if new.verifactu_estado <> old.verifactu_estado then
    if old.verifactu_estado = 'emitida' and new.verifactu_estado in ('rectificada', 'anulada') then
      null;
    elsif old.verifactu_estado = 'emitida' and new.verifactu_estado = 'sustituida' then
      if old.tipo_factura is distinct from 'F2' then
        raise exception 'Canje no permitido: solo se sustituyen facturas simplificadas (F2); esta es %',
          coalesce(old.tipo_factura, 'sin tipo');
      end if;
      if not exists (
        select 1 from public.invoices s
         where s.sustituye_invoice_id = old.id
           and s.user_id = old.user_id
           and s.verifactu_estado in ('emitida', 'rectificada')
      ) then
        raise exception 'Canje no permitido: la simplificada no tiene una factura sustituta emitida';
      end if;
    elsif old.verifactu_estado = 'sustituida' and new.verifactu_estado = 'emitida' then
      if exists (
        select 1 from public.invoices s
         where s.sustituye_invoice_id = old.id
           and s.verifactu_estado in ('emitida', 'rectificada')
      ) then
        raise exception 'La simplificada sigue sustituida: su factura sustituta no está anulada';
      end if;
    else
      raise exception 'Transición de estado Verifactu no permitida: % -> %',
        old.verifactu_estado, new.verifactu_estado;
    end if;
  end if;

  if new.id <> old.id
     or new.user_id <> old.user_id
     or new.number is distinct from old.number
     or new.serie is distinct from old.serie
     or new.ejercicio is distinct from old.ejercicio
     or new.numero_fiscal is distinct from old.numero_fiscal
     or new.emitida_at is distinct from old.emitida_at
     or new.tipo_factura is distinct from old.tipo_factura
     or new.rectifica_invoice_id is distinct from old.rectifica_invoice_id
     or new.sustituye_invoice_id is distinct from old.sustituye_invoice_id
     or new.tipo_rectificativa is distinct from old.tipo_rectificativa
     or new.registro_alta_id is distinct from old.registro_alta_id
     or (old.registro_anulacion_id is not null
         and new.registro_anulacion_id is distinct from old.registro_anulacion_id)
     or (old.pdf_path is not null and new.pdf_path is distinct from old.pdf_path)
     or new.client_id is distinct from old.client_id
     or new.client_name is distinct from old.client_name
     or new.client_nif is distinct from old.client_nif
     or new.client_address is distinct from old.client_address
     or new.client_email is distinct from old.client_email
     or new.items is distinct from old.items
     or new.subtotal is distinct from old.subtotal
     or new.iva is distinct from old.iva
     or new.iva_rate is distinct from old.iva_rate
     or new.irpf is distinct from old.irpf
     or new.irpf_rate is distinct from old.irpf_rate
     or new.total is distinct from old.total
     or new.date is distinct from old.date
     or new.fecha_operacion is distinct from old.fecha_operacion
     or new.operacion_exenta is distinct from old.operacion_exenta
     or new.exencion_detalle is distinct from old.exencion_detalle
     or new.created_at is distinct from old.created_at
  then
    raise exception 'Factura emitida: el contenido fiscal es inmutable (art. 8.2 RD 1007/2023). Use rectificativa o anulación.';
  end if;

  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. sif_emitir_factura: + canje de simplificadas (F3). El resto, idéntico a 20261120100000.
-- -----------------------------------------------------------------------------
create or replace function public.sif_emitir_factura(
  p_user_id uuid,
  p_invoice_id uuid,
  p_registro jsonb,
  p_cuota_total numeric,
  p_importe_total numeric,
  p_serie text default null
)
returns table (
  registro_id uuid,
  correlativo bigint,
  numero integer,
  num_serie_factura text,
  huella text,
  huella_anterior text,
  fecha_hora_huso_gen text,
  primer_registro boolean,
  fecha_expedicion date,
  tipo_factura text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_config        public.sif_config%rowtype;
  v_invoice       public.invoices%rowtype;
  v_rectificada   public.invoices%rowtype;
  v_sustituida    public.invoices%rowtype;
  v_cadena        public.sif_cadena%rowtype;
  v_tipo_factura  text;
  v_clase         text;
  v_exenta        text;
  v_serie         text;
  v_ejercicio     integer;
  v_numero        integer;
  v_nsf           text;
  v_fh            text;
  v_huella_ant    text;
  v_correlativo   bigint;
  v_cadena_entrada text;
  v_huella        text;
  v_encadenamiento jsonb;
  v_registro      jsonb;
  v_registro_id   uuid := gen_random_uuid();
  v_sust_nsf      text;
  v_sust_fecha    text;
begin
  -- Solo el propio usuario (JWT) o el backend con service_role (auth.uid() null)
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'SIF_USUARIO: user_id no coincide con el usuario autenticado';
  end if;

  -- Feature flag por empresa (sif_config.activo) y modalidad
  select * into v_config from public.sif_config c where c.user_id = p_user_id;
  if not found then
    raise exception 'SIF_NO_CONFIGURADO: el obligado no tiene configuración Verifactu';
  end if;
  if not v_config.activo then
    raise exception 'SIF_INACTIVO: el módulo Verifactu no está activado para este obligado';
  end if;
  if v_config.modalidad <> 'verifactu' then
    raise exception 'SIF_MODALIDAD: la modalidad % no está soportada en v1 (V14)', v_config.modalidad;
  end if;

  -- Consistencia mínima del registro recibido
  v_tipo_factura := upper(coalesce(p_registro #>> '{entrada,tipoFactura}', ''));
  if v_tipo_factura not in ('F1','F2','F3','R1','R2','R3','R4','R5') then
    raise exception 'SIF_TIPO_FACTURA: TipoFactura inválido: "%"', v_tipo_factura;
  end if;
  if p_cuota_total is null or p_importe_total is null then
    raise exception 'SIF_IMPORTES: cuota_total e importe_total son obligatorios';
  end if;
  if (p_registro #>> '{entrada,emisor,nif}') is distinct from v_config.nif_obligado then
    raise exception 'SIF_EMISOR: el NIF emisor del registro no coincide con sif_config.nif_obligado';
  end if;

  -- Factura: bloqueada, del usuario y en borrador (emisión única, art. 9 RRSIF)
  select * into v_invoice
    from public.invoices i
   where i.id = p_invoice_id and i.user_id = p_user_id
   for update;
  if not found then
    raise exception 'SIF_FACTURA: factura % no encontrada para el usuario', p_invoice_id;
  end if;
  if v_invoice.verifactu_estado <> 'borrador' then
    raise exception 'SIF_NO_BORRADOR: la factura ya está "%"; una factura solo se emite una vez', v_invoice.verifactu_estado;
  end if;
  if v_invoice.date is null then
    raise exception 'SIF_FECHA: la factura no tiene fecha de expedición';
  end if;
  if v_invoice.rectifica_invoice_id is not null and v_tipo_factura not like 'R%' then
    raise exception 'SIF_RECTIFICATIVA: la factura referencia rectifica_invoice_id pero TipoFactura=%', v_tipo_factura;
  end if;
  -- F3 = canje de una simplificada, y solo eso (art. 15.6 RD 1619/2012)
  if v_tipo_factura = 'F3' and v_invoice.sustituye_invoice_id is null then
    raise exception 'SIF_CANJE: una factura F3 solo se emite en sustitución de una simplificada (falta sustituye_invoice_id)';
  end if;
  if v_invoice.sustituye_invoice_id is not null and v_tipo_factura <> 'F3' then
    raise exception 'SIF_CANJE: la factura sustituye a una simplificada pero TipoFactura=%', v_tipo_factura;
  end if;

  -- Causa de exención: la del registro debe ser exactamente la de la factura
  -- (la app trabaja con una única línea de desglose). Sin esto, el registro
  -- podría decir una cosa y la factura impresa otra.
  v_exenta := p_registro #>> '{entrada,desglose,0,operacionExenta}';
  if v_exenta is distinct from v_invoice.operacion_exenta then
    raise exception 'SIF_EXENTA: la causa de exención del registro (%) no coincide con la de la factura (%)',
      coalesce(v_exenta, 'ninguna'), coalesce(v_invoice.operacion_exenta, 'ninguna');
  end if;

  -- Rectificada: bloquear ANTES que la cadena (orden global invoices → sif_cadena;
  -- evita el interbloqueo con sif_anular_factura) y exigir que sea del MISMO
  -- usuario (aislamiento multi-tenant, defensa en profundidad).
  if v_invoice.rectifica_invoice_id is not null then
    select * into v_rectificada
      from public.invoices i
     where i.id = v_invoice.rectifica_invoice_id and i.user_id = p_user_id
     for update;
    if not found then
      raise exception 'SIF_RECTIFICADA: la factura rectificada % no existe para el usuario', v_invoice.rectifica_invoice_id;
    end if;
    -- Una simplificada canjeada ya no se corrige: se rectifica su factura completa (F3).
    if v_rectificada.verifactu_estado = 'sustituida' then
      raise exception 'SIF_RECTIFICADA: la simplificada % se canjeó por una factura completa; rectifique esa factura',
        v_rectificada.numero_fiscal;
    end if;
    -- R5 es la rectificativa de las simplificadas (F2/R5); R1-R4, la de las completas.
    if v_rectificada.tipo_factura in ('F2', 'R5') and v_tipo_factura <> 'R5' then
      raise exception 'SIF_RECTIFICATIVA: la factura rectificada es simplificada (%): su rectificativa debe ser R5, no %',
        v_rectificada.tipo_factura, v_tipo_factura;
    end if;
    if v_rectificada.tipo_factura in ('F1', 'F3', 'R1', 'R2', 'R3', 'R4') and v_tipo_factura = 'R5' then
      raise exception 'SIF_RECTIFICATIVA: R5 solo rectifica facturas simplificadas; la rectificada es %',
        v_rectificada.tipo_factura;
    end if;
  end if;

  -- Simplificada sustituida (canje): bloquear también ANTES que la cadena, del MISMO
  -- usuario, F2 emitida (ni rectificada, ni anulada, ni canjeada antes), con los mismos
  -- importes (el canje no cambia la operación) e identificada en FacturasSustituidas.
  if v_invoice.sustituye_invoice_id is not null then
    select * into v_sustituida
      from public.invoices i
     where i.id = v_invoice.sustituye_invoice_id and i.user_id = p_user_id
     for update;
    if not found then
      raise exception 'SIF_SUSTITUIDA: la factura sustituida % no existe para el usuario', v_invoice.sustituye_invoice_id;
    end if;
    if v_sustituida.tipo_factura is distinct from 'F2' then
      raise exception 'SIF_CANJE: solo se canjean facturas simplificadas (F2); la indicada es %',
        coalesce(v_sustituida.tipo_factura, 'sin tipo');
    end if;
    if v_sustituida.verifactu_estado <> 'emitida' then
      raise exception 'SIF_CANJE: la simplificada % está "%"; solo se canjea una simplificada emitida que no se haya rectificado, anulado ni canjeado',
        v_sustituida.numero_fiscal, v_sustituida.verifactu_estado;
    end if;
    if v_sustituida.numero_fiscal is null then
      raise exception 'SIF_CANJE: la simplificada no tiene número fiscal';
    end if;
    if v_invoice.subtotal is distinct from v_sustituida.subtotal
       or v_invoice.iva is distinct from v_sustituida.iva
       or v_invoice.iva_rate is distinct from v_sustituida.iva_rate
       or v_invoice.irpf is distinct from v_sustituida.irpf
       or v_invoice.irpf_rate is distinct from v_sustituida.irpf_rate
       or v_invoice.total is distinct from v_sustituida.total
       or v_invoice.operacion_exenta is distinct from v_sustituida.operacion_exenta then
      raise exception 'SIF_CANJE_IMPORTES: la factura completa debe tener los mismos importes que la simplificada %',
        v_sustituida.numero_fiscal;
    end if;
    if jsonb_typeof(p_registro #> '{entrada,facturasSustituidas}') is distinct from 'array'
       or jsonb_array_length(p_registro #> '{entrada,facturasSustituidas}') <> 1 then
      raise exception 'SIF_CANJE: el registro debe identificar una única factura sustituida (FacturasSustituidas)';
    end if;
    v_sust_nsf := p_registro #>> '{entrada,facturasSustituidas,0,numSerieFactura}';
    v_sust_fecha := left(coalesce(p_registro #>> '{entrada,facturasSustituidas,0,fechaExpedicion}', ''), 10);
    if v_sust_nsf is distinct from v_sustituida.numero_fiscal
       or v_sust_fecha not in (to_char(v_sustituida.date, 'YYYY-MM-DD'), to_char(v_sustituida.date, 'DD-MM-YYYY')) then
      raise exception 'SIF_CANJE: FacturasSustituidas no coincide con la simplificada % de %',
        v_sustituida.numero_fiscal, to_char(v_sustituida.date, 'DD-MM-YYYY');
    end if;
  end if;

  -- Cadena del obligado (art. 7 Orden): crear si no existe y BLOQUEAR (serializa
  -- las emisiones concurrentes del mismo obligado; D-05)
  insert into public.sif_cadena (user_id, nif_obligado)
  values (p_user_id, v_config.nif_obligado)
  on conflict (user_id) do nothing;

  select * into v_cadena from public.sif_cadena c where c.user_id = p_user_id for update;
  if v_cadena.nif_obligado <> v_config.nif_obligado then
    raise exception 'SIF_CADENA: NIF de la cadena inconsistente con sif_config';
  end if;

  -- Numeración correlativa en servidor (D-01), una serie por clase de factura
  -- (arts. 6.1.a y 7.1.a RD 1619/2012): F completas (F1 y F3) · S simplificadas ·
  -- R rectificativas · RS rectificativas de simplificadas. sif_reservar_numero
  -- rechaza una serie que ya sea de otra clase.
  v_clase := case
    when v_tipo_factura = 'F2' then 'simplificada'
    when v_tipo_factura = 'R5' then 'rectificativa_simplificada'
    when v_tipo_factura like 'R%' then 'rectificativa'
    else 'ordinaria'
  end;
  v_serie := upper(coalesce(nullif(btrim(p_serie), ''), case v_clase
    when 'simplificada' then 'S'
    when 'rectificativa' then 'R'
    when 'rectificativa_simplificada' then 'RS'
    else 'F'
  end));
  v_ejercicio := extract(year from v_invoice.date)::integer;
  select r.numero, r.num_serie_factura into v_numero, v_nsf
    from public.sif_reservar_numero(p_user_id, v_serie, v_ejercicio, v_clase) r;

  -- Huella encadenada (art. 12 RRSIF; §4.1 SPEC — misma cadena que huella.ts)
  v_fh := public.sif_fecha_hora_huso(now());
  v_huella_ant := case when v_cadena.correlativo_ultimo = 0 then null else v_cadena.ultima_huella end;
  v_correlativo := v_cadena.correlativo_ultimo + 1;

  v_cadena_entrada :=
       'IDEmisorFactura=' || v_config.nif_obligado
    || '&NumSerieFactura=' || v_nsf
    || '&FechaExpedicionFactura=' || to_char(v_invoice.date, 'DD-MM-YYYY')
    || '&TipoFactura=' || v_tipo_factura
    || '&CuotaTotal=' || public.sif_formatear_importe(p_cuota_total)
    || '&ImporteTotal=' || public.sif_formatear_importe(p_importe_total)
    || '&Huella=' || coalesce(v_huella_ant, '')
    || '&FechaHoraHusoGenRegistro=' || v_fh;
  v_huella := public.sif_sha256(v_cadena_entrada);

  if v_huella_ant is null then
    v_encadenamiento := jsonb_build_object('primerRegistro', true);
  else
    v_encadenamiento := jsonb_build_object('registroAnterior', jsonb_build_object(
      'idEmisorFactura', v_cadena.nif_obligado,
      'numSerieFactura', v_cadena.ultimo_num_serie_factura,
      'fechaExpedicion', to_char(v_cadena.ultima_fecha_expedicion, 'DD-MM-YYYY'),
      'huella', v_huella_ant));
  end if;

  -- Contenido oficial completo (fuente única para regenerar el XML)
  v_registro := jsonb_set(p_registro, '{entrada,numSerieFactura}', to_jsonb(v_nsf));
  v_registro := jsonb_set(v_registro, '{encadenamiento}', v_encadenamiento);
  v_registro := jsonb_set(v_registro, '{fechaHoraHusoGenRegistro}', to_jsonb(v_fh));
  v_registro := jsonb_set(v_registro, '{tipoHuella}', to_jsonb('01'::text));
  v_registro := jsonb_set(v_registro, '{huella}', to_jsonb(v_huella));

  insert into public.sif_registros (
    id, user_id, correlativo, tipo_registro, invoice_id,
    id_emisor_factura, num_serie_factura, fecha_expedicion,
    tipo_factura, cuota_total, importe_total, registro,
    primer_registro, huella_anterior, huella, fecha_hora_huso_gen)
  values (
    v_registro_id, p_user_id, v_correlativo, 'alta', p_invoice_id,
    v_config.nif_obligado, v_nsf, v_invoice.date,
    v_tipo_factura, round(p_cuota_total, 2), round(p_importe_total, 2), v_registro,
    v_huella_ant is null, v_huella_ant, v_huella, v_fh);

  -- Outbox en la misma transacción (patrón outbox, D-04)
  insert into public.sif_outbox (user_id, registro_id) values (p_user_id, v_registro_id);

  update public.sif_cadena set
    correlativo_ultimo = v_correlativo,
    ultimo_registro_id = v_registro_id,
    ultima_huella = v_huella,
    ultimo_num_serie_factura = v_nsf,
    ultima_fecha_expedicion = v_invoice.date,
    updated_at = now()
  where user_id = p_user_id;

  -- La factura queda emitida e INMUTABLE (trigger invoices_fiscal_guard)
  update public.invoices set
    verifactu_estado = 'emitida',
    serie = v_serie,
    ejercicio = v_ejercicio,
    numero_fiscal = v_nsf,
    number = v_nsf,
    tipo_factura = v_tipo_factura,
    emitida_at = now(),
    registro_alta_id = v_registro_id,
    updated_at = now()
  where id = p_invoice_id;

  -- Si es rectificativa de una factura de la app, marcarla (emitida → rectificada).
  -- La fila ya está bloqueada arriba; si su estado no es 'emitida' (p. ej. ya
  -- rectificada por otra parcial, o anulada) se deja tal cual, como en V07.
  if v_invoice.rectifica_invoice_id is not null
     and v_rectificada.verifactu_estado = 'emitida' then
    update public.invoices set verifactu_estado = 'rectificada', updated_at = now()
     where id = v_invoice.rectifica_invoice_id;
  end if;

  -- Canje: la simplificada queda sustituida (emitida → sustituida; el guard exige
  -- que esta F3, ya emitida arriba, exista).
  if v_invoice.sustituye_invoice_id is not null then
    update public.invoices set verifactu_estado = 'sustituida', updated_at = now()
     where id = v_invoice.sustituye_invoice_id;
  end if;

  return query select v_registro_id, v_correlativo, v_numero, v_nsf,
    v_huella, v_huella_ant, v_fh, (v_huella_ant is null), v_invoice.date, v_tipo_factura;
end;
$$;

revoke all on function public.sif_emitir_factura(uuid, uuid, jsonb, numeric, numeric, text) from public;
revoke all on function public.sif_emitir_factura(uuid, uuid, jsonb, numeric, numeric, text) from anon;
grant execute on function public.sif_emitir_factura(uuid, uuid, jsonb, numeric, numeric, text)
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. sif_anular_factura: + al anular una F3, su simplificada vuelve a 'emitida'.
--    El resto, idéntico a 20260913100000.
-- -----------------------------------------------------------------------------
create or replace function public.sif_anular_factura(
  p_user_id uuid,
  p_invoice_id uuid,
  p_registro jsonb
)
returns table (
  registro_id uuid,
  correlativo bigint,
  num_serie_factura text,
  huella text,
  huella_anterior text,
  fecha_hora_huso_gen text,
  primer_registro boolean,
  fecha_expedicion date
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_config        public.sif_config%rowtype;
  v_invoice       public.invoices%rowtype;
  v_sustituida    public.invoices%rowtype;
  v_cadena        public.sif_cadena%rowtype;
  v_fh            text;
  v_huella_ant    text;
  v_correlativo   bigint;
  v_cadena_entrada text;
  v_huella        text;
  v_encadenamiento jsonb;
  v_registro      jsonb;
  v_registro_id   uuid := gen_random_uuid();
begin
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'SIF_USUARIO: user_id no coincide con el usuario autenticado';
  end if;

  select * into v_config from public.sif_config c where c.user_id = p_user_id;
  if not found then
    raise exception 'SIF_NO_CONFIGURADO: el obligado no tiene configuración Verifactu';
  end if;
  if not v_config.activo then
    raise exception 'SIF_INACTIVO: el módulo Verifactu no está activado para este obligado';
  end if;
  if v_config.modalidad <> 'verifactu' then
    raise exception 'SIF_MODALIDAD: la modalidad % no está soportada en v1 (V14)', v_config.modalidad;
  end if;

  select * into v_invoice
    from public.invoices i
   where i.id = p_invoice_id and i.user_id = p_user_id
   for update;
  if not found then
    raise exception 'SIF_FACTURA: factura % no encontrada para el usuario', p_invoice_id;
  end if;
  if v_invoice.verifactu_estado <> 'emitida' then
    raise exception 'SIF_NO_EMITIDA: solo se anula una factura emitida (estado actual: "%")', v_invoice.verifactu_estado;
  end if;
  if v_invoice.numero_fiscal is null then
    raise exception 'SIF_SIN_NUMERO: la factura emitida no tiene numero_fiscal';
  end if;
  if (p_registro #>> '{entrada,numSerieFacturaAnulada}') is distinct from v_invoice.numero_fiscal then
    raise exception 'SIF_ANULACION: numSerieFacturaAnulada no coincide con la factura';
  end if;
  if (p_registro #>> '{entrada,emisor,nif}') is distinct from v_config.nif_obligado then
    raise exception 'SIF_EMISOR: el NIF emisor del registro no coincide con sif_config.nif_obligado';
  end if;

  -- F3 (canje): bloquear su simplificada ANTES que la cadena (orden invoices → sif_cadena)
  if v_invoice.sustituye_invoice_id is not null then
    select * into v_sustituida
      from public.invoices i
     where i.id = v_invoice.sustituye_invoice_id and i.user_id = p_user_id
     for update;
  end if;

  select * into v_cadena from public.sif_cadena c where c.user_id = p_user_id for update;
  if not found then
    raise exception 'SIF_CADENA: el obligado no tiene cadena iniciada';
  end if;

  v_fh := public.sif_fecha_hora_huso(now());
  v_huella_ant := case when v_cadena.correlativo_ultimo = 0 then null else v_cadena.ultima_huella end;
  v_correlativo := v_cadena.correlativo_ultimo + 1;

  -- §4.2 SPEC: cadena de entrada del registro de anulación (5 campos)
  v_cadena_entrada :=
       'IDEmisorFacturaAnulada=' || v_config.nif_obligado
    || '&NumSerieFacturaAnulada=' || v_invoice.numero_fiscal
    || '&FechaExpedicionFacturaAnulada=' || to_char(v_invoice.date, 'DD-MM-YYYY')
    || '&Huella=' || coalesce(v_huella_ant, '')
    || '&FechaHoraHusoGenRegistro=' || v_fh;
  v_huella := public.sif_sha256(v_cadena_entrada);

  if v_huella_ant is null then
    v_encadenamiento := jsonb_build_object('primerRegistro', true);
  else
    v_encadenamiento := jsonb_build_object('registroAnterior', jsonb_build_object(
      'idEmisorFactura', v_cadena.nif_obligado,
      'numSerieFactura', v_cadena.ultimo_num_serie_factura,
      'fechaExpedicion', to_char(v_cadena.ultima_fecha_expedicion, 'DD-MM-YYYY'),
      'huella', v_huella_ant));
  end if;

  v_registro := jsonb_set(p_registro, '{encadenamiento}', v_encadenamiento);
  v_registro := jsonb_set(v_registro, '{fechaHoraHusoGenRegistro}', to_jsonb(v_fh));
  v_registro := jsonb_set(v_registro, '{tipoHuella}', to_jsonb('01'::text));
  v_registro := jsonb_set(v_registro, '{huella}', to_jsonb(v_huella));

  insert into public.sif_registros (
    id, user_id, correlativo, tipo_registro, invoice_id,
    id_emisor_factura, num_serie_factura, fecha_expedicion,
    registro, primer_registro, huella_anterior, huella, fecha_hora_huso_gen)
  values (
    v_registro_id, p_user_id, v_correlativo, 'anulacion', p_invoice_id,
    v_config.nif_obligado, v_invoice.numero_fiscal, v_invoice.date,
    v_registro, v_huella_ant is null, v_huella_ant, v_huella, v_fh);

  insert into public.sif_outbox (user_id, registro_id) values (p_user_id, v_registro_id);

  update public.sif_cadena set
    correlativo_ultimo = v_correlativo,
    ultimo_registro_id = v_registro_id,
    ultima_huella = v_huella,
    ultimo_num_serie_factura = v_invoice.numero_fiscal,
    ultima_fecha_expedicion = v_invoice.date,
    updated_at = now()
  where user_id = p_user_id;

  -- emitida → anulada (transición permitida por invoices_fiscal_guard)
  update public.invoices set
    verifactu_estado = 'anulada',
    registro_anulacion_id = v_registro_id,
    updated_at = now()
  where id = p_invoice_id;

  -- Canje sin efecto: la simplificada vuelve a estar en vigor (sustituida → emitida)
  if v_invoice.sustituye_invoice_id is not null and v_sustituida.verifactu_estado = 'sustituida' then
    update public.invoices set verifactu_estado = 'emitida', updated_at = now()
     where id = v_invoice.sustituye_invoice_id;
  end if;

  return query select v_registro_id, v_correlativo, v_invoice.numero_fiscal,
    v_huella, v_huella_ant, v_fh, (v_huella_ant is null), v_invoice.date;
end;
$$;

revoke all on function public.sif_anular_factura(uuid, uuid, jsonb) from public;
revoke all on function public.sif_anular_factura(uuid, uuid, jsonb) from anon;
grant execute on function public.sif_anular_factura(uuid, uuid, jsonb) to authenticated, service_role;

COMMIT;

-- Comprobación (fuera de la transacción, para que el editor de Supabase la muestre): cinco «true».
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name = 'sustituye_invoice_id') AS columna,
  EXISTS (SELECT 1 FROM pg_constraint
           WHERE conname = 'invoices_verifactu_estado_check' AND conrelid = 'public.invoices'::regclass
             AND pg_get_constraintdef(oid) ILIKE '%sustituida%') AS estado_sustituida,
  (SELECT coalesce(bool_or(position('sustituye_invoice_id' in prosrc) > 0), false) FROM pg_proc
    WHERE proname = 'invoices_fiscal_guard' AND pronamespace = 'public'::regnamespace) AS guard,
  (SELECT coalesce(bool_or(position('SIF_CANJE' in prosrc) > 0), false) FROM pg_proc
    WHERE proname = 'sif_emitir_factura' AND pronamespace = 'public'::regnamespace) AS emision,
  (SELECT coalesce(bool_or(position('sustituida' in prosrc) > 0), false) FROM pg_proc
    WHERE proname = 'sif_anular_factura' AND pronamespace = 'public'::regnamespace) AS anulacion;
