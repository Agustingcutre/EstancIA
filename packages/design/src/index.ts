/**
 * Sistema de diseño de EstancIA. Única fuente de colores, letra y medidas para la web y la app.
 * Las pantallas usan estos nombres, que dicen para qué sirve cada valor; nunca un color suelto.
 * Reglas de uso en docs/DESIGN.md.
 */
export const color = {
  /** Fondo general, papeles y huecos. */
  ground: '#f5f5f1',
  surface: '#ffffff',
  sunken: '#eaebe5',
  /** Texto y líneas. */
  ink: '#11201f',
  inkSoft: '#4f5d5b',
  line: '#d9dcd5',
  lineStrong: '#76837f',
  /** Petróleo: la marca. Botón principal y lo elegido. */
  brand: '#0b3c42',
  brandHover: '#11535b',
  brandTint: '#dcebea',
  onBrand: '#ffffff',
  onBrandSoft: '#b5d2d1',
  /** Amarillo caravana: exclusivo del asistente y del signo. Si todo es amarillo, nada lo es. */
  tag: '#ffd92e',
  tagHover: '#ffe468',
  tagTint: '#fff6cf',
  onTag: '#1c1803',
  /** Estados. */
  danger: '#ad2718',
  dangerTint: '#fce8e4',
  warn: '#7d4600',
  warnTint: '#fdebd1',
  good: '#17653a',
  goodTint: '#dff1e4',
} as const;

/** Un color por área del calendario. Siempre acompañado por el nombre: el color solo no informa. */
export const area = {
  sanidad: '#a8325a',
  reproduccion: '#6546b0',
  hacienda: '#0c6a72',
  campo: '#4a7210',
  administracion: '#80560a',
} as const;

/** Series de un gráfico. Par validado para daltonismo y contraste sobre blanco; va con leyenda. */
export const chart = { income: '#007a99', cost: '#c2611f' } as const;

type Same<T> = { readonly [K in keyof T]: string };
/** Los mismos nombres de noche. Lo que se apoya sobre la marca o un estado lleva texto oscuro. */
export const dark: {
  readonly color: Same<typeof color>;
  readonly area: Same<typeof area>;
  readonly chart: Same<typeof chart>;
} = {
  color: {
    ground: '#0d1615',
    surface: '#152120',
    sunken: '#1e2c2b',
    ink: '#eef2ee',
    inkSoft: '#a9b7b3',
    line: '#2b3a38',
    lineStrong: '#7b8b87',
    brand: '#7fc9c8',
    brandHover: '#9bd8d6',
    brandTint: '#17393a',
    onBrand: '#062224',
    onBrandSoft: '#1d4b4e',
    tag: color.tag,
    tagHover: color.tagHover,
    tagTint: '#383008',
    onTag: color.onTag,
    danger: '#ff9d8c',
    dangerTint: '#45201a',
    warn: '#f2b65f',
    warnTint: '#3d2a0e',
    good: '#7fd29c',
    goodTint: '#173824',
  },
  area: {
    sanidad: '#f08db0',
    reproduccion: '#b9a3f5',
    hacienda: '#6cc7cf',
    campo: '#a9cc6b',
    administracion: '#e0b562',
  },
  /** Validado aparte sobre `surface` oscuro: no es el par claro invertido. */
  chart: { income: '#3a9fc0', cost: '#d0702f' },
};

export const font = {
  /** Archivo, de Omnibus-Type (Buenos Aires). Ancho variable: los títulos van más anchos. */
  family: 'Archivo',
  titleWidth: 112,
  body: 16,
} as const;
export const radius = { control: 8, panel: 14 } as const;
/** Alto mínimo de lo que se toca: se usa con guantes y al sol. */
export const tap = 48;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
export function cssVariables(): string {
  const shades = (p: typeof dark) => [
    ...Object.entries(p.color).map(([k, v]) => `--${kebab(k)}:${v}`),
    ...Object.entries(p.area).map(([k, v]) => `--area-${k}:${v}`),
    ...Object.entries(p.chart).map(([k, v]) => `--chart-${k}:${v}`),
  ];
  const lines = [
    ...shades({ color, area, chart }),
    ...Object.entries(radius).map(([k, v]) => `--radius-${k}:${v}px`),
    `--tap:${tap}px`,
    `--title-width:${font.titleWidth}%`,
  ];
  // Solo en pantalla: un informe se imprime siempre en claro.
  const night = `@media screen and (prefers-color-scheme:dark){:root{color-scheme:dark;${shades(dark).join(';')}}}`;
  return `:root{color-scheme:light;${lines.join(';')}}${night}`;
}

/** El signo: una caravana con la E. Trazos en una grilla de 32. */
export const mark = {
  size: 32,
  tag: 'M12.5 3.2A2.2 2.2 0 0 1 14.7 1h2.6a2.2 2.2 0 0 1 2.2 2.2l.6 5.3h4.4A4.5 4.5 0 0 1 29 13v13.5A4.5 4.5 0 0 1 24.5 31h-17A4.5 4.5 0 0 1 3 26.5V13a4.5 4.5 0 0 1 4.5-4.5h4.4z',
  letter: 'M21 14.5h-9.5v11.5H21M11.5 20.200h7.5',
  hole: { x: 16, y: 5.2, r: 1.5 },
} as const;

/** Cielo del campo según la hora local. Los primeros dos colores sostienen texto blanco. */
export type Sky = 'dawn' | 'day' | 'dusk' | 'night';
export const skyAt = (hour: number): Sky =>
  hour < 5 || hour >= 21 ? 'night' : hour < 8 ? 'dawn' : hour < 18 ? 'day' : 'dusk';
export const sky: Record<
  Sky,
  { sky: readonly [string, string, string]; sun: string; far: string; mid: string; near: string }
> = {
  dawn: {
    sky: ['#1d4a66', '#4a6d86', '#f3b99a'],
    sun: '#fff1d6',
    far: '#5d7a80',
    mid: '#3b6358',
    near: '#173f3a',
  },
  day: {
    sky: ['#0f5a78', '#256f8b', '#b6dbe0'],
    sun: '#fff4c4',
    far: '#6c9a98',
    mid: '#4f8a55',
    near: '#1f5a3f',
  },
  dusk: {
    sky: ['#16364f', '#5a4a69', '#f08a5b'],
    sun: '#ffd9a0',
    far: '#4d4a63',
    mid: '#2f4a4c',
    near: '#10302f',
  },
  night: {
    sky: ['#071d27', '#0c2c38', '#1f5059'],
    sun: '#e9f0ea',
    far: '#143a43',
    mid: '#0d2d33',
    near: '#061b1f',
  },
};

/** El horizonte del campo en una grilla de 1200 por 380: monte, molino, tanque, lomadas y alambrado. */
export const landscape = {
  width: 1200,
  height: 380,
  sun: { x: 1010, r: 34, halo: 70, y: { dawn: 214, day: 70, dusk: 226, night: 66 } },
  /** En pantallas angostas de día y de noche: arriba a la derecha, sin tapar el nombre del campo. */
  sunNarrow: { x: 1140, y: 26 },
  far: 'M0 292h90c6-14 22-20 34-12 8-16 34-18 42-2 12-10 30-6 34 8h180c10-8 24-8 32 0h250c8-20 26-24 38-14 10-18 40-20 50 0 14-12 36-8 42 12h120c10-10 26-10 36 0h252v96H0z',
  tower: 'M868 312 884 196h4l16 116M873 276h26M877 246h18M871 294l27-18M876 264l20-18M890 190h42',
  wheel: {
    x: 886,
    y: 190,
    r: 27,
    blade: 'M886 185v-20',
    angles: [...Array(12).keys()].map((i) => i * 30),
  },
  vane: 'M926 180h20l-7 10 7 10h-20zM916 298h62v18h-62z',
  mid: 'M0 318c220-20 420-14 640-4s380 8 560-8v74H0z',
  near: 'M0 350c260-22 520-10 760-4s320 2 440-8v42H0z',
  wires: 'M0 322c260-20 520-10 760-4s320 2 440-8M0 334c260-20 520-10 760-4s320 2 440-8',
  posts: [...Array(13).keys()].map((i) => ({ x: 20 + i * 98, y: i < 5 ? 304 : 308 })),
} as const;

const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Contraste WCAG entre dos colores. Las pruebas exigen 4,5 en todo par de texto y fondo. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
