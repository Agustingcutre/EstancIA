import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { color, cssVariables, dark, mark } from '@estancia/design';
import '@fontsource-variable/archivo/wdth.css';
import './globals.css';

const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="${mark.tag}" fill="${color.tag}"/><circle cx="${mark.hole.x}" cy="${mark.hole.y}" r="${mark.hole.r}" fill="${color.brand}"/><path d="${mark.letter}" fill="none" stroke="${color.brand}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
export const metadata: Metadata = {
  title: { default: 'EstancIA', template: '%s · EstancIA' },
  icons: { icon: `data:image/svg+xml,${encodeURIComponent(icon)}` },
};
export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: color.brand },
    { media: '(prefers-color-scheme: dark)', color: dark.color.ground },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-AR">
      <head>
        <style dangerouslySetInnerHTML={{ __html: cssVariables() }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
