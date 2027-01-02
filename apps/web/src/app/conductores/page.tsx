// Driver-acquisition landing (marketing audit 2026-07-02, PR-MKT-6).
// Server-rendered + indexed. Its copy never names a country (like the home's
// "Para conductores" bento); the pages that place TriciGo in Cuba are the
// /transporte subtree, the service landings and /uber-cuba (TG-16). Supports
// ?ref=CODE referral capture via the <ReferralCapture /> client child.

import { ChapterGuide } from '@/components/ChapterGuide';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { JsonLd } from '@/components/JsonLd';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { StoreLinks } from '@/components/ui/StoreButtons';
import { ReferralCapture } from './ReferralCapture';
import { DriverStoreButtons } from './DriverStoreButtons';
import { pageShareMetadata } from '@/lib/siteMetadata';
import { PLAY_STORE_DRIVER, APP_STORE_DRIVER } from '@/lib/storeLinks';

const SITE = 'https://tricigo.com';

export const metadata: Metadata = {
  title: { absolute: 'Hazte conductor de TriciGo: genera ingresos con tu vehículo' },
  description:
    'Maneja con TriciGo: triciclo, moto o auto. Horarios flexibles, precio claro por viaje y cobros sin regateo. Regístrate gratis y empieza a ganar.',
  alternates: { canonical: `${SITE}/conductores` },
  ...pageShareMetadata({
    title: 'Hazte conductor de TriciGo',
    description:
      'Convierte tu vehículo en una fuente de ingreso. Tú eliges cuándo manejar y qué viajes aceptar.',
    url: `${SITE}/conductores`,
  }),
  // Smart App Banner points at the driver app here (the root layout uses the
  // passenger app).
  itunes: { appId: '6785157051' },
};

const STEPS = [
  {
    title: 'Descarga TriciGo Conductor',
    body: 'Disponible para Android y iOS. Crea tu cuenta con tu número de teléfono.',
  },
  {
    title: 'Completa tu registro',
    body: 'Añade tus datos y el vehículo. Sube las fotos y los documentos que la app te pida para ese tipo de vehículo.',
  },
  {
    title: 'Revisamos tus documentos',
    body: 'Consulta el estado de tu solicitud en la app. Te avisaremos si se aprueba tu cuenta.',
  },
  {
    title: 'Conéctate y gana',
    body: 'Ponte online cuando quieras. Ves el precio y la ruta de cada viaje antes de aceptar, y decides cuáles te convienen.',
  },
];

const BENEFITS = [
  {
    title: 'Tú pones el horario',
    body: 'Sin turnos ni jefes. Conéctate una hora o todo el día; la app trabaja cuando tú trabajas.',
  },
  {
    title: 'Precio claro, sin regateo',
    body: 'Cada viaje muestra la tarifa antes de aceptar. Al terminar, comprueba cuánto cobrar en efectivo y revisa los movimientos en tu billetera.',
  },
  {
    title: 'Cobra en efectivo o saldo',
    body: 'Acepta viajes en efectivo o con TriciCoin. Tus ganancias quedan registradas en tu billetera dentro de la app.',
  },
  {
    title: '¿Solo envíos?',
    body: 'Cuando aparezca «Solo mensajería», actívalo para recibir únicamente ofertas de envío.',
  },
];

const FAQ = [
  {
    q: '¿Qué necesito para registrarme?',
    a: 'Documento de identidad y fotos del vehículo. Si es motorizado, prepara también la licencia de conducción vigente y el registro. Revisa en la app los requisitos del vehículo elegido.',
  },
  {
    q: '¿Qué vehículos aceptan?',
    a: 'Triciclos, motos y autos. Si aparece la bicicleta, es solo para envíos. Cada vehículo necesita aprobación.',
  },
  {
    q: '¿Cuánto demora la aprobación?',
    a: 'No hay un plazo fijo. Si ves «Solicitud rechazada» en la app, revisa el motivo si aparece y toca «Volver a subir documentos» para corregirlos.',
  },
  {
    q: '¿Tiene costo registrarse?',
    a: 'No. Registrarse es gratis. La plataforma cobra una comisión por viaje completado, que ves desglosada en cada viaje.',
  },
  {
    q: 'Me invitó otro conductor, ¿qué hago con su código?',
    a: 'Ingrésalo en el paso de datos personales del registro (o en Perfil → Referidos antes de tu primer viaje). Consulta las condiciones de la promoción en Referidos.',
  },
];

export default function ConductoresPage() {
  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: SITE },
      { '@type': 'ListItem', position: 2, name: 'Conductores', item: `${SITE}/conductores` },
    ],
  };

  return (
    <main data-public="driver" style={{ maxWidth: 860, margin: '0 auto', padding: '3rem min(5vw, 1.5rem)', overflowWrap: 'anywhere' }}>
      <JsonLd data={breadcrumbJsonLd} />

      <Breadcrumbs items={[{ name: 'Inicio', href: '/' }, { name: 'Conductores' }]} />

      {/* ?ref=CODE banner + sessionStorage stash (client-side only) */}
      <Suspense fallback={null}>
        <ReferralCapture />
      </Suspense>

      <h1 className="public-story-title" style={{ fontSize: 'clamp(1.5rem, 15vw, 2.25rem)', fontWeight: 800, lineHeight: 1.2, marginBottom: '0.75rem', color: 'var(--text-primary)' }}>
        Genera ingresos con tu vehículo
      </h1>
      <p style={{ color: 'var(--text-secondary)', fontSize: '1.05rem', lineHeight: 1.6, marginBottom: '1.75rem' }}>
        Elige el vehículo aprobado que vas a usar. Cuando llegue una oferta, mira el
        trayecto y el precio antes de decidir. Registrarte es gratis.
      </p>

      <div className="hero__store-buttons" style={{ justifyContent: 'flex-start', marginBottom: '3rem' }}>
        <StoreLinks app="driver" className="btn-store" label={(store) => `Descarga TriciGo Conductor en ${store}`} />
      </div>

      <ChapterGuide topic="driver" />

      <h2 style={{ fontSize: '1.35rem', fontWeight: 700, marginBottom: '1rem', color: 'var(--text-primary)' }}>
        Cómo empezar
      </h2>
      <ol style={{ listStyle: 'none', padding: 0, margin: '0 0 3rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {STEPS.map((step, i) => (
          <li
            key={step.title}
            style={{
              display: 'flex', alignItems: 'flex-start', gap: 'min(3vw, 1rem)',
              background: 'var(--bg-card)', border: '1px solid var(--border-light)',
              borderRadius: '0.85rem', padding: '1.1rem min(4vw, 1.2rem)',
            }}
          >
            <span
              style={{
                width: 34, height: 34, borderRadius: '50%', flexShrink: 0,
                background: 'var(--primary)', color: 'var(--on-primary)', fontWeight: 800, fontSize: '0.95rem',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              {i + 1}
            </span>
            <span>
              <span style={{ display: 'block', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.2rem' }}>
                {step.title}
              </span>
              <span style={{ display: 'block', fontSize: '0.92rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                {step.body}
              </span>
            </span>
          </li>
        ))}
      </ol>

      <h2 style={{ fontSize: '1.35rem', fontWeight: 700, marginBottom: '1rem', color: 'var(--text-primary)' }}>
        Por qué manejar con TriciGo
      </h2>
      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 18rem), 1fr))',
          gap: '0.85rem', marginBottom: '3rem',
        }}
      >
        {BENEFITS.map((b) => (
          <div
            key={b.title}
            style={{
              background: 'var(--bg-card)', border: '1px solid var(--border-light)',
              borderRadius: '0.85rem', padding: '1.1rem min(4vw, 1.2rem)',
            }}
          >
            <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 0.35rem', color: 'var(--text-primary)' }}>
              {b.title}
            </h3>
            <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              {b.body}
            </p>
          </div>
        ))}
      </div>

      <h2 style={{ fontSize: '1.35rem', fontWeight: 700, marginBottom: '1rem', color: 'var(--text-primary)' }}>
        Preguntas frecuentes
      </h2>
      <div className="faq-list" style={{ maxWidth: 'none', margin: '0 0 3rem' }}>
        {FAQ.map((f) => (
          <details key={f.q} className="faq-item">
            <summary>{f.q}</summary>
            <p>{f.a}</p>
          </details>
        ))}
      </div>

      <div
        style={{
          background: 'linear-gradient(135deg, var(--primary), #FB923C)',
          borderRadius: '1rem', padding: '2rem min(4vw, 1.5rem)', textAlign: 'center', color: 'var(--on-primary)',
        }}
      >
        <h2 style={{ fontSize: '1.4rem', fontWeight: 800, margin: '0 0 0.5rem' }}>
          Tu vehículo puede trabajar para ti
        </h2>
        <p style={{ margin: '0 0 1.25rem', fontSize: '0.95rem', opacity: 0.95 }}>
          Descarga TriciGo Conductor y completa tu registro hoy.
        </p>
        <DriverStoreButtons playUrl={PLAY_STORE_DRIVER} appStoreUrl={APP_STORE_DRIVER} />
      </div>
    </main>
  );
}
