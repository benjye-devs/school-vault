import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth-shell';
import { RegisterForm } from '@/components/auth-forms';

export const metadata: Metadata = { title: 'Register' };

export default function RegisterPage() {
  return (
    <AuthShell variant="signup">
      <RegisterForm />
    </AuthShell>
  );
}
