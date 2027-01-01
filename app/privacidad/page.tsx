import Link from "next/link";
import Image from "next/image";
import { PASARELA_COBRO } from "@/lib/pasarela";

export const metadata = {
  title: "Política de Privacidad - KUENTAS.EU",
  description: "Política de privacidad de la aplicación KUENTAS.EU. Responsable: MILBROTES, S.L.",
};

export default function PrivacidadPage() {
  return (
    <div className="min-h-screen bg-white">
      <nav className="border-b border-brand-border">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center gap-2">
          <Link href="/" className="flex items-center gap-2">
            <Image src="/logo.png" alt="KUENTAS.EU" width={28} height={28} />
            <span className="font-bold text-brand-blue">KUENTAS.EU</span>
          </Link>
        </div>
      </nav>

      <main className="max-w-4xl mx-auto px-4 py-12">
        <h1 className="text-3xl font-bold text-brand-text mb-2">Política de Privacidad</h1>
        <p className="text-brand-muted mb-8">Última actualización: 1 de enero de 2027. Desde ese día, la inteligencia artificial que lee tus tickets y propone la categoría de tus gastos es de Anthropic, en lugar de OpenAI. El 30 de diciembre de 2026 cambió el proveedor del correo en el que recibimos el aviso de cada registro (apartado 5).</p>

        <section className="border-l-4 border-brand-blue bg-slate-50 rounded-md px-4 py-3 mb-8 text-sm text-brand-text leading-relaxed">
          <h2 className="font-bold mb-2">Cambio de responsable del tratamiento</h2>
          <p>
            Desde el 30 de octubre de 2026, KUENTAS y el negocio digital al que pertenece se han
            transmitido de MERCADONET GLOBAL, S.L. (NIF B98407901) a <strong>MILBROTES, S.L.</strong>{" "}
            (NIF B05772710), que pasa a ser la responsable del tratamiento. Los datos que nos facilitaste
            antes de esa fecha se han traspasado a MILBROTES, S.L. como parte de la transmisión del negocio
            (artículo 21 de la Ley Orgánica 3/2018, LOPDGDD) y se siguen tratando para las mismas
            finalidades y con la misma base jurídica. Puedes oponerte o pedir su supresión en cualquier
            momento escribiendo a{" "}
            <a href="mailto:info@milbrotes.com" className="text-brand-blue underline">info@milbrotes.com</a>.
          </p>
        </section>

        <div className="prose prose-slate max-w-none space-y-6 text-brand-text text-sm leading-relaxed">
          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">1. Responsable del tratamiento</h2>
            <ul className="list-disc pl-6 space-y-1">
              <li><strong>Denominación social:</strong> MILBROTES, S.L.</li>
              <li><strong>NIF:</strong> B05772710</li>
              <li><strong>Domicilio:</strong> Calle Belalcázar, 14, 28006 Madrid (España)</li>
              <li><strong>Datos registrales:</strong> inscrita en el Registro Mercantil de Madrid, hoja M-899621, inscripción 1.ª</li>
              <li>
                <strong>Correo electrónico:</strong>{" "}
                <a href="mailto:info@milbrotes.com" className="text-brand-blue underline">info@milbrotes.com</a>
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">2. Datos que recopilamos</h2>
            <p>KUENTAS.EU puede recopilar los siguientes datos personales:</p>
            <ul className="list-disc pl-6 space-y-1 mt-2">
              <li>Nombre completo y NIF (para la facturación)</li>
              <li>Dirección de correo electrónico y, si lo indicas, teléfono</li>
              <li>Si te registras como empresa: su nombre, su NIF y su sector</li>
              <li>Dirección fiscal</li>
              <li>Datos financieros: movimientos que el usuario importa (CSV), escanea o registra manualmente, ingresos, gastos y facturas</li>
              <li>
                Si activas el módulo Verifactu: los registros de facturación de tus facturas y el certificado
                electrónico que subes para remitirlos a la Agencia Tributaria
              </li>
              <li>Datos técnicos de la conexión (como la dirección IP y el navegador), que quedan en los registros de los servidores</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">3. Finalidad del tratamiento</h2>
            <p>Tus datos se utilizan exclusivamente para:</p>
            <ul className="list-disc pl-6 space-y-1 mt-2">
              <li>Prestar el servicio de gestión financiera</li>
              <li>Generar facturas</li>
              <li>
                Generar los registros de facturación y remitirlos a la Agencia Estatal de Administración
                Tributaria (AEAT) en la modalidad «VERI*FACTU», cuando el usuario activa ese módulo
              </li>
              <li>Estimar obligaciones fiscales (IVA, IRPF)</li>
              <li>Categorizar gastos mediante inteligencia artificial</li>
              <li>Generar predicciones de flujo de caja</li>
              <li>Darte la bienvenida al registrarte y atender tus consultas</li>
              <li>Enviarte el boletín o novedades de MILBROTES, S.L., solo si marcas su casilla y lo confirmas por correo</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">4. Base legal</h2>
            <p>
              El tratamiento de datos se basa en el consentimiento del usuario (art. 6.1.a RGPD), la
              ejecución de un contrato (art. 6.1.b RGPD) y el cumplimiento de obligaciones legales
              (art. 6.1.c RGPD). La generación y remisión de los registros de facturación responde a la
              obligación legal del usuario emisor (art. 29.2.j de la Ley 58/2003, General Tributaria, Real
              Decreto 1007/2023 y Orden HAC/1177/2024).
            </p>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">5. Comunicación de datos y encargados</h2>
            <p>
              No vendemos, alquilamos ni compartimos tus datos personales con terceros con fines
              comerciales. Tus datos pueden ser tratados por:
            </p>
            <ul className="list-disc pl-6 space-y-1 mt-2">
              <li>
                Proveedores de infraestructura, como encargados del tratamiento: Vercel Inc. (Estados Unidos), que aloja
                la aplicación, con la transferencia amparada en el Marco de Privacidad de Datos UE-EE. UU. y en las
                cláusulas contractuales tipo de su{" "}
                <a href="https://vercel.com/legal/dpa" target="_blank" rel="noopener nofollow" className="text-brand-blue underline">
                  acuerdo de tratamiento de datos
                </a>
                ; y Supabase Pte. Ltd. (Singapur), que aloja la base de datos en servidores de la Unión Europea
                (Irlanda). Supabase opera también desde Estados Unidos y Singapur y no figura en ese Marco: sus
                transferencias internacionales se amparan en las cláusulas contractuales tipo de la Comisión Europea
                (Decisión de Ejecución (UE) 2021/914) de su{" "}
                <a href="https://supabase.com/legal/dpa" target="_blank" rel="noopener nofollow" className="text-brand-blue underline">
                  acuerdo de tratamiento de datos
                </a>
                . Ambos acuerdos, consultados el 13 de diciembre de 2026.
              </li>
              <li>
                Anthropic Ireland, Limited (Irlanda), cuyo modelo de inteligencia artificial, Claude, propone la categoría de tus
                gastos y lee los tickets y facturas que escaneas. Recibe la descripción y el importe del gasto, o la foto o el
                PDF del documento. Según sus{" "}
                <a href="https://www.anthropic.com/legal/commercial-terms" target="_blank" rel="noopener nofollow" className="text-brand-blue underline">
                  condiciones
                </a>
                , no entrena sus modelos con esos datos, y según su{" "}
                <a href="https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data" target="_blank" rel="noopener nofollow" className="text-brand-blue underline">
                  política de conservación
                </a>{" "}
                los borra en un máximo de 30 días, salvo que la ley obligue a guardarlos más tiempo o que sus sistemas
                automáticos de seguridad los marquen por un posible incumplimiento de sus normas de uso: en ese caso puede
                conservarlos hasta 2 años, y la puntuación de esa revisión, hasta 7. Las transferencias fuera del
                Espacio Económico Europeo se amparan en las cláusulas contractuales tipo de la
                Comisión Europea de su{" "}
                <a href="https://www.anthropic.com/legal/data-processing-addendum" target="_blank" rel="noopener nofollow" className="text-brand-blue underline">
                  acuerdo de tratamiento de datos
                </a>
                . Documentos consultados el 1 de enero de 2027.
              </li>
              <li>Resend, para el envío por correo electrónico de las facturas que tú decides enviar y de los avisos sobre tu plan</li>
              <li>
                Google (Gmail y Hojas de cálculo), para enviarte el correo de bienvenida y guardar los datos de contacto de tu
                registro, y Zoho (Zoho Mail), en cuyo correo recibimos el aviso de cada registro
              </li>
              <li>
                Brevo SAS (Francia), que envía el boletín, y Cloudflare, Inc. (Estados Unidos), que recibe tu solicitud de alta,
                solo si marcas alguna de las casillas de novedades al registrarte
              </li>
              <li>
                PythonAnywhere LLP (Reino Unido), que aloja a Sara, la asistente de inteligencia artificial cuyo botón ves en la
                aplicación. Al cargar el botón recibe tu dirección IP; lo que escribes solo se trata si pulsas «Acepto,
                empezar». Los demás proveedores de Sara y los plazos están en el{" "}
                <a href="https://kuentas.eu/privacy.html#sec-10" target="_blank" rel="noopener" className="text-brand-blue underline">
                  apartado 10 de la política de kuentas.eu
                </a>
              </li>
              <li>
                El proveedor del asistente de inteligencia artificial que tú conectes a tu cuenta, si lo haces. Se explica en el{" "}
                <a href="https://kuentas.eu/privacy.html#sec-11" target="_blank" rel="noopener" className="text-brand-blue underline">
                  apartado 11 de la política de kuentas.eu
                </a>
              </li>
              <li>
                {PASARELA_COBRO === "stripe"
                  ? "Stripe Payments Europe, Ltd. (Irlanda), como encargado del pago, para el cobro de los planes de pago."
                  : "TPV Virtual de BBVA (Redsys), para el cobro de los planes de pago."}{" "}
                Los cobros y las facturas de los planes de pago los emite MILBROTES, S.L. (NIF B05772710)
              </li>
              <li>
                La AEAT, a la que se remiten de forma continua, segura y automática los registros de
                facturación cuando el módulo Verifactu está activo (obligación legal)
              </li>
            </ul>
            <p className="mt-2">
              Respecto de los datos personales de los destinatarios de las facturas que emites, tú eres el
              responsable del tratamiento y MILBROTES, S.L. actúa como encargado del tratamiento (art. 28
              RGPD): solo los trata para prestarte el servicio y siguiendo tus instrucciones.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">6. Seguridad</h2>
            <p>
              Aplicamos medidas de seguridad técnicas y organizativas para proteger tus datos, incluidos
              el cifrado en tránsito (TLS), el cifrado en reposo, la autenticación segura y el acceso
              restringido a los datos. El certificado electrónico que subes para Verifactu se guarda
              cifrado (AES-256-GCM) y solo se usa para identificarte ante la AEAT en la conexión segura
              con la que se remiten tus registros.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">7. Derechos del usuario</h2>
            <p>De acuerdo con el RGPD, tienes derecho a:</p>
            <ul className="list-disc pl-6 space-y-1 mt-2">
              <li><strong>Acceso:</strong> solicitar una copia de tus datos personales</li>
              <li><strong>Rectificación:</strong> corregir datos inexactos</li>
              <li><strong>Supresión:</strong> solicitar la eliminación de tus datos</li>
              <li><strong>Portabilidad:</strong> recibir tus datos en un formato estructurado</li>
              <li><strong>Oposición:</strong> oponerte al tratamiento de tus datos</li>
              <li><strong>Limitación:</strong> solicitar la limitación del tratamiento</li>
            </ul>
            <p className="mt-2">
              Para ejercerlos, escribe a{" "}
              <a href="mailto:info@milbrotes.com" className="text-brand-blue underline">info@milbrotes.com</a>{" "}
              o envía una carta a MILBROTES, S.L., Calle Belalcázar, 14, 28006 Madrid. Si consideras que no
              hemos atendido bien tu solicitud, puedes reclamar ante la Agencia Española de Protección de
              Datos (www.aepd.es).
            </p>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">8. Conservación de los datos</h2>
            <p>
              Los datos personales se conservan mientras mantengas tu cuenta activa. Al eliminar tu
              cuenta, los datos se eliminan en un plazo de 30 días, salvo los que debamos conservar por
              obligaciones legales o fiscales. En particular, los registros de facturación generados con
              el módulo Verifactu, los envíos a la AEAT y sus respuestas se conservan al menos seis años
              desde la expedición de cada factura, también después de la baja, porque así lo exigen la
              normativa tributaria y mercantil.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">9. Cookies</h2>
            <p>
              La aplicación solo usa cookies técnicas, necesarias para que funcione. No usamos cookies de analítica
              ni de publicidad, y por eso no te pedimos permiso con un aviso (artículo 22.2 de la Ley 34/2002, LSSI).
              Son estas:
            </p>
            <ul className="list-disc pl-6 space-y-1 mt-2">
              <li>
                <strong>sb-…-auth-token</strong> (y otras que empiezan igual): mantienen tu sesión iniciada. Se borran al cerrar
                sesión y duran 400 días como máximo
              </li>
              <li>
                <strong>kuentas_demo</strong>: recuerda que estás probando la aplicación con datos de ejemplo. Dura 24 horas
              </li>
            </ul>
            <p className="mt-2">
              Además, la aplicación guarda en tu navegador, con nombres que empiezan por «kuentas_», datos que necesita para
              funcionar: tus ajustes, los datos de la demostración, los gastos que marcas como pagados, el tramo
              de facturación que indicas para el modelo 130, los avisos que has cerrado y el código de invitación con el que llegaste. Puedes borrarlo todo desde los ajustes de tu
              navegador; si lo haces, tendrás que volver a iniciar sesión.
            </p>
            <p className="mt-2">
              Cuando pagas un plan pasas a la página de {PASARELA_COBRO === "stripe" ? "Stripe" : "Redsys"}, que usa sus propias
              cookies.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">10. Cambios en esta política</h2>
            <p>
              Podemos actualizar esta política de privacidad. Cualquier cambio se notificará a través de
              la aplicación o por correo electrónico.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-bold mt-8 mb-3">11. Contacto</h2>
            <p>
              Para cualquier consulta sobre privacidad, escribe a{" "}
              <a href="mailto:info@milbrotes.com" className="text-brand-blue underline">info@milbrotes.com</a>.
            </p>
            <p className="mt-2">
              MILBROTES, S.L. · NIF B05772710 · Calle Belalcázar, 14, 28006 Madrid · Inscrita en el
              Registro Mercantil de Madrid, hoja M-899621, inscripción 1.ª
            </p>
          </section>
        </div>
      </main>

      <footer className="border-t border-brand-border py-6 mt-12">
        <div className="max-w-4xl mx-auto px-4 text-center text-sm text-brand-muted">
          &copy; {new Date().getFullYear()} KUENTAS.EU · MILBROTES, S.L. Todos los derechos reservados.
        </div>
      </footer>
    </div>
  );
}
