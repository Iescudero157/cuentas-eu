-- 4-dic-2026 · sif_subsanar_registro: la subsanación de un alta tiene que cuadrar con la factura de Kuentas.
--
-- Hasta ahora, la subsanación de un alta aceptada con errores (o el reenvío de un alta rechazada) recibía el
-- registro nuevo entero y solo comprobaba el NIF del emisor, el número y la fecha de la factura (el IDFactura).
-- Llamando a la RPC directamente se podía mandar a la AEAT, como corrección de una factura, un registro de otro
-- tipo, o el de una rectificativa o un canje que citara otra factura. La app no lo hace: prepararEntradaSubsanacion
-- repite el tipo del registro subsanado y cita las mismas facturas que la emisión. Ahora lo exige también la base
-- de datos, con las mismas reglas que la emisión (20261204110000):
--   a) El tipo de factura no cambia: es el del registro que se subsana, que es el de la factura (no se puede
--      cambiar una vez emitida). Si no, SIF_TIPO_FACTURA.
--   b) Una rectificativa (R1-R5) tiene que tener en Kuentas la factura que rectifica (rectifica_invoice_id), y el
--      registro tiene que citarla en FacturasRectificadas, y solo a ella: NIF del emisor (si falta, el del
--      registro; sin distinguir mayúsculas ni espacios, como el XML), número y fecha de expedición (aaaa-mm-dd o
--      dd-mm-aaaa). Si no, SIF_RECTIFICATIVA o SIF_RECTIFICADA.
--   c) Un canje (F3), lo mismo con la simplificada que sustituye (sustituye_invoice_id) en FacturasSustituidas.
--      Si no, SIF_CANJE.
-- No se comprueban, a propósito:
--   · los importes: la emisión tampoco los compara con la factura, y una subsanación puede corregirlos (la huella
--     se calcula, como hasta ahora, con los que llegan);
--   · la causa de exención y el destinatario: una subsanación puede añadir la causa a una factura emitida antes
--     del 20-nov o corregir el destinatario (OpcionesSubsanacion, lib/verifactu/subsanacion.ts);
--   · el estado de la rectificada o de la sustituida: se comprobó al emitir; aquí solo importa que el registro las
--     cite bien.
-- Las facturas se leen SIN bloquearlas: la subsanación bloquea primero sif_cadena, como siempre, y lo que se
-- compara (tipo, facturas enlazadas, número y fecha) ya no puede cambiar una vez emitida la factura
-- (invoices_fiscal_guard). El reenvío de una anulación rechazada no cambia. Misma firma y mismos permisos: la app
-- la llama igual.
--
-- Va DESPUÉS de 20261204100000_canje_simplificada_f3.sql (usa invoices.sustituye_invoice_id): si el canje no está
-- aplicado, se para sin cambiar nada. Para después de los dos SQL de la 1.3.0 (20261204100000 y 20261204110000).
-- Es idempotente, y la subsanación de la app (la de la 1.3.0 y también la de la 1.2.0) ya cumple estas reglas: no
-- hace falta tocar el código.

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Requisito: el canje (20261204100000) ya aplicado
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name = 'sustituye_invoice_id'
  ) THEN
    RAISE EXCEPTION 'Falta el canje: aplicar antes 20261204100000_canje_simplificada_f3.sql (este SQL no ha cambiado nada)';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. sif_subsanar_registro: + el alta subsanada conserva el tipo y cita las mismas facturas que la emisión.
--    El resto, idéntico a 20260919100000.
-- -----------------------------------------------------------------------------
create or replace function public.sif_subsanar_registro(
  p_user_id uuid,
  p_registro_prev_id uuid,
  p_registro jsonb,
  p_cuota_total numeric default null,
  p_importe_total numeric default null
)
returns table (
  registro_id uuid,
  correlativo bigint,
  num_serie_factura text,
  huella text,
  huella_anterior text,
  fecha_hora_huso_gen text,
  tipo_registro text,
  estado_previo text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_config        public.sif_config%rowtype;
  v_prev          public.sif_registros%rowtype;
  v_cadena        public.sif_cadena%rowtype;
  v_tipo_factura  text;
  v_rechazo       text;
  v_subsanacion   text;
  v_fh            text;
  v_huella_ant    text;
  v_correlativo   bigint;
  v_cadena_entrada text;
  v_huella        text;
  v_encadenamiento jsonb;
  v_registro      jsonb;
  v_estado_nuevo_prev text;
  v_registro_id   uuid := gen_random_uuid();
  v_invoice       public.invoices%rowtype;
  v_rectificada   public.invoices%rowtype;
  v_sustituida    public.invoices%rowtype;
  v_cita_emisor   text;
  v_cita_nsf      text;
  v_cita_fecha    text;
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

  -- Serializar por obligado ANTES de leer el registro previo: el lock de la
  -- cadena evita dos subsanaciones concurrentes del mismo registro (D-05).
  select * into v_cadena from public.sif_cadena c where c.user_id = p_user_id for update;
  if not found then
    raise exception 'SIF_CADENA: el obligado no tiene cadena iniciada';
  end if;

  select * into v_prev
    from public.sif_registros r
   where r.id = p_registro_prev_id and r.user_id = p_user_id;
  if not found then
    raise exception 'SIF_REGISTRO: registro % no encontrado para el usuario', p_registro_prev_id;
  end if;

  if v_prev.tipo_registro = 'alta' then
    if v_prev.estado_remision not in ('accepted_with_errors', 'rejected') then
      raise exception 'SIF_NO_SUBSANABLE: el registro está "%" (solo se subsana accepted_with_errors o se reenvía rejected)', v_prev.estado_remision;
    end if;

    v_subsanacion := upper(coalesce(p_registro #>> '{entrada,subsanacion}', ''));
    v_rechazo := upper(coalesce(p_registro #>> '{entrada,rechazoPrevio}', ''));
    if v_subsanacion <> 'S' then
      raise exception 'SIF_SUBSANACION: la entrada debe llevar subsanacion=S (doc. validaciones AEAT)';
    end if;
    if v_prev.estado_remision = 'rejected' and v_rechazo <> 'S' then
      raise exception 'SIF_RECHAZO_PREVIO: el registro previo fue rechazado; la entrada debe llevar rechazoPrevio=S';
    end if;
    if v_prev.estado_remision = 'accepted_with_errors' and v_rechazo not in ('', 'N') then
      raise exception 'SIF_RECHAZO_PREVIO: el registro previo NO fue rechazado (aceptado con errores); rechazoPrevio debe omitirse o ser N';
    end if;

    -- El IDFactura no cambia: mismo NIF, número+serie y fecha de expedición
    if (p_registro #>> '{entrada,emisor,nif}') is distinct from v_config.nif_obligado then
      raise exception 'SIF_EMISOR: el NIF emisor del registro no coincide con sif_config.nif_obligado';
    end if;
    if (p_registro #>> '{entrada,numSerieFactura}') is distinct from v_prev.num_serie_factura then
      raise exception 'SIF_IDFACTURA: numSerieFactura debe ser el del registro subsanado («%»)', v_prev.num_serie_factura;
    end if;
    if (p_registro #>> '{entrada,fechaExpedicion}')::date is distinct from v_prev.fecha_expedicion then
      raise exception 'SIF_IDFACTURA: fechaExpedicion debe ser la del registro subsanado (%)', v_prev.fecha_expedicion;
    end if;

    v_tipo_factura := upper(coalesce(p_registro #>> '{entrada,tipoFactura}', ''));
    if v_tipo_factura not in ('F1','F2','F3','R1','R2','R3','R4','R5') then
      raise exception 'SIF_TIPO_FACTURA: TipoFactura inválido: "%"', v_tipo_factura;
    end if;
    if p_cuota_total is null or p_importe_total is null then
      raise exception 'SIF_IMPORTES: cuota_total e importe_total son obligatorios en la subsanación de un alta';
    end if;

    -- (20261204120000) Se corrige el registro, no la factura: el tipo es el del registro subsanado (el de la
    -- factura, que no cambia una vez emitida), y una rectificativa o un canje citan las mismas facturas que al
    -- emitir. Es lo que hace la app (prepararEntradaSubsanacion); con la RPC directa, el registro nuevo podía
    -- decir otra cosa. Las facturas se leen sin bloquear (sif_cadena ya está bloqueada y estos datos no cambian).
    if v_tipo_factura is distinct from v_prev.tipo_factura then
      raise exception 'SIF_TIPO_FACTURA: la subsanación no cambia el tipo de factura: el registro subsanado es %, no %',
        v_prev.tipo_factura, v_tipo_factura;
    end if;

    if v_prev.invoice_id is not null then
      select * into v_invoice
        from public.invoices i
       where i.id = v_prev.invoice_id and i.user_id = p_user_id;
      if not found then
        raise exception 'SIF_FACTURA: la factura % del registro no existe para el usuario', v_prev.invoice_id;
      end if;

      if v_invoice.rectifica_invoice_id is not null and v_tipo_factura not like 'R%' then
        raise exception 'SIF_RECTIFICATIVA: la factura referencia rectifica_invoice_id pero TipoFactura=%', v_tipo_factura;
      end if;
      if v_tipo_factura like 'R%' and v_invoice.rectifica_invoice_id is null then
        raise exception 'SIF_RECTIFICATIVA: una rectificativa (%) tiene que indicar la factura que rectifica (falta rectifica_invoice_id)',
          v_tipo_factura;
      end if;
      if v_tipo_factura = 'F3' and v_invoice.sustituye_invoice_id is null then
        raise exception 'SIF_CANJE: una factura F3 es siempre el canje de una simplificada (falta sustituye_invoice_id)';
      end if;
      if v_invoice.sustituye_invoice_id is not null and v_tipo_factura <> 'F3' then
        raise exception 'SIF_CANJE: la factura sustituye a una simplificada pero TipoFactura=%', v_tipo_factura;
      end if;

      -- Rectificativa: FacturasRectificadas cita la factura rectificada, y solo esa (como en la emisión).
      if v_invoice.rectifica_invoice_id is not null then
        select * into v_rectificada
          from public.invoices i
         where i.id = v_invoice.rectifica_invoice_id and i.user_id = p_user_id;
        if not found then
          raise exception 'SIF_RECTIFICADA: la factura rectificada % no existe para el usuario', v_invoice.rectifica_invoice_id;
        end if;
        if coalesce(case when jsonb_typeof(p_registro #> '{entrada,facturasRectificadas}') = 'array'
                         then jsonb_array_length(p_registro #> '{entrada,facturasRectificadas}') end, 0) <> 1 then
          raise exception 'SIF_RECTIFICADA: el registro debe identificar una única factura rectificada (FacturasRectificadas)';
        end if;
        v_cita_emisor := upper(btrim(coalesce(p_registro #>> '{entrada,facturasRectificadas,0,idEmisorFactura}',
                                              v_config.nif_obligado)));
        v_cita_nsf := p_registro #>> '{entrada,facturasRectificadas,0,numSerieFactura}';
        v_cita_fecha := left(coalesce(p_registro #>> '{entrada,facturasRectificadas,0,fechaExpedicion}', ''), 10);
        if v_cita_emisor is distinct from v_config.nif_obligado
           or v_cita_nsf is distinct from v_rectificada.numero_fiscal
           or not coalesce(v_cita_fecha in (to_char(v_rectificada.date, 'YYYY-MM-DD'),
                                            to_char(v_rectificada.date, 'DD-MM-YYYY')), false) then
          raise exception 'SIF_RECTIFICADA: FacturasRectificadas no coincide con la factura rectificada % de %',
            v_rectificada.numero_fiscal, to_char(v_rectificada.date, 'DD-MM-YYYY');
        end if;
      end if;

      -- Canje (F3): FacturasSustituidas cita la simplificada sustituida, y solo esa (como en la emisión).
      if v_invoice.sustituye_invoice_id is not null then
        select * into v_sustituida
          from public.invoices i
         where i.id = v_invoice.sustituye_invoice_id and i.user_id = p_user_id;
        if not found then
          raise exception 'SIF_SUSTITUIDA: la factura sustituida % no existe para el usuario', v_invoice.sustituye_invoice_id;
        end if;
        if coalesce(case when jsonb_typeof(p_registro #> '{entrada,facturasSustituidas}') = 'array'
                         then jsonb_array_length(p_registro #> '{entrada,facturasSustituidas}') end, 0) <> 1 then
          raise exception 'SIF_CANJE: el registro debe identificar una única factura sustituida (FacturasSustituidas)';
        end if;
        v_cita_emisor := upper(btrim(coalesce(p_registro #>> '{entrada,facturasSustituidas,0,idEmisorFactura}',
                                              v_config.nif_obligado)));
        v_cita_nsf := p_registro #>> '{entrada,facturasSustituidas,0,numSerieFactura}';
        v_cita_fecha := left(coalesce(p_registro #>> '{entrada,facturasSustituidas,0,fechaExpedicion}', ''), 10);
        if v_cita_emisor is distinct from v_config.nif_obligado
           or v_cita_nsf is distinct from v_sustituida.numero_fiscal
           or not coalesce(v_cita_fecha in (to_char(v_sustituida.date, 'YYYY-MM-DD'),
                                            to_char(v_sustituida.date, 'DD-MM-YYYY')), false) then
          raise exception 'SIF_CANJE: FacturasSustituidas no coincide con la simplificada % de %',
            v_sustituida.numero_fiscal, to_char(v_sustituida.date, 'DD-MM-YYYY');
        end if;
      end if;
    end if;

    v_estado_nuevo_prev := case when v_prev.estado_remision = 'rejected' then 'resent' else 'subsanado' end;
  elsif v_prev.tipo_registro = 'anulacion' then
    if v_prev.estado_remision <> 'rejected' then
      raise exception 'SIF_NO_SUBSANABLE: una anulación solo se reenvía si fue rechazada (estado actual: "%")', v_prev.estado_remision;
    end if;
    if upper(coalesce(p_registro #>> '{entrada,rechazoPrevio}', '')) <> 'S' then
      raise exception 'SIF_RECHAZO_PREVIO: el reenvío de una anulación rechazada debe llevar rechazoPrevio=S';
    end if;
    if (p_registro #>> '{entrada,emisor,nif}') is distinct from v_config.nif_obligado then
      raise exception 'SIF_EMISOR: el NIF emisor del registro no coincide con sif_config.nif_obligado';
    end if;
    if (p_registro #>> '{entrada,numSerieFacturaAnulada}') is distinct from v_prev.num_serie_factura then
      raise exception 'SIF_IDFACTURA: numSerieFacturaAnulada debe ser la del registro rechazado («%»)', v_prev.num_serie_factura;
    end if;
    if (p_registro #>> '{entrada,fechaExpedicionFacturaAnulada}')::date is distinct from v_prev.fecha_expedicion then
      raise exception 'SIF_IDFACTURA: fechaExpedicionFacturaAnulada debe ser la del registro rechazado (%)', v_prev.fecha_expedicion;
    end if;
    v_estado_nuevo_prev := 'resent';
  else
    raise exception 'SIF_TIPO_REGISTRO: tipo de registro «%» no subsanable', v_prev.tipo_registro;
  end if;

  -- Huella encadenada (art. 12 RRSIF; §4 SPEC — misma fórmula que la emisión)
  v_fh := public.sif_fecha_hora_huso(now());
  v_huella_ant := case when v_cadena.correlativo_ultimo = 0 then null else v_cadena.ultima_huella end;
  v_correlativo := v_cadena.correlativo_ultimo + 1;

  if v_prev.tipo_registro = 'alta' then
    v_cadena_entrada :=
         'IDEmisorFactura=' || v_config.nif_obligado
      || '&NumSerieFactura=' || v_prev.num_serie_factura
      || '&FechaExpedicionFactura=' || to_char(v_prev.fecha_expedicion, 'DD-MM-YYYY')
      || '&TipoFactura=' || v_tipo_factura
      || '&CuotaTotal=' || public.sif_formatear_importe(p_cuota_total)
      || '&ImporteTotal=' || public.sif_formatear_importe(p_importe_total)
      || '&Huella=' || coalesce(v_huella_ant, '')
      || '&FechaHoraHusoGenRegistro=' || v_fh;
  else
    v_cadena_entrada :=
         'IDEmisorFacturaAnulada=' || v_config.nif_obligado
      || '&NumSerieFacturaAnulada=' || v_prev.num_serie_factura
      || '&FechaExpedicionFacturaAnulada=' || to_char(v_prev.fecha_expedicion, 'DD-MM-YYYY')
      || '&Huella=' || coalesce(v_huella_ant, '')
      || '&FechaHoraHusoGenRegistro=' || v_fh;
  end if;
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
    tipo_factura, cuota_total, importe_total, registro,
    primer_registro, huella_anterior, huella, fecha_hora_huso_gen,
    subsanacion, rechazo_previo, subsana_registro_id)
  values (
    v_registro_id, p_user_id, v_correlativo, v_prev.tipo_registro, v_prev.invoice_id,
    v_config.nif_obligado, v_prev.num_serie_factura, v_prev.fecha_expedicion,
    case when v_prev.tipo_registro = 'alta' then v_tipo_factura end,
    case when v_prev.tipo_registro = 'alta' then round(p_cuota_total, 2) end,
    case when v_prev.tipo_registro = 'alta' then round(p_importe_total, 2) end,
    v_registro,
    v_huella_ant is null, v_huella_ant, v_huella, v_fh,
    v_prev.tipo_registro = 'alta',
    case when upper(coalesce(p_registro #>> '{entrada,rechazoPrevio}', '')) in ('S','N','X')
         then upper(p_registro #>> '{entrada,rechazoPrevio}') end,
    v_prev.id);

  -- Outbox en la misma transacción (patrón outbox, D-04)
  insert into public.sif_outbox (user_id, registro_id) values (p_user_id, v_registro_id);

  update public.sif_cadena set
    correlativo_ultimo = v_correlativo,
    ultimo_registro_id = v_registro_id,
    ultima_huella = v_huella,
    ultimo_num_serie_factura = v_prev.num_serie_factura,
    ultima_fecha_expedicion = v_prev.fecha_expedicion,
    updated_at = now()
  where user_id = p_user_id;

  -- El registro previo pasa a su estado terminal (SPEC §5.5); su contenido
  -- oficial no se toca (solo evoluciona el bloque de remisión).
  update public.sif_registros r
     set estado_remision = v_estado_nuevo_prev
   where r.id = v_prev.id;

  return query select v_registro_id, v_correlativo, v_prev.num_serie_factura,
    v_huella, v_huella_ant, v_fh, v_prev.tipo_registro, v_prev.estado_remision;
end;
$$;

-- Los mismos permisos que en 20260919100000 (create or replace conserva los que ya tuviera; se repiten por si acaso).
revoke all on function public.sif_subsanar_registro(uuid, uuid, jsonb, numeric, numeric) from public;
revoke all on function public.sif_subsanar_registro(uuid, uuid, jsonb, numeric, numeric) from anon;
grant execute on function public.sif_subsanar_registro(uuid, uuid, jsonb, numeric, numeric)
  to authenticated, service_role;

COMMIT;

-- Comprobación (fuera de la transacción, para que el editor de Supabase la muestre): una fila con cuatro «true».
SELECT
  (SELECT count(*) = 1 FROM pg_proc
    WHERE proname = 'sif_subsanar_registro' AND pronamespace = 'public'::regnamespace) AS una_funcion,
  (SELECT coalesce(bool_and(pg_get_function_identity_arguments(oid) =
                              'p_user_id uuid, p_registro_prev_id uuid, p_registro jsonb, p_cuota_total numeric, p_importe_total numeric'), false)
     FROM pg_proc
    WHERE proname = 'sif_subsanar_registro' AND pronamespace = 'public'::regnamespace) AS misma_firma,
  (SELECT coalesce(bool_and(position('no cambia el tipo de factura' in prosrc) > 0
                            AND position('FacturasRectificadas no coincide' in prosrc) > 0
                            AND position('FacturasSustituidas no coincide' in prosrc) > 0), false) FROM pg_proc
    WHERE proname = 'sif_subsanar_registro' AND pronamespace = 'public'::regnamespace) AS subsanacion_coherente,
  (SELECT coalesce(bool_and(has_function_privilege('service_role', oid, 'execute')
                            AND has_function_privilege('authenticated', oid, 'execute')
                            AND NOT has_function_privilege('anon', oid, 'execute')), false) FROM pg_proc
    WHERE proname = 'sif_subsanar_registro' AND pronamespace = 'public'::regnamespace) AS permisos;
