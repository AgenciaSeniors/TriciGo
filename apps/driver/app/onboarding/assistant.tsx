import { AssistantScreen } from '@/components/assistant/AssistantScreen';

/** La Piquera for whoever is registering, under review, rejected or suspended: the router keeps them here. */
export default function RegistrationAssistantRoute() {
  return <AssistantScreen registering />;
}
