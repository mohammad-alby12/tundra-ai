import './globals.css';
import type { Metadata } from 'next';
export const metadata: Metadata = { title:'TUNDRA AI — Your Intelligence, Beyond Limits', description:'A multi-model AI workspace.' };
export default function RootLayout({ children }: Readonly<{children: React.ReactNode}>) {
  return <html lang="id"><body>{children}</body></html>;
}
