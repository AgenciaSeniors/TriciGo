// The signed-in account of the fixture. Its name and address are made up.
import type { ReactNode } from 'react';

const account = {
  user: { id: '00000000-0000-4000-8000-000000000001' },
  userId: '00000000-0000-4000-8000-000000000001',
  email: 'maria.de.los.angeles.fernandez-villaverde@tricigo.example',
  loading: false,
};
export const useAdminUser = () => account;
export const AdminUserProvider = ({ children }: { children: ReactNode }) => children;
