import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { DemoClockProvider } from "@/components/demo-clock-provider";
import { SessionProvider } from "@/components/session-provider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Customer & Service Request Management",
  description: "Customer directory and service request operations portal.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-slate-50 text-slate-900 font-sans">
        <SessionProvider>
          <DemoClockProvider>{children}</DemoClockProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
