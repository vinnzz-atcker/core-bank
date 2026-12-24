import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Core Bank - Database Banking',
  description: 'Modern Global Server Simulation Web App with Glassmorphism',
  icons: {
    icon: '/logos/core-bank-icon.png?v=2',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="antialiased text-slate-200">
        {children}
      </body>
    </html>
  );
}
