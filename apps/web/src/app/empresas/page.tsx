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
import { ButtonLink } from '@/components/ui/Button';
import { Feature } from '@/components/ui/Group';
import type { IconName } from '@/components/ui/Icon';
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

const FEATURES: { icon: IconName; title: string; description: string }[] = [
  {
    icon: 'card',
    title: 'Recarga vía NETOPIA',
    description: 'Carga tu billetera corporativa con tarjeta (USD). $100 a $10,000 por recarga.',
  },
  {
    icon: 'chart',
    title: 'Control de presupuesto',
    description: 'Define el límite mensual, el tope por viaje y los horarios permitidos.',
  },
  {
    icon: 'car',
    title: 'Flota exclusiva (opcional)',
    description: 'Si tu empresa tiene flota propia, los viajes corporativos van solo a esos conductores.',
  },
  {
    icon: 'people',
    title: 'Empleados ilimitados',
    description: 'Agrega a todos tus empleados como pasajeros con rol de administrador o de empleado.',
  },
  {
    icon: 'document',
    title: 'Facturas mensuales PDF',
    description: 'Descarga la factura mes a mes con desglose por empleado y servicio.',
  },
  {
    icon: 'tag',
    title: 'Comisión reducida',
    description: 'Para empresas calificadas, comisión de plataforma reducida (descuento al pasajero).',
  },
];

/** One question and its answer, under the h2 of the section. */
function Question({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ marginTop: '1.25rem' }}>
      <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '0.3rem' }}>{title}</h3>
      <p>{children}</p>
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

      <div style={{ marginBottom: '3rem' }}>
        <ButtonLink look="primary" href="/empresas/registro">Solicitar mi cuenta corporativa</ButtonLink>
      </div>

      <Section size="large" title="Por qué TriciGo Empresas">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 13.75rem), 1fr))',
            gap: '12px',
            marginTop: '1rem',
          }}
        >
          {FEATURES.map((feature) => <Feature key={feature.title} {...feature} />)}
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
            <strong>Revisamos tu solicitud</strong> (sector, tamaño y caso de
            uso) y te contactamos en 1 a 2 días hábiles.
          </li>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Recargas tu billetera</strong> vía NETOPIA desde el panel
            corporativo del cliente o desde la web.
          </li>
          <li style={{ marginBottom: '0.5rem' }}>
            <strong>Agregas empleados</strong> desde tu cuenta corporativa, con
            el teléfono de su cuenta de TriciGo.
          </li>
          <li>
            <strong>Tus empleados viajan</strong> seleccionando «Corporativo»
            como método de pago. El costo se descuenta de tu billetera y
            recibes la factura al fin de mes.
          </li>
        </ol>
      </Section>

      <Section size="large" title="Preguntas frecuentes">
        <Question title="¿Qué tipos de servicio puedo restringir?">
          Triciclo, moto, auto, confort y mensajería. Defines en el panel
          cuáles están habilitados para tu cuenta.
        </Question>
        <Question title="¿Cobran una mensualidad?">
          No. Solo pagas por los viajes que tu empresa consume. Sin
          mensualidad ni mínimos.
        </Question>
        <Question title="¿Qué pasa con el saldo no consumido?">
          Tu saldo no expira y se acumula entre meses. Las condiciones de
          devolución están en la{' '}
          <Link href="/refunds" style={{ color: 'var(--primary-text)' }}>
            política de reembolsos
          </Link>
          .
        </Question>
        <Question title="¿Puedo tener mi propia flota de conductores?">
          Si tu empresa quiere convertirse en operador de flota, contáctanos a{' '}
          <Link href="/contact" style={{ color: 'var(--primary-text)' }}>
            soporte
          </Link>{' '}
          y evaluamos el caso. Una vez aprobada como operador de flota, los
          viajes corporativos van exclusivamente a tus conductores.
        </Question>
      </Section>

      <div
        style={{
          marginTop: '3rem',
          paddingBlock: '2rem',
          paddingInline: 'min(2rem, 5vw)',
          background: 'var(--bg-card)',
          borderRadius: '1rem',
          border: '1px solid var(--line)',
          textAlign: 'center',
        }}
      >
        <h2 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
          ¿Listo para empezar?
        </h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '1.25rem', fontSize: '0.95rem' }}>
          Te contactamos en 1 a 2 días hábiles.
        </p>
        <ButtonLink look="primary" href="/empresas/registro">Solicitar mi cuenta corporativa</ButtonLink>
      </div>
    </main>
  );
}
