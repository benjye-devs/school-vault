import Link from 'next/link';
import { Library } from 'lucide-react';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-line">
        <div className="mx-auto flex h-16 w-full max-w-5xl items-center px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-navy text-white">
              <Library size={17} />
            </span>
            <span className="text-[15px] font-semibold tracking-tight text-navy">ClassVault</span>
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-md">{children}</div>
      </main>

      <footer className="border-t border-line py-5 text-center text-xs text-faint">
        ClassVault — a virtual class library. Materials are shared by course representatives and
        reviewed by administrators.
      </footer>
    </div>
  );
}
