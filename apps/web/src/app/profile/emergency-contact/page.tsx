import { redirect } from 'next/navigation';

/**
 * The emergency contact is a trusted contact marked as emergency
 * (trusted_contacts.is_emergency), and that list is what the SOS reads. This
 * page edited the same thing apart; old links land on the one list (TG-136).
 */
export default function EmergencyContactPage(): never {
  redirect('/profile/trusted-contacts');
}
