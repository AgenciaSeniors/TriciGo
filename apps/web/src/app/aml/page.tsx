import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/components/LegalPage';
import { legalUpdatedText } from '@/lib/legalDates';
import { pageShareMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  title: 'Política de Prevención de Lavado de Dinero (AML)',
  description:
    'Política AML y de uso aceptable de TriciGo: límites de recarga, monitoreo de fraude y derechos reservados de la plataforma.',
  alternates: {
    canonical: 'https://tricigo.com/aml',
  },
  ...pageShareMetadata({
    title: 'Política AML y de Uso Aceptable | TriciGo',
    description: 'Política de prevención de lavado de dinero y uso aceptable de los créditos TriciCoin.',
    url: 'https://tricigo.com/aml',
  }),
};

export default function AmlPage() {
  return (
    <LegalPage
      title="Política de Prevención de Lavado de Dinero y Uso Aceptable"
      lead="Cómo TriciGo previene el uso indebido de la plataforma y de los créditos de viaje."
      updated={<>Última actualización: {legalUpdatedText('/aml')}</>}
      tocLabel="En esta página"
      sections={[
        {
          title: 'Compromiso con la prevención del lavado de dinero',
          content: (
            <>
              <p>
                TriciGo es un servicio operado por MACH DIGITAL TECH S.R.L., sociedad constituida en Rumanía. La empresa
                opera conforme a la normativa rumana de prevención del lavado de dinero y la financiación del terrorismo
                (Ley 129/2019) y al marco AML de la Unión Europea. Esta política describe las reglas de uso aceptable de
                la plataforma y las medidas que aplicamos para prevenir el fraude y el uso indebido.
              </p>
            </>
          ),
        },
        {
          title: 'Uso aceptable de los créditos TriciCoin',
          content: (
            <>
              <p>
                Los créditos TriciCoin son un crédito de viaje prepago de uso interno (closed-loop): solo pueden
                utilizarse para pagar viajes dentro de la plataforma TriciGo y no son convertibles a efectivo. Pueden
                enviarse como regalo a otra persona usuaria registrada de TriciGo mediante la función «Regalo», pero el
                saldo regalado mantiene su carácter de circuito cerrado (solo gastable en viajes, no canjeable por
                dinero). Está prohibido usar la plataforma o los créditos para cualquier fin distinto del transporte (en
                particular, para mover, ocultar o convertir valor en dinero entre personas). Monitoreamos los regalos y
                nos reservamos el derecho de revertir o congelar saldos ante cualquier indicio de uso indebido.
              </p>
            </>
          ),
        },
        {
          title: 'Límites de recarga',
          content: (
            <>
              <p>
                Cada recarga de créditos está sujeta a un monto mínimo y máximo por operación (actualmente entre 20 y
                500 USD). Además, las recargas están sujetas a límites de frecuencia y de volumen acumulado por usuario
                en ventanas de tiempo definidas. Estos límites pueden ajustarse y variar según el resultado de nuestros
                controles de riesgo.
              </p>
            </>
          ),
        },
        {
          title: 'Monitoreo y prevención de fraude',
          content: (
            <>
              <p>
                Monitoreamos la actividad de recarga y de uso de la plataforma para detectar patrones anómalos o
                indicios de fraude. El procesamiento de los pagos con tarjeta se realiza a través de un proveedor
                certificado bajo el estándar PCI-DSS; TriciGo no almacena datos de tarjetas en sus sistemas.
              </p>
            </>
          ),
        },
        {
          title: 'Derechos reservados',
          content: (
            <>
              <p>
                Ante cualquier indicio de uso indebido, fraude o incumplimiento de esta política, TriciGo se reserva el
                derecho de solicitar verificación de identidad adicional, limitar o rechazar una recarga u operación, y
                suspender o cerrar la cuenta involucrada. También colaboramos con las autoridades competentes cuando la
                ley lo requiere.
              </p>
            </>
          ),
        },
        {
          title: 'Contacto',
          content: (
            <>
              <p>
                Para consultas sobre esta política, escríbenos a{' '}
                <a
                  href="mailto:soporte@tricigo.com"
                  style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}
                >
                  soporte@tricigo.com
                </a>
                .
              </p>
            </>
          ),
        },
      ]}
    >
      <p style={{ marginTop: '2.5rem', fontSize: '0.85rem' }}>
        <Link href="/terms" style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}>
          Ver los Términos y Condiciones
        </Link>
      </p>
    </LegalPage>
  );
}
