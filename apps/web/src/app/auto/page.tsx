import { buildServiceMetadata, ServiceLanding } from '@/components/ServiceLanding';

export const metadata = buildServiceMetadata('auto');

// Every 10 minutes: its prices (TG-129) read the database at most that often.
export const revalidate = 600;

export default function AutoPage() {
  return <ServiceLanding slug="auto" />;
}
