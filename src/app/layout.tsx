import { ConnectionStatus } from '@/components/operations/ConnectionStatus'
import type { Metadata } from 'next'
import './globals.css'
export const metadata: Metadata = {
 title: "Brown's Operations | Laboratory demo",
 description: "Modular business operations platform. Synthetic demonstration only.",
 manifest: "/manifest.webmanifest",
 icons: {icon:"/operations-icon.svg"}
}
export default function RootLayout({ children }: Readonly<{children: React.ReactNode}>) {
 return <html lang="es"><body><a href="#main-content" className="skip-link">Saltar al contenido</a><ConnectionStatus/>{children}</body></html>
}
