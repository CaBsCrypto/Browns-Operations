import type { Metadata } from 'next'
import './globals.css'
export const metadata: Metadata = {
 title: "Brown's Operations | Laboratory demo",
 description: "Modular business operations platform. Synthetic demonstration only."
}
export default function RootLayout({ children }: Readonly<{children: React.ReactNode}>) {
 return <html lang="es"><body>{children}</body></html>
}
