import type { Metadata, Viewport } from "next";
import "./globals.css";
import { publicSupabaseConfig } from "@/lib/env";
import { ConfigProvider } from "@/components/ConfigProvider";
import { ServiceWorker } from "@/components/ServiceWorker";

// Supabase settings are read at request time, so every page renders dynamically.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "WORKMATE",
  description: "Private time clock, live earnings and paycheck tracking.",
  applicationName: "WORKMATE",
  appleWebApp: { capable: true, title: "WORKMATE", statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/192", apple: "/icons/180" },
  formatDetection: { telephone: false },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0c0f0e",
};

// Apply the saved theme before first paint (no flash).
const themeScript = `try{var t=localStorage.getItem('wm-theme');if(t==='light')document.documentElement.dataset.theme='light'}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const cfg = publicSupabaseConfig();
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">
        <ConfigProvider config={cfg}>{children}</ConfigProvider>
        <ServiceWorker />
      </body>
    </html>
  );
}
