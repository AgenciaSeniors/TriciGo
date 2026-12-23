import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/components/LegalPage';
import { legalUpdatedText } from '@/lib/legalDates';
import { pageShareMetadata } from '@/lib/siteMetadata';

// The root template adds " | TriciGo" to the title (TG-50). The share card
// keeps the brand: the template does not apply to it.
export const metadata: Metadata = {
  title: 'Política de Reembolsos y Cancelaciones',
  description:
    'Conoce las condiciones de cancelación de viajes, reembolso de créditos y disputas en TriciGo.',
  alternates: {
    canonical: 'https://tricigo.com/refunds',
  },
  ...pageShareMetadata({
    title: 'Política de Reembolsos y Cancelaciones | TriciGo',
    description: 'Condiciones de cancelación de viajes, reembolso de créditos y disputas en TriciGo.',
    url: 'https://tricigo.com/refunds',
  }),
};

export default function RefundsPage() {
  return (
    <LegalPage
      title="Política de Reembolsos y Cancelaciones"
      lead="Cómo gestionamos cancelaciones, reembolsos y disputas en TriciGo."
      updated={<>Última actualización: {legalUpdatedText('/refunds')}</>}
      tocLabel="En esta página"
      sections={[
        {
          title: 'Cancelación de viajes',
          content: (
            <>
              <p>
                Puedes cancelar un viaje en cualquier momento antes de que termine, y cancelar nunca tiene costo en
                dinero. Si cancelas después de los primeros 2 minutos con un conductor asignado, tu calificación puede
                bajar: la primera cancelación así en 24 horas no cuenta. Antes de confirmar, la app te muestra cómo
                queda tu calificación. Si eres conductor y cancelas un viaje aceptado sin un motivo justificado, puedes
                dejar de recibir ofertas por un tiempo.
              </p>
            </>
          ),
        },
        {
          title: 'Créditos TriciCoin: no reembolsables',
          content: (
            <>
              <p>
                Los créditos TriciCoin, tanto los del pasajero como los del conductor, son un crédito prepago de
                transporte de uso interno (closed-loop). Los créditos TriciCoin no se reembolsan: no los devolvemos al
                medio de pago ni en efectivo, tampoco al cerrar tu cuenta. Las excepciones son un cobro que no reconoces
                y que resolvemos con el proveedor de pagos, y una disputa de viaje resuelta a tu favor, que se acredita
                en tu billetera. Tampoco son convertibles a dinero. Puedes enviarlos como regalo a otra persona
                registrada en TriciGo con la función «Regalo», y el saldo regalado sigue sirviendo solo para pagar
                viajes. Se usan exclusivamente para pagar viajes (en el caso del pasajero) o comisiones de plataforma
                (en el caso del conductor) dentro de TriciGo.
              </p>
            </>
          ),
        },
        {
          title: 'Disputas de viaje',
          content: (
            <>
              <p>
                Si tienes un problema con un viaje (cobro incorrecto, ruta no realizada u otra incidencia), usa la
                función de disputa disponible en el detalle del viaje dentro de la app. Nuestro equipo revisa cada
                disputa junto con la evidencia asociada al viaje y te comunica la resolución.
              </p>
            </>
          ),
        },
        {
          title: 'Antes de un contracargo (chargeback)',
          content: (
            <>
              <p>
                Si estás considerando solicitar un contracargo a tu banco o emisor de tarjeta, te pedimos que primero te
                pongas en contacto con nuestro equipo de soporte escribiendo a{' '}
                <a
                  href="mailto:soporte@tricigo.com"
                  style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}
                >
                  soporte@tricigo.com
                </a>
                . La mayoría de los casos se resuelven de forma más rápida y directa a través de soporte que mediante un
                proceso de contracargo.
              </p>
            </>
          ),
        },
        {
          title: 'Contacto',
          content: (
            <>
              <p>
                Para cualquier consulta sobre reembolsos o cancelaciones, escríbenos a{' '}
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
        <Link href="/contact" style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}>
          Ir a la página de contacto
        </Link>
      </p>
    </LegalPage>
  );
}
