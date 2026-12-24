import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { color as light, landscape as l, mark, sky, skyAt } from '@estancia/design';
import { color } from './ui';

export const Mark = ({ size = 34 }: { size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 32 32">
    <Path d={mark.tag} fill={color.tag} />
    <Circle cx={mark.hole.x} cy={mark.hole.y} r={mark.hole.r} fill={light.brand} />
    <Path
      d={mark.letter}
      fill="none"
      stroke={light.brand}
      strokeWidth={3.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

/** El mismo horizonte que la web, con la luz de la hora del teléfono. */
export function Horizon() {
  const now = skyAt(new Date().getHours());
  const s = sky[now];
  const high = now === 'day' || now === 'night';
  const sun = high ? l.sunNarrow : { x: l.sun.x, y: l.sun.y[now] };
  return (
    <Svg
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      width="100%"
      height="100%"
      viewBox={`0 0 ${l.width} ${l.height}`}
      preserveAspectRatio="xMaxYMax slice"
    >
      <Defs>
        <LinearGradient id="cielo" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={s.sky[0]} />
          <Stop offset="0.5" stopColor={s.sky[1]} />
          <Stop offset="0.82" stopColor={s.sky[2]} />
        </LinearGradient>
      </Defs>
      <Rect width={l.width} height={l.height} fill="url(#cielo)" />
      <Circle cx={sun.x} cy={sun.y} r={l.sun.halo} fill={s.sun} opacity={0.14} />
      <Circle cx={sun.x} cy={sun.y} r={l.sun.r} fill={s.sun} />
      <Path fill={s.far} d={l.far} />
      <G stroke={s.near} strokeWidth={3} fill="none">
        <Path d={l.tower} />
        <Circle cx={l.wheel.x} cy={l.wheel.y} r={l.wheel.r} />
        {l.wheel.angles.map((a) => (
          <Path
            key={a}
            d={l.wheel.blade}
            strokeWidth={5.5}
            transform={`rotate(${a} ${l.wheel.x} ${l.wheel.y})`}
          />
        ))}
      </G>
      <Path d={l.vane} fill={s.near} />
      <Path fill={s.mid} d={l.mid} />
      <Path fill={s.near} d={l.near} />
      <Path stroke={s.near} strokeWidth={1.5} fill="none" opacity={0.85} d={l.wires} />
      {l.posts.map((p) => (
        <Rect key={p.x} x={p.x} y={p.y} width={5} height={44} fill={s.near} />
      ))}
    </Svg>
  );
}
