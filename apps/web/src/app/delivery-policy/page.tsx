import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage } from '@/components/LegalPage';
import { SUPPORT_EMAIL } from '@/lib/contact';
import { legalUpdatedText } from '@/lib/legalDates';
import { pageShareMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  title: 'Política de Prestación del Servicio',
  description:
    'Cómo y cuándo se presta el servicio TriciGo: viajes y mensajería bajo demanda, y acreditación inmediata de recargas TriciCoin.',
  alternates: {
    canonical: 'https://tricigo.com/delivery-policy',
  },
  ...pageShareMetadata({
    title: 'Política de Prestación del Servicio | TriciGo',
    description: 'Cómo y cuándo se presta el servicio TriciGo: viajes, mensajería y recargas TriciCoin.',
    url: 'https://tricigo.com/delivery-policy',
  }),
};

const policyLinkStyle = {
  color: 'var(--primary-text)',
  // The guest header can wrap above the document's 80px scroll padding.
  scrollMarginBlock: 'min(6rem, 35vh) 6px',
};

export default function DeliveryPolicyPage() {
  const domainStart = SUPPORT_EMAIL.lastIndexOf('@') + 1;
  return (
    <LegalPage
      title="Política de Prestación del Servicio"
      lead="Cómo y cuándo se presta cada servicio que contratas en TriciGo."
      updated={<>Última actualización: {legalUpdatedText('/delivery-policy')}</>}
      tocLabel="En esta página"
      sections={[
        {
          title: 'Qué entregamos',
          content: (
            <>
              <p>
                TriciGo es una plataforma de movilidad urbana. No vendemos bienes físicos que se envíen por correo: los
                «productos» que contratas son (a){' '}
                <strong>servicios de transporte y mensajería bajo demanda</strong> prestados por conductores
                independientes en Cuba, y (b) <strong>crédito digital TriciCoin</strong> que recargas en tu billetera
                para pagar esos servicios.
              </p>
            </>
          ),
        },
        {
          title: 'Recargas TriciCoin (entrega digital inmediata)',
          content: (
            <>
              <p>
                Cuando recargas TriciCoin con tarjeta, el crédito se acredita en tu billetera{' '}
                <strong>de forma automática e inmediata</strong> en cuanto el procesador de pagos confirma la
                transacción, normalmente en menos de un minuto. Verás el saldo actualizado en la app y, si confirmaste
                tu correo, te mandamos el comprobante.
              </p>
              <p style={{ marginTop: '0.5rem' }}>
                Si el pago fue confirmado y el crédito no aparece en 24 horas, escríbenos (ver «Contacto»
                abajo) indicando la fecha y el monto: lo investigamos y acreditamos manualmente si corresponde. Las
                devoluciones de recargas se rigen por nuestra{' '}
                <Link href="/refunds" style={policyLinkStyle}>
                  Política de Reembolsos
                </Link>
                .
              </p>
            </>
          ),
        },
        {
          title: 'Viajes (servicio bajo demanda)',
          content: (
            <>
              <p>
                Los viajes se prestan en el momento en que los solicitas, sujetos a la disponibilidad de conductores en
                tu zona. La app te muestra antes de confirmar: la tarifa estimada, el tipo de vehículo y el tiempo
                aproximado de llegada. El servicio se considera entregado cuando el viaje finaliza en el destino
                acordado; recibirás el recibo con el desglose final en la app y, si confirmaste tu correo, por correo.
              </p>
              <p style={{ marginTop: '0.5rem' }}>
                Mientras la app busca conductor, puedes cancelar sin costo. Si cierras la búsqueda o pasan 10 minutos
                sin que la app la mire, se cancela sola, sin costo, salvo que nuestro equipo de soporte esté ayudándote
                con ese viaje: entonces sigue abierta mientras te atendemos. Las cancelaciones de viajes ya
                aceptados se rigen por la política de cancelación descrita en nuestros{' '}
                <Link href="/terms" style={policyLinkStyle}>
                  Términos y Condiciones
                </Link>
                .
              </p>
            </>
          ),
        },
        {
          title: 'Mensajería (entrega de paquetes)',
          content: (
            <>
              <p>
                El servicio de mensajería recoge y entrega tu paquete dentro de la misma ciudad, normalmente{' '}
                <strong>en el mismo día y en el curso de la misma solicitud</strong> (no es un servicio de paquetería
                con plazos de días). El destinatario confirma la recepción con un código de verificación y el conductor
                registra una foto de la entrega, que queda disponible como comprobante.
              </p>
            </>
          ),
        },
        {
          title: 'Cobertura geográfica',
          content: (
            <>
              <p>
                El servicio opera en Cuba. La disponibilidad concreta depende de los conductores activos en cada
                municipio; la app te indica si tu zona tiene cobertura en este momento.
              </p>
            </>
          ),
        },
        {
          title: 'Contacto',
          content: (
            <>
              <p>
                Para cualquier incidencia con la prestación del servicio:{' '}
                <a href={`mailto:${SUPPORT_EMAIL}`} style={policyLinkStyle}>
                  {SUPPORT_EMAIL.slice(0, domainStart)}<wbr />{SUPPORT_EMAIL.slice(domainStart)}
                </a>{' '}
                o desde la sección Ayuda de la app. Datos completos de la empresa en{' '}
                <Link href="/contact" style={policyLinkStyle}>
                  Contacto
                </Link>
                .
              </p>
            </>
          ),
        },
      ]}
    ></LegalPage>
  );
}
