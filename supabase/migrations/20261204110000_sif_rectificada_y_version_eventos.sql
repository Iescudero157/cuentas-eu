-- 4-dic-2026 · Fallos de la base de datos del SIF, anteriores al canje, que se arreglan para la versión 1.3.0.
--
-- 1) sif_emitir_factura: la rectificativa tiene que rectificar una factura en vigor y citarla en su registro.
--    a) Hasta ahora la base de datos solo comprobaba que la rectificada existiera, que fuera del mismo usuario y
--       que no estuviera «sustituida» (canje). Llamando a la RPC directamente se podía emitir una rectificativa
--       de una factura «anulada» (ya sin efectos) o de un «borrador» (sin número fiscal ni registro de alta). La
--       app ya lo impedía en TypeScript (construirBorradorRectificativa y prepararEntradaAlta: solo «emitida» o
--       «rectificada», con número fiscal); ahora lo impide también la base de datos, con el código
--       SIF_RECTIFICADA. Una factura ya rectificada se puede seguir rectificando (diferencias sucesivas).
--    b) Tampoco se comprobaba que el registro citara en FacturasRectificadas la factura que Kuentas marca como
--       rectificada: la RPC directa podía mandar a la AEAT la rectificativa de otra factura. Ahora el registro
--       tiene que citar esa misma factura, y solo esa (NIF del emisor, número y fecha de expedición), y una
--       rectificativa (R1-R5) tiene que decir qué factura rectifica (rectifica_invoice_id), igual que una F3
--       dice qué simplificada sustituye. Es lo que ya hace la app (prepararEntradaAlta). En el canje,
--       FacturasSustituidas ya se comprobaba por número y fecha; ahora también por el NIF del emisor.
--    Todo, antes de tocar la cadena y la numeración. El resto de la función, idéntico a 20261204100000.
--
-- 2) sif_registrar_evento: la versión del SIF deja de ir fija («Version=1.0.0») en la huella de los eventos.
--    La pasa el servidor en p_version, como el NIF del productor en p_productor_nif, desde la misma fuente que
--    el bloque SistemaInformatico de los registros (VERSION_SIF, lib/verifactu/registro-alta.ts), y se guarda en
--    datos.versionSif para poder rehacer la huella. Si no llega (el código de main, que aún no la pasa), vale
--    '1.2.0', la versión de ese código. Los eventos ya anotados no cambian (sif_eventos es append-only): los que
--    no llevan datos.versionSif se calcularon con 1.0.0, y la cadena sigue cuadrando porque cada evento nuevo
--    encadena con la huella guardada del anterior. sif_detectar_anomalias no cambia: revisa la cadena de los
--    registros de facturación, no la de eventos.
--
-- Va DESPUÉS de 20261204100000_canje_simplificada_f3.sql: redefine sif_emitir_factura sobre la del canje y, si
-- el canje no está aplicado, se para sin cambiar nada. Es idempotente y compatible con el código de main.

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
-- 1. sif_emitir_factura: + la factura rectificada tiene que estar en vigor (emitida o rectificada) y el
--    registro tiene que citarla (FacturasRectificadas); una R1-R5 dice qué factura rectifica; el canje
--    comprueba también el NIF del emisor en FacturasSustituidas. El resto, idéntico a 20261204100000.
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
  v_sust_emisor   text;
  v_rect_nsf      text;
  v_rect_fecha    text;
  v_rect_emisor   text;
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
  -- Y al revés: una rectificativa dice siempre qué factura rectifica, como la F3 su simplificada (la app no
  -- emite una R sin ella). Sin ese dato, nada comprobaría la factura que su registro cita en FacturasRectificadas.
  if v_tipo_factura like 'R%' and v_invoice.rectifica_invoice_id is null then
    raise exception 'SIF_RECTIFICATIVA: una rectificativa (%) tiene que indicar la factura que rectifica (falta rectifica_invoice_id)',
      v_tipo_factura;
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
    -- Solo se rectifica una factura en vigor: emitida, o ya rectificada (por diferencias), con número fiscal.
    -- Ni un borrador (no se ha expedido: se corrige sin más) ni una anulada (ya no tiene efectos). Es la
    -- regla de la app (construirBorradorRectificativa y prepararEntradaAlta), también para la RPC directa.
    if v_rectificada.verifactu_estado not in ('emitida', 'rectificada') or v_rectificada.numero_fiscal is null then
      raise exception 'SIF_RECTIFICADA: solo se rectifica una factura emitida; la factura % está "%"',
        coalesce(v_rectificada.numero_fiscal, v_rectificada.number, v_rectificada.id::text),
        v_rectificada.verifactu_estado;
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
    -- El registro tiene que citar esa misma factura, y solo esa, en FacturasRectificadas: NIF del emisor (si
    -- falta, el XML lleva el del emisor del registro), número y fecha de expedición, lo que la identifica ante
    -- la AEAT. Es lo que genera la app (prepararEntradaAlta); llamando a la RPC directamente, el registro podía
    -- citar una factura distinta de la que aquí pasa a «rectificada».
    if coalesce(case when jsonb_typeof(p_registro #> '{entrada,facturasRectificadas}') = 'array'
                     then jsonb_array_length(p_registro #> '{entrada,facturasRectificadas}') end, 0) <> 1 then
      raise exception 'SIF_RECTIFICADA: el registro debe identificar una única factura rectificada (FacturasRectificadas)';
    end if;
    v_rect_emisor := upper(btrim(coalesce(p_registro #>> '{entrada,facturasRectificadas,0,idEmisorFactura}',
                                          v_config.nif_obligado)));
    v_rect_nsf := p_registro #>> '{entrada,facturasRectificadas,0,numSerieFactura}';
    v_rect_fecha := left(coalesce(p_registro #>> '{entrada,facturasRectificadas,0,fechaExpedicion}', ''), 10);
    if v_rect_emisor is distinct from v_config.nif_obligado
       or v_rect_nsf is distinct from v_rectificada.numero_fiscal
       or not coalesce(v_rect_fecha in (to_char(v_rectificada.date, 'YYYY-MM-DD'),
                                        to_char(v_rectificada.date, 'DD-MM-YYYY')), false) then
      raise exception 'SIF_RECTIFICADA: FacturasRectificadas no coincide con la factura rectificada % de %',
        v_rectificada.numero_fiscal, to_char(v_rectificada.date, 'DD-MM-YYYY');
    end if;
  end if;

  -- Simplificada sustituida (canje): bloquear también ANTES que la cadena, del MISMO
  -- usuario, F2 emitida (ni rectificada, ni anulada, ni canjeada antes), con los mismos
  -- importes (el canje no cambia la operación) e identificada en FacturasSustituidas (NIF del emisor, número
  -- y fecha; el NIF, desde 20261204110000).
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
    v_sust_emisor := upper(btrim(coalesce(p_registro #>> '{entrada,facturasSustituidas,0,idEmisorFactura}',
                                          v_config.nif_obligado)));
    v_sust_nsf := p_registro #>> '{entrada,facturasSustituidas,0,numSerieFactura}';
    v_sust_fecha := left(coalesce(p_registro #>> '{entrada,facturasSustituidas,0,fechaExpedicion}', ''), 10);
    if v_sust_emisor is distinct from v_config.nif_obligado
       or v_sust_nsf is distinct from v_sustituida.numero_fiscal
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
  -- La fila ya está bloqueada arriba; si ya estaba 'rectificada' (por otra
  -- parcial) se deja tal cual. Una anulada o un borrador ya no llegan aquí.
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
-- 2. sif_registrar_evento: + p_version (versión del SIF en la huella del evento y en datos.versionSif).
--    El resto, idéntico a 20261016100000. Se borra la firma de cuatro parámetros para que no queden dos
--    funciones con el mismo nombre (PostgREST no sabría cuál llamar); las llamadas de main, con cuatro
--    parámetros con nombre, caen en esta, con p_version por defecto.
-- -----------------------------------------------------------------------------
drop function if exists public.sif_registrar_evento(uuid, text, text, jsonb);

create or replace function public.sif_registrar_evento(
  p_user_id uuid,
  p_tipo_evento text,
  p_productor_nif text,
  p_datos jsonb default '{}'::jsonb,
  p_version text default '1.2.0'
)
returns table (
  evento_id uuid,
  correlativo bigint,
  huella text,
  huella_anterior text,
  fecha_hora_huso_gen text,
  primer_evento boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_config      public.sif_config%rowtype;
  v_tipo_oficial text;
  v_prev        public.sif_eventos%rowtype;
  v_correlativo bigint;
  v_huella_ant  text;
  v_fh          text;
  v_cadena      text;
  v_huella      text;
  v_nif_prod    text := upper(btrim(coalesce(p_productor_nif, '')));
  v_version     text := btrim(coalesce(p_version, ''));
  v_id          uuid := gen_random_uuid();
begin
  if auth.uid() is not null then
    raise exception 'SIF_SOLO_SERVICIO: los eventos los registra el servidor (service_role)';
  end if;

  if v_nif_prod !~ '^[A-Z0-9]{9}$' then
    raise exception 'SIF_PRODUCTOR_SIN_NIF: el NIF del productor del SIF está vacío o no es válido («%»); rellenar PRODUCTOR_SIF en lib/verifactu/productor-sif.ts', v_nif_prod;
  end if;

  -- Versión del SIF que anota el evento: la misma que viaja en el bloque SistemaInformatico de los
  -- registros (VERSION_SIF de lib/verifactu/registro-alta.ts), con el formato de Kuentas (1.2.0).
  if v_version !~ '^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$' then
    raise exception 'SIF_VERSION: la versión del SIF está vacía o no es válida («%»); pasar VERSION_SIF de lib/verifactu/registro-alta.ts', v_version;
  end if;

  v_tipo_oficial := public.sif_evento_tipo_oficial(p_tipo_evento);
  if v_tipo_oficial is null then
    raise exception 'SIF_TIPO_EVENTO: tipo de evento «%» desconocido', p_tipo_evento;
  end if;

  select * into v_config from public.sif_config c where c.user_id = p_user_id;
  if not found then
    raise exception 'SIF_NO_CONFIGURADO: el obligado no tiene configuración Verifactu';
  end if;

  -- Serializa la cadena de eventos del obligado (cadena PROPIA, art. 9 Orden)
  perform pg_advisory_xact_lock(hashtext('sif_eventos:' || p_user_id::text));

  select * into v_prev
    from public.sif_eventos e
   where e.user_id = p_user_id
   order by e.correlativo desc
   limit 1;

  v_correlativo := coalesce(v_prev.correlativo, 0) + 1;
  v_huella_ant := v_prev.huella;  -- null si es el primer evento
  v_fh := public.sif_fecha_hora_huso(now());

  -- Cadena de entrada oficial del evento (doc. huella §3.c, 9 pares; mismos
  -- valores que cadenaEntradaEvento() de lib/verifactu/huella.ts)
  v_cadena :=
       'NIF=' || v_nif_prod
    || '&ID='
    || '&IdSistemaInformatico=01'
    || '&Version=' || v_version
    || '&NumeroInstalacion=' || v_config.numero_instalacion
    || '&NIF=' || v_config.nif_obligado
    || '&TipoEvento=' || v_tipo_oficial
    || '&HuellaEvento=' || coalesce(v_huella_ant, '')
    || '&FechaHoraHusoGenEvento=' || v_fh;
  v_huella := public.sif_sha256(v_cadena);

  insert into public.sif_eventos (
    id, user_id, correlativo, tipo_evento, datos,
    primer_evento, huella_anterior, huella, fecha_hora_huso_gen)
  values (
    v_id, p_user_id, v_correlativo, p_tipo_evento,
    coalesce(p_datos, '{}'::jsonb)
      || jsonb_build_object('tipoEventoOficial', v_tipo_oficial, 'nifProductor', v_nif_prod,
                            'versionSif', v_version),
    v_huella_ant is null, v_huella_ant, v_huella, v_fh);

  return query select v_id, v_correlativo, v_huella, v_huella_ant, v_fh, (v_huella_ant is null);
end;
$$;

revoke all on function public.sif_registrar_evento(uuid, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.sif_registrar_evento(uuid, text, text, jsonb, text) to service_role;

COMMIT;

-- Comprobación (fuera de la transacción, para que el editor de Supabase la muestre): una fila con cinco «true».
SELECT
  (SELECT coalesce(bool_and(position('solo se rectifica una factura emitida' in prosrc) > 0
                            AND position('FacturasRectificadas no coincide' in prosrc) > 0
                            AND position('falta rectifica_invoice_id' in prosrc) > 0), false) FROM pg_proc
    WHERE proname = 'sif_emitir_factura' AND pronamespace = 'public'::regnamespace) AS rectificativas,
  (SELECT coalesce(bool_and(position('SIF_CANJE' in prosrc) > 0), false) FROM pg_proc
    WHERE proname = 'sif_emitir_factura' AND pronamespace = 'public'::regnamespace) AS canje_intacto,
  (SELECT count(*) = 1 FROM pg_proc
    WHERE proname = 'sif_registrar_evento' AND pronamespace = 'public'::regnamespace) AS una_funcion_de_eventos,
  (SELECT coalesce(bool_and(pg_get_function_identity_arguments(oid) LIKE '%p_version text%'
                            AND position('versionSif' in prosrc) > 0
                            AND position('Version=1.0.0' in prosrc) = 0), false) FROM pg_proc
    WHERE proname = 'sif_registrar_evento' AND pronamespace = 'public'::regnamespace) AS version_en_eventos,
  (SELECT coalesce(bool_and(has_function_privilege('service_role', oid, 'execute')
                            AND NOT has_function_privilege('authenticated', oid, 'execute')
                            AND NOT has_function_privilege('anon', oid, 'execute')), false) FROM pg_proc
    WHERE proname = 'sif_registrar_evento' AND pronamespace = 'public'::regnamespace) AS permisos_eventos;
