import type { Metadata } from 'next';
import Link from 'next/link';
import { CookieChoiceButton } from '@/components/CookieChoiceButton';
import { legalUpdatedText } from '@/lib/legalDates';
import { pageShareMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  title: 'Política de Cookies',
  description:
    'Qué cookies y tecnologías de almacenamiento usa TriciGo, para qué, y cómo controlarlas.',
  alternates: {
    canonical: 'https://tricigo.com/cookies',
  },
  ...pageShareMetadata({
    title: 'Política de Cookies | TriciGo',
    description: 'Qué cookies usa TriciGo y cómo controlarlas.',
    url: 'https://tricigo.com/cookies',
  }),
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ marginBottom: '2rem' }}>
      <h2 style={{ fontSize: '1.25rem', fontWeight: 700, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
        {title}
      </h2>
      <div style={{ color: 'var(--text-secondary)', lineHeight: 1.7, fontSize: '0.95rem' }}>
        {children}
      </div>
    </section>
  );
}

export default function CookiesPage() {
  return (
    <main style={{ maxWidth: 800, margin: '0 auto', padding: '3rem 1.5rem' }}>
      <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
        Política de Cookies
      </h1>
      <p style={{ color: 'var(--text-tertiary)', fontSize: '0.875rem', marginBottom: '0.5rem' }}>
        Qué cookies y tecnologías de almacenamiento usamos, y cómo controlarlas.
      </p>
      <p style={{ color: 'var(--text-tertiary)', fontSize: '0.875rem', marginBottom: '2.5rem' }}>
        Última actualización: {legalUpdatedText('/cookies')}
      </p>

      <Section title="Qué son las cookies">
        <p>
          Las cookies y tecnologías similares (como el almacenamiento local del
          navegador) son pequeños archivos de datos que un sitio web guarda en tu
          dispositivo. Sirven para que el sitio funcione, para recordarte entre
          visitas y para entender de forma agregada cómo se usa el servicio.
        </p>
      </Section>

      <Section title="Qué guardamos en tu navegador">
        <p>No usamos cookies de publicidad. Lo que guardamos se divide en dos grupos:</p>
        <ul style={{ paddingLeft: '1.25rem', marginTop: '0.5rem' }}>
          <li>
            <strong>Esenciales, siempre activas.</strong> Se guardan en el
            almacenamiento local de tu navegador y hacen que el sitio funcione:
            <ul style={{ paddingLeft: '1.25rem', marginTop: '0.35rem' }}>
              <li>tu sesión, si inicias sesión, y un identificador de este navegador para avisarte cuando alguien entra a tu cuenta desde un dispositivo nuevo;</li>
              <li>tu idioma, el tema claro u oscuro y tu elección sobre las cookies;</li>
              <li>lo que dejaste a medio hacer: el borrador de un viaje, tus direcciones recientes, tu método de pago, los mensajes del chat que faltan por enviar, y el código de referido o de promoción que abriste antes de crear tu cuenta;</li>
              <li>los destinos que te sugerimos, los viajes cuyo enlace compartiste y el teléfono de soporte;</li>
              <li>los avisos que ya cerraste.</li>
            </ul>
            En las páginas con mapa (pedir y seguir un viaje), el mapa de Mapbox
            guarda además un identificador propio para contar cuántas veces se
            carga. Las esenciales no se pueden desactivar desde el aviso, porque
            sin ellas el sitio no funciona.
          </li>
          <li style={{ marginTop: '0.75rem' }}>
            <strong>Analítica, solo si la aceptas.</strong> Usamos PostHog para
            entender cómo se usa la web: qué páginas se visitan, desde qué enlace
            o campaña llega la visita y cuántas personas tocan los enlaces para
            descargar la app. Si tienes la sesión iniciada, también asociamos esas
            visitas a tu cuenta y a tu correo, igual que en la app. PostHog guarda
            una cookie y datos en el almacenamiento local, todos con nombres que
            empiezan con &quot;ph_&quot;. No grabamos tu pantalla ni lo que
            escribes, y antes de enviar una dirección le quitamos los códigos de
            los enlaces de seguimiento y de inicio de sesión. Si no aceptas,
            PostHog no se carga.
          </li>
        </ul>
        <p style={{ marginTop: '0.75rem' }}>
          Además, si algo falla, el sitio envía un informe del error a Sentry para
          que podamos arreglarlo. Sentry no guarda cookies en tu navegador.
        </p>
      </Section>

      <Section title="Cómo cambiar tu elección">
        <p>
          Puedes cambiar tu elección cuando quieras. Si retiras el consentimiento,
          dejamos de enviar datos a PostHog y borramos lo que guardó en tu
          navegador.
        </p>
        <CookieChoiceButton />
        <p style={{ marginTop: '1rem' }}>
          También puedes borrar las cookies y el almacenamiento de este sitio desde
          la configuración de tu navegador. Si lo haces, se cierra tu sesión y se
          pierde lo que tenías a medio hacer.
        </p>
      </Section>

      <Section title="Cambios en esta política">
        <p>
          Podemos actualizar esta Política de Cookies ocasionalmente. Publicaremos
          aquí cualquier cambio significativo.
        </p>
      </Section>

      <Section title="Contacto">
        <p>
          Para consultas sobre esta política o sobre el tratamiento de tus datos,
          escríbenos a{' '}
          <a
            href="mailto:soporte@tricigo.com"
            style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}
          >
            soporte@tricigo.com
          </a>
          .
        </p>
      </Section>

      <Section title="Datos del operador">
        <p>
          Esta Política de Cookies es aplicada por MACH DIGITAL TECH S.R.L., operador de
          TriciGo (Brașov, Rumanía).
        </p>
      </Section>

      <p style={{ marginTop: '2.5rem', fontSize: '0.85rem' }}>
        <Link href="/privacy" style={{ color: 'var(--primary-text)', fontWeight: 600, textDecoration: 'none' }}>
          Ver la Política de Privacidad
        </Link>
      </p>
    </main>
  );
}
