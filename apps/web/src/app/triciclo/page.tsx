import { buildServiceMetadata, ServiceLanding } from '@/components/ServiceLanding';

export const metadata = buildServiceMetadata('triciclo');

// Hourly, like the list of published posts that its blog link reads.
export const revalidate = 3600;

export default function TricicloPage() {
  return <ServiceLanding slug="triciclo" />;
}
