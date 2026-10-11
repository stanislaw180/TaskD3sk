import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "./globals.css";
import "./polish.css";
import "./accessibility.css";
import "./auth.css";
import { JobFlowProvider } from "@/components/jobflow/provider";

export const metadata: Metadata = {
  title: "JobFlow — A better workday",
  description: "Your team, your jobs, your business. One connected field-service workspace. Explore the JobFlow SaaS prototype.",
  applicationName: "JobFlow",
  icons: { icon: "/icon.svg" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#185d49" };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><JobFlowProvider>{children}</JobFlowProvider></body></html>;
}
