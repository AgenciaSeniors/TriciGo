import { buildServiceMetadata, ServiceLanding } from '@/components/ServiceLanding';

export const metadata = buildServiceMetadata('moto');

// Every 10 minutes: its prices (TG-129) read the database at most that often.
export const revalidate = 600;

export default function MotoPage() {
  return <ServiceLanding slug="moto" />;
}
