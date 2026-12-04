# Canje de una factura simplificada por una factura completa (F3)

**Estado (4-dic-2026): hecho y probado, sin publicar. Sale con la versión 1.3.0 del sistema, aprobada por Iván
el 4-dic-2026 con la frase nueva del apartado d) de la declaración responsable.** Para publicarlo hacen falta
las migraciones `supabase/migrations/20261204100000_canje_simplificada_f3.sql` y, detrás,
`20261204110000_sif_rectificada_y_version_eventos.sql` (las aplica Iván en Supabase), la firma de la
declaración 1.3.0 y el «sí» de Iván (ver «Publicación»).

Caso de partida: un cliente que pagó por el TPV recibe la factura simplificada que Kuentas emite sola con
cada cobro (serie S) y después pide la factura completa a su nombre. Antes solo se podía rectificar (R1-R5)
o anular, y ninguna de las dos cosas es lo que pide la norma.

## Base legal y fuentes

- **RD 1619/2012 (Reglamento de facturación, BOE-A-2012-14696), art. 15.6:** no son rectificativas las
  facturas que se expiden en sustitución o canje de facturas simplificadas expedidas con anterioridad,
  siempre que estas cumplieran el art. 7.1. El canje es, por tanto, una factura completa de la serie
  ordinaria con los datos del destinatario del art. 6.1 (nombre, NIF y domicilio) y, como fecha de
  operación, la de la simplificada (art. 6.1.k).
- **VERI*FACTU (Orden HAC/1177/2024 y diseño de los registros, lista L2):** `TipoFactura` `F3`, «factura
  emitida en sustitución de facturas simplificadas facturadas y declaradas», con el bloque
  `FacturasSustituidas` / `IDFacturaSustituida` (`IDEmisorFactura`, `NumSerieFactura`,
  `FechaExpedicionFactura`). La AEAT considera opcional identificar las simplificadas sustituidas; Kuentas
  la incluye siempre.
- **Validaciones de la AEAT** (`lib/verifactu/errores-aeat.ts`): 1116, «Debe informarse el campo
  FacturasSustituidas sólo si la factura es de tipo F3»; 1189, una F1, F3 o R1-R4 tiene que llevar el
  bloque `Destinatarios`. Kuentas lo comprueba antes de enviar.
- **RD 1007/2023, art. 8:** los registros generados no se alteran. La simplificada conserva su registro y
  su contenido; en la app solo cambia su estado.
- Otra vía que admite la AEAT es abonar la simplificada con una simplificada en negativo y expedir una
  factura completa F1. Kuentas usa la F3, que es la prevista para el canje y no obliga a abonar nada.

## Qué hace Kuentas

1. En Facturas, una simplificada (F2) emitida ofrece «Factura completa a nombre del cliente»: nombre o
   razón social (hasta 120 caracteres), NIF español válido, domicilio y, opcionalmente, correo; o un
   cliente de la agenda.
2. `POST /api/invoices/[id]/canjear` → `emitirCanje` (`lib/verifactu/canje.ts`): construye el borrador
   (`construirBorradorCanje`: mismos conceptos e importes, fecha de hoy, fecha de operación de la
   simplificada salvo que sea hoy, mismo estado de cobro, `tipo_factura = 'F3'`, `sustituye_invoice_id`),
   lo inserta y lo emite con `emitirFactura`. Si la emisión falla, el borrador se borra.
3. `prepararEntradaAlta` (`lib/verifactu/emision.ts`) genera el registro F3 con `FacturasSustituidas` y
   `Destinatarios`. Una F3 sin simplificada detrás no se emite (`f3_solo_canje`).
4. En la base de datos, `sif_emitir_factura` bloquea la simplificada, comprueba que es una F2 emitida del
   mismo obligado, con los mismos importes, y que el registro la identifica; y la marca `sustituida` en la
   misma transacción que emite la completa.
5. Si se anula la completa, `sif_anular_factura` devuelve la simplificada a `emitida`: el canje queda sin
   efecto y se puede repetir con los datos buenos.
6. PDF: la completa imprime «Sustituye a la factura simplificada S-… de …»; la simplificada, «Canjeada por
   la factura F-… de …» (`canjeParaPDF` en `lib/pdf/invoice-pdf-data.ts`). El correo dice a qué
   simplificada sustituye y, si la factura consta cobrada, «Consta como pagada» en lugar del vencimiento
   (esto último, para cualquier factura cobrada).

Las notas de la simplificada no se copian (llevan marcas internas del TPV).

## Base de datos (migración 20261204100000)

- `invoices.sustituye_invoice_id` (FK a `invoices`, `ON DELETE RESTRICT`), con el CHECK
  `invoices_sustituye_coherente` (solo en una F3 o en un borrador sin tipo, nunca junto a
  `rectifica_invoice_id` ni apuntando a sí misma) y el índice único `invoices_sustituta_en_vigor_unica`
  (una sola completa en vigor por simplificada).
- Estado nuevo `sustituida` en `invoices_verifactu_estado_check`.
- `invoices_fiscal_guard`: emitida → sustituida solo para una F2 con sustituta en vigor del mismo usuario;
  sustituida → emitida solo si ya no la hay; `sustituye_invoice_id` inmutable una vez emitida.
- `sif_emitir_factura`: errores `SIF_CANJE`, `SIF_CANJE_IMPORTES` y `SIF_SUSTITUIDA`; una simplificada
  sustituida no se rectifica (se rectifica la completa). Desde `20261204110000`, `FacturasSustituidas` se
  comprueba también por el NIF del emisor, no solo por número y fecha.
- Misma firma de las funciones que antes: el código de `main` funciona igual con la migración aplicada
  (la batería `v28-cumplimiento` da 89/89 con ella encima). Sin la migración, el canje responde 503
  `canje_no_disponible` y lo demás funciona igual.
- Es idempotente. La consulta final, fuera de la transacción, devuelve una fila con cinco `true`
  (columna, estado, guard, emisión y anulación).

## Que una venta no cuente dos veces

- Panel, impuestos y tesorería salen de `transactions`. El canje no crea cobros (la completa copia el
  estado de cobro de la simplificada) y el PATCH de la factura no deja cambiar el cobro de una
  simplificada sustituida (409 `factura_sustituida`).
- Lista de Facturas: las sustituidas no suman en los totales.
- Sumas por periodo (`lib/invoices/canjes.ts`, `depurarCanjes`), usadas por `GET /api/v1/resumen` y la
  exportación a ClassicConta: si la simplificada y la completa están en el periodo, cuenta la completa; si
  solo está la simplificada, cuenta ella; si solo está la completa (simplificada de un periodo anterior),
  no se cuenta. La venta queda siempre en el periodo de la simplificada. La exportación lo explica en sus
  avisos y en el LEEME.
- Cupo del plan Gratis: las F3 no cuentan.

## Límites

- Una simplificada por cada F3 (el XSD admite varias).
- Destinatario con NIF español (sin `IDOtro`).
- Solo simplificadas `emitida` (no `rectificada` ni `anulada`) y no R5.
- Mismos conceptos e importes: si hay que cambiar algo, rectificativa.

## Pruebas

- `lib/verifactu/tests/v33-canje.test.mjs` (12): borrador, validaciones, registro F3 contra el XSD, F3 sin
  canje, subsanación, sumas por periodo, correo, PDF y avisos de ClassicConta.
- `supabase/tests/v33-canje.test.mjs` (52 comprobaciones en PGlite con todas las migraciones): rechazos,
  canje, XML F3 contra el XSD con su huella, doble canje, rectificar o anular una sustituida, guard, CHECK
  e índice, anulación de la F3 y nuevo canje, cadena de 5 registros, `sif_detectar_anomalias` y envío
  contra `SuministroLR.xsd`.

## Publicación

1. Iván aplica la migración en Supabase (copia para pegar: `Kuentas - SQL canje F3 (pegar en Supabase)
   2026-12-04.sql` en Descargas). Se puede hacer antes de publicar el código. Detrás, la de
   `20261204110000_sif_rectificada_y_version_eventos.sql` (la rectificada tiene que estar en vigor, el
   registro de la rectificativa tiene que citarla y la versión del SIF entra en la huella de los eventos;
   copia: `Kuentas - SQL rectificada en vigor y version de eventos (pegar en Supabase) 2026-12-04.sql`).
   Sin el canje aplicado, esa segunda se para sin cambiar nada. Las dos, antes de publicar el código: el
   nuevo pasa `p_version` a `sif_registrar_evento`.
2. Versión 1.3.0 (como 82db116): `VERSION_SIF` en `registro-alta.ts`, la cadena de
   `v06-anulacion-eventos.test.mjs`, `SUSCRIPCION_DECLARACION` y su historial en
   `DECLARACION-RESPONSABLE.md`. Texto aprobado por Iván el 4-dic-2026: el de la 1.2.0 con una frase más en
   el apartado d) («de facturas completas en sustitución de facturas simplificadas (canje)»). La fecha de
   la suscripción es la del día de la publicación: si no se publica el día que dice, se cambia antes.
3. Publicar app y `verifactu.html` a la vez, con el «sí» de Iván: `publicar-kuentas-1.3.0.ps1` en Descargas
   (primero con `-Ensayo`). **El canje no debe salir con el número 1.2.0.**
4. Firma del PDF de la declaración 1.3.0 y archivo; actualizar la versión en el conocimiento de Sara.
