// ============================================================
// TriciGo — Landing pública B2B "/empresas" (PR-CORP-5, Gap 8)
//
// Marketing/SEO page to onboard Cuban businesses to TriciGo's
// corporate mobility offering. Visible in the web footer + sitemap.
// CTA goes to /empresas/registro (form, requires login).
//
// Style mirrors /refunds and /terms — single-column max-width 800px,
// no fancy components. Spanish copy, neutral and professional.
// ============================================================

import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd } from '@/components/JsonLd';
import { corporateServiceJsonLd } from '@/lib/siteJsonLd';
import { Section } from '@/components/ui/Section';
import { pageShareMetadata } from '@/lib/siteMetadata';

export const metadata: Metadata = {
  title: { absolute: 'TriciGo Empresas: movilidad corporativa' },
  description:
    'Solución de movilidad para empresas: recarga vía NETOPIA, control de presupuesto, flotas exclusivas, reportes por empleado y facturas mensuales. Solicita tu cuenta corporativa.',
  alternates: {
    canonical: 'https://tricigo.com/empresas',
  },
  ...pageShareMetadata({
    title: 'TriciGo Empresas: movilidad corporativa',
    description:
      'Cuenta corporativa B2B con flotas, control de presupuesto y reportes mensuales.',
    url: 'https://tricigo.com/empresas',
  }),
};

function FeatureCard({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div
      style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border-light)',
        borderRadius: '0.75rem',
        paddingBlock: '1.25rem',
        paddingInline: 'min(1.25rem, 5vw)',
      }}
    >
      <svg
        aria-hidden="true"
        focusable="false"
        width="1.6rem"
        height="1.6rem"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ display: 'block', color: 'var(--primary-text)', marginBottom: '0.75rem' }}
      >
        {icon}
      </svg>
      <h3
        style={{
          fontSize: '1rem',
          fontWeight: 700,
          marginBottom: '0.4rem',
          color: 'var(--text-primary)',
        }}
      >
        {title}
      </h3>
      <p
        style={{
          margin: 0,
          fontSize: '0.85rem',
          color: 'var(--text-secondary)',
          lineHeight: 1.6,
        }}
      >
        {description}
      </p>
    </div>
  );
}

export default function EmpresasPage() {
  return (
    <main style={{ maxWidth: 800, margin: '0 auto', padding: '3rem min(5vw, 1.5rem)', overflowWrap: 'anywhere' }}>
      <JsonLd data={corporateServiceJsonLd} />
      {/* Hero */}
      <h1
        style={{
          fontSize: 'clamp(1.25rem, 0.5rem + 9vw, 2.25rem)',
          fontWeight: 800,
          marginBottom: '0.75rem',
          color: 'var(--text-primary)',
          lineHeight: 1.2,
        }}
      >
        Movilidad corporativa para tu empresa
      </h1>
      <p
        style={{
          color: 'var(--text-secondary)',
          fontSize: '1.05rem',
          lineHeight: 1.6,
          marginBottom: '2rem',
        }}
      >
        TriciGo te ofrece una solución B2B con cobertura ciudad por ciudad:
        recarga sencilla vía NETOPIA, control de presupuesto mensual, flotas
        exclusivas, reportes por empleado y facturas mensuales en PDF.
      </p>

      {/* Primary CTA */}
      <Link
        href="/empresas/registro"
        style={{
          display: 'inline-block',
          paddingBlock: '0.85rem',
          paddingInline: 'min(1.75rem, 5vw)',
          background: 'var(--primary)',
          color: 'var(--on-primary)',
          borderRadius: '0.75rem',
          fontSize: '0.95rem',
          fontWeight: 700,
          textDecoration: 'none',
          marginBottom: '3rem',
        }}
      >
        Solicitar mi cuenta corporativa
      </Link>

      {/* Features grid */}
      <Section size="large" title="Por qué TriciGo Empresas">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 13.75rem), 1fr))',
            gap: '0.85rem',
            marginTop: '1rem',
          }}
        >
          <FeatureCard
            icon={
              <>
                <rect x="2" y="5" width="20" height="14" rx="2" />
                <path d="M2 10h20M6 15h4" />
              </>
            }
            title="Recarga vía NETOPIA"
            description="Carga tu billetera corporativa con tarjeta (USD). $100 a $10,000 por recarga."
          />
          <FeatureCard
            icon={<path d="M3 3v17h18M8 15v-4m5 4V5m5 10V8" />}
            title="Control de presupuesto"
            description="Define el límite mensual, el tope por viaje y los horarios permitidos."
          />
          <FeatureCard
            icon={
              <>
                <path d="m4 10 2-5h12l2 5M3 17v2m18-2v2" />
                <rect x="3" y="10" width="18" height="7" rx="2" />
                <path d="M7 13.5h1m8 0h1" />
              </>
            }
            title="Flota exclusiva (opcional)"
            description="Si tu empresa tiene flota propia, los viajes corporativos van solo a esos conductores."
          />
          <FeatureCard
            icon={
              <>
                <circle cx="9" cy="8" r="4" />
                <path d="M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M16 4a4 4 0 0 1 0 8m2 2a5 5 0 0 1 4 5v1" />
              </>
            }
            title="Empleados ilimitados"
            description="Agrega a todos tus empleados como pasajeros con rol de administrador o de empleado."
          />
          <FeatureCard
            icon={<path d="M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h4" />}
            title="Facturas mensuales PDF"
            description="Descarga la factura mes a mes con desglose por empleado y servicio."
          />
          <FeatureCard
            icon={
              <>
                <path d="M3 3h9l10 10-9 9L3 12z" />
                <circle cx="8" cy="8" r="1" />
              </>
            }
            title="Comisión reducida"
            description="Para empresas calificadas, comisión de plataforma reducida (descuento al pasajero)."
          />
        </div>
      </Section>

      <Section size="large" title="Para qué tipo de empresa">
        <p>
          TriciGo Empresas funciona para hoteles que mueven personal, agencias
          de turismo que llevan clientes a excursiones, restaurantes y bares
          que necesitan traslado de equipo nocturno, hospitales y clínicas que
          coordinan visitas médicas, oficinas que ofrecen movilidad a su
          plantilla, y operadores logísticos que necesitan envíos frecuentes.
        </p>
      </Section>

      <Section size="large" title="Cómo funciona">
        <ol style={{ paddingLeft: '1.25rem', margin: 0 }}>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Solicitas tu cuenta</strong> llenando el{' '}
            <Link
              href="/empresas/registro"
              style={{ color: 'var(--primary-text)' }}
            >
              formulario de registro
            </Link>
            . Necesitas tener una cuenta de cliente TriciGo (o crearla).
          </li>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Te aprobamos</strong> en menos de 24 horas hábiles
            (revisamos sector, tamaño y caso de uso).
          </li>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Recargas tu billetera</strong> vía NETOPIA desde el panel
            corporativo del cliente o desde la web.
          </li>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Agregas empleados</strong> (puede ser vía auto-registro
            con tu código o desde el admin).
          </li>
          <li>
            <strong>Tus empleados viajan</strong> seleccionando "Corporativo"
            como método de pago. El costo se descuenta de tu billetera y
            recibes la factura al fin de mes.
          </li>
        </ol>
      </Section>

      <Section size="large" title="Preguntas frecuentes">
        <h3
          style={{
            fontSize: '0.95rem',
            fontWeight: 700,
            color: 'var(--text-primary)',
            marginTop: '0.5rem',
            marginBottom: '0.3rem',
          }}
        >
          ¿Qué tipos de servicio puedo restringir?
        </h3>
        <p>
          Triciclo, moto, auto, confort y mensajería. Defines en el panel
          cuáles están habilitados para tu cuenta.
        </p>

        <h3
          style={{
            fontSize: '0.95rem',
            fontWeight: 700,
            color: 'var(--text-primary)',
            marginTop: '1rem',
            marginBottom: '0.3rem',
          }}
        >
          ¿Cobran un fee mensual?
        </h3>
        <p>
          No. Solo pagas por los viajes que tu empresa consume. Sin
          mensualidad ni mínimos.
        </p>

        <h3
          style={{
            fontSize: '0.95rem',
            fontWeight: 700,
            color: 'var(--text-primary)',
            marginTop: '1rem',
            marginBottom: '0.3rem',
          }}
        >
          ¿Qué pasa con el saldo no consumido?
        </h3>
        <p>
          Tu saldo no expira. Se acumula entre meses y puedes pedir reembolso
          en cualquier momento vía el panel de admin.
        </p>

        <h3
          style={{
            fontSize: '0.95rem',
            fontWeight: 700,
            color: 'var(--text-primary)',
            marginTop: '1rem',
            marginBottom: '0.3rem',
          }}
        >
          ¿Puedo tener mi propia flota de conductores?
        </h3>
        <p>
          Si tu empresa quiere convertirse en operador de flota, contáctanos a{' '}
          <Link href="/contact" style={{ color: 'var(--primary-text)' }}>
            soporte
          </Link>{' '}
          y evaluamos el caso. Una vez aprobada como{' '}
          <em>fleet_owner</em>, los viajes corporativos van exclusivamente a
          tus conductores.
        </p>
      </Section>

      {/* Secondary CTA */}
      <div
        style={{
          marginTop: '3rem',
          paddingBlock: '2rem',
          paddingInline: 'min(2rem, 5vw)',
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--border-light)',
          textAlign: 'center',
        }}
      >
        <h2
          style={{
            fontSize: '1.2rem',
            fontWeight: 700,
            marginBottom: '0.5rem',
            color: 'var(--text-primary)',
          }}
        >
          ¿Listo para empezar?
        </h2>
        <p
          style={{
            color: 'var(--text-secondary)',
            marginBottom: '1.25rem',
            fontSize: '0.95rem',
          }}
        >
          Te respondemos en menos de 24 horas hábiles.
        </p>
        <Link
          href="/empresas/registro"
          style={{
            display: 'inline-block',
            paddingBlock: '0.85rem',
            paddingInline: 'min(1.75rem, 5vw)',
            background: 'var(--primary)',
            color: 'var(--on-primary)',
            borderRadius: '0.75rem',
            fontSize: '0.95rem',
            fontWeight: 700,
            textDecoration: 'none',
          }}
        >
          Solicitar mi cuenta corporativa
        </Link>
      </div>
    </main>
  );
}
