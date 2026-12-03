/** Root document structure, shared font and brand metadata. */

import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { publicOrigin, siteDescription, siteName } from "@/lib/content/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: publicOrigin(),
  title: { template: `%s | ${siteName}`, default: siteName },
  description: siteDescription,
  icons: { icon: { url: "/kicraft/kicraft-icon.svg", type: "image/svg+xml" } },
};

export const viewport: Viewport = {
  themeColor: "#171d20",
  colorScheme: "dark",
  interactiveWidget: "resizes-content",
};

/** Give each route the same accessible document shell, inside Clerk's sign-in context. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ClerkProvider>
          <a className="skip-link" href="#main">Skip to content</a>
          {children}
        </ClerkProvider>
      </body>
    </html>
  );
}
