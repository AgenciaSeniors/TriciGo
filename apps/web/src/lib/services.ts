// Per-service local-SEO landing pages (/triciclo, /moto, /auto, /mensajeria).
// Each targets the head term of one vehicle type (triciclo, motorina, almendrón,
// mandao). Mirrors the province/city pattern: a shared <ServiceLanding> renderer
// reads the unique copy from SERVICE_CONTENT (services-content.ts).

import type { ServiceTypeSlug } from '@tricigo/types';

export interface ServiceFaq {
  q: string;
  a: string;
}

export interface ServiceContent {
  /** <title> WITHOUT the "| TriciGo" suffix (the root template appends it). */
  metaTitle: string;
  metaDescription: string;
  h1: string;
  intro: string;
  faqs: ServiceFaq[];
}

export interface ServiceDef {
  slug: string;
  /** Booking intent, independent of which vehicles the price table lists. */
  bookingService: ServiceTypeSlug;
  label: string;
  /** Decorative illustration for public service links. */
  img: string;
  /** A related blog post to cross-link. */
  blogSlug: string;
  blogLabel: string;
  /** A delivery page talks about a package, never about a passenger ride (TG-129). */
  mode: 'passenger' | 'delivery';
}

export const SERVICES: ServiceDef[] = [
  {
    slug: 'triciclo',
    bookingService: 'triciclo_basico',
    label: 'Triciclo',
    img: '/images/vehicles/selection/triciclo.png',
    blogSlug: 'triciclo-electrico-cuba',
    blogLabel: 'el triciclo en Cuba',
    mode: 'passenger',
  },
  {
    slug: 'moto',
    bookingService: 'moto_standard',
    label: 'Moto',
    img: '/images/vehicles/selection/moto.png',
    blogSlug: 'motorina-cuba-conductor-mensajero',
    blogLabel: 'la motorina como fuente de ingreso',
    mode: 'passenger',
  },
  {
    slug: 'auto',
    bookingService: 'auto_standard',
    label: 'Auto',
    img: '/images/vehicles/selection/auto.png',
    blogSlug: 'tarifas-transporte-cuba-2026',
    blogLabel: 'las tarifas de transporte en Cuba 2026',
    mode: 'passenger',
  },
  {
    slug: 'mensajeria',
    bookingService: 'mensajeria',
    label: 'Mensajería',
    img: '/images/vehicles/selection/mensajeria.png',
    blogSlug: 'mensajeria-a-domicilio-la-habana',
    blogLabel: 'mensajería a domicilio en La Habana',
    mode: 'delivery',
  },
];

export function getAllServiceSlugs(): string[] {
  return SERVICES.filter((s) => CITY_HAS_CONTENT(s.slug)).map((s) => s.slug);
}

export function getService(slug: string): { def: ServiceDef; content: ServiceContent } | null {
  const def = SERVICES.find((s) => s.slug === slug);
  const content = SERVICE_CONTENT[slug];
  if (!def || !content) return null;
  return { def, content };
}

export function getOtherServices(slug: string): ServiceDef[] {
  return SERVICES.filter((s) => s.slug !== slug && CITY_HAS_CONTENT(s.slug));
}

function CITY_HAS_CONTENT(slug: string): boolean {
  return Boolean(SERVICE_CONTENT[slug]);
}

export { SERVICE_CONTENT } from './services-content';
import { SERVICE_CONTENT } from './services-content';
