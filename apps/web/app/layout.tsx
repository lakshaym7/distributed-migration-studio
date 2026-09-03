import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Distributed Migration Studio',
  description:
    'AI-assisted developer platform for analyzing TypeScript microservice systems and planning zero-downtime migrations.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
