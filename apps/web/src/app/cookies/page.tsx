import type { Metadata } from 'next';
import Link from 'next/link';
import { CookieChoiceButton } from '@/components/CookieChoiceButton';
import { LegalPage } from '@/components/LegalPage';
import { legalUpdatedText } from '@/lib/legalDates';
import { pageShareMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  title: 'Política de Cookies',
  description: 'Qué cookies y tecnologías de almacenamiento usa TriciGo, para qué, y cómo controlarlas.',
  alternates: {
    canonical: 'https://tricigo.com/cookies',
  },
  ...pageShareMetadata({
    title: 'Política de Cookies | TriciGo',
    description: 'Qué cookies usa TriciGo y cómo controlarlas.',
    url: 'https://tricigo.com/cookies',
  }),
};

export default function CookiesPage() {
  return (
    <LegalPage
      title="Política de Cookies"
      lead="Qué cookies y tecnologías de almacenamiento usamos, y cómo controlarlas."
      updated={<>Última actualización: {legalUpdatedText('/cookies')}</>}
      tocLabel="En esta página"
      sections={[
        {
          title: 'Qué son las cookies',
          content: (
            <>
              <p>
                Las cookies y tecnologías similares (como el almacenamiento local del navegador) son pequeños archivos
                de datos que un sitio web guarda en tu dispositivo. Sirven para que el sitio funcione, para recordarte
                entre visitas y para entender de forma agregada cómo se usa el servicio.
              </p>
            </>
          ),
        },
        {
          title: 'Qué guardamos en tu navegador',
          content: (
            <>
              <p>No usamos cookies de publicidad. Lo que guardamos se divide en dos grupos:</p>
              <ul style={{ paddingLeft: '1.25rem', marginTop: '0.5rem' }}>
                <li>
                  <strong>Esenciales, siempre activas.</strong> Se guardan en el almacenamiento local de tu navegador y
                  hacen que el sitio funcione:
                  <ul style={{ paddingLeft: '1.25rem', marginTop: '0.35rem' }}>
                    <li>
                      tu sesión, si inicias sesión, y un identificador de este navegador para avisarte cuando alguien
                      entra a tu cuenta desde un dispositivo nuevo;
                    </li>
                    <li>
                      si activas los avisos en este navegador, la dirección que el navegador crea para recibirlos y una
                      nota de qué sesión los activó. Se borran cuando los apagas o cierras la sesión;
                    </li>
                    <li>tu idioma, el tema claro u oscuro y tu elección sobre las cookies;</li>
                    <li>
                      lo que dejaste a medio hacer: el borrador de un viaje, tus direcciones recientes, los mensajes del
                      chat que faltan por enviar, los regalos y las propinas que no sabemos si
                      salieron, y el código de referido o de promoción que abriste antes de crear tu cuenta;
                    </li>
                    <li>los destinos que te sugerimos, los viajes cuyo enlace compartiste y el teléfono de soporte;</li>
                    <li>los avisos que ya cerraste.</li>
                  </ul>
                  En las páginas con mapa (pedir y seguir un viaje), el mapa de Mapbox guarda además un identificador
                  propio para contar cuántas veces se carga. Las esenciales no se pueden desactivar desde el aviso,
                  porque sin ellas el sitio no funciona.
                </li>
                <li style={{ marginTop: '0.75rem' }}>
                  <strong>Analítica, solo si la aceptas.</strong> Usamos PostHog para entender cómo se usa la web: qué
                  páginas se visitan, desde qué enlace o campaña llega la visita y cuántas personas tocan los enlaces
                  para descargar la app. Si tienes la sesión iniciada, también asociamos esas visitas a tu cuenta y a tu
                  correo, igual que en la app. PostHog guarda una cookie y datos en el almacenamiento local, todos con
                  nombres que empiezan con «ph_». No grabamos tu pantalla ni lo que escribes, y antes de
                  enviar una dirección le quitamos los códigos de los enlaces de seguimiento y de inicio de sesión. Si
                  no aceptas, PostHog no se carga.
                </li>
              </ul>
              <p style={{ marginTop: '0.75rem' }}>
                Además, si algo falla, el sitio envía un informe del error a Sentry para que podamos arreglarlo. Sentry
                no guarda cookies en tu navegador.
              </p>
            </>
          ),
        },
        {
          title: 'Cómo cambiar tu elección',
          content: (
            <>
              <p>
                Puedes cambiar tu elección cuando quieras. Si retiras el consentimiento, dejamos de enviar datos a
                PostHog y borramos lo que guardó en tu navegador.
              </p>
              <CookieChoiceButton />
              <p style={{ marginTop: '1rem' }}>
                También puedes borrar las cookies y el almacenamiento de este sitio desde la configuración de tu
                navegador. Si lo haces, se cierra tu sesión y se pierde lo que tenías a medio hacer.
              </p>
            </>
          ),
        },
        {
          title: 'Cambios en esta política',
          content: (
            <>
              <p>
                Podemos actualizar esta Política de Cookies ocasionalmente. Publicaremos aquí cualquier cambio
                significativo.
              </p>
            </>
          ),
        },
        {
          title: 'Contacto',
          content: (
            <>
              <p>
                Para consultas sobre esta política o sobre el tratamiento de tus datos, escríbenos a{' '}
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
        {
          title: 'Datos del operador',
          content: (
            <>
              <p>
                Esta Política de Cookies es aplicada por MACH DIGITAL TECH S.R.L., operador de TriciGo (Brașov,
                Rumanía).
              </p>
            </>
          ),
        },
      ]}
    >
      <p style={{ marginTop: '2.5rem', fontSize: '0.85rem' }}>
        <Link href="/privacy" style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}>
          Ver la Política de Privacidad
        </Link>
      </p>
    </LegalPage>
  );
}
