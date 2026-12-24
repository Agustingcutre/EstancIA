import { useState, type ReactNode } from 'react';
import {
  Appearance,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import * as design from '@estancia/design';
import { radius, tap } from '@estancia/design';

/** El tema del teléfono, leído al abrir: si se cambia, la app lo toma la próxima vez. */
export const isDark = Appearance.getColorScheme() === 'dark';
export const { color, area } = isDark ? design.dark : design;
/** En el teléfono cada peso de Archivo es una familia aparte. */
export const font = {
  regular: 'Archivo_400Regular',
  medium: 'Archivo_500Medium',
  semi: 'Archivo_600SemiBold',
  bold: 'Archivo_700Bold',
} as const;

export const s = StyleSheet.create({
  title: {
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.6,
    fontFamily: font.bold,
    color: color.ink,
  },
  heading: {
    fontSize: 21,
    lineHeight: 27,
    letterSpacing: -0.3,
    fontFamily: font.bold,
    color: color.ink,
  },
  body: { fontSize: 17, lineHeight: 25, fontFamily: font.regular, color: color.ink },
  soft: { fontSize: 15, lineHeight: 21, fontFamily: font.regular, color: color.inkSoft },
  label: { fontSize: 17, lineHeight: 23, fontFamily: font.semi, color: color.ink },
  figure: {
    fontSize: 48,
    lineHeight: 52,
    letterSpacing: -1.6,
    fontFamily: font.bold,
    color: color.ink,
    fontVariant: ['tabular-nums'],
  },
  input: {
    minHeight: tap + 4,
    borderWidth: 1,
    borderColor: color.lineStrong,
    borderRadius: radius.control,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 18,
    fontFamily: font.regular,
    color: color.ink,
    backgroundColor: color.surface,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  between: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  line: { borderBottomWidth: 1, borderColor: color.line, paddingVertical: 14 },
  button: {
    minHeight: tap + 4,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: color.lineStrong,
    paddingHorizontal: 18,
    paddingVertical: 11,
    justifyContent: 'center',
    backgroundColor: color.surface,
  },
  buttonText: { fontSize: 17, fontFamily: font.semi, color: color.ink, textAlign: 'center' },
  notice: { padding: 14, borderRadius: radius.control, backgroundColor: color.sunken },
});

export const Title = ({ children }: { children: ReactNode }) => (
  <Text role="heading" aria-level={1} style={s.title}>
    {children}
  </Text>
);
export const Heading = ({ children }: { children: ReactNode }) => (
  <Text role="heading" aria-level={2} style={s.heading}>
    {children}
  </Text>
);

export function Button({
  title,
  label,
  onPress,
  primary,
  plain,
  disabled,
  selected,
}: {
  title: string;
  /** Para el lector de pantalla, cuando el texto solo no alcanza. */
  label?: string;
  onPress: () => void;
  primary?: boolean;
  /** Acción secundaria, sin caja. */
  plain?: boolean;
  disabled?: boolean;
  selected?: boolean;
}) {
  const filled = primary || selected;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled: Boolean(disabled), selected: Boolean(selected) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        plain && {
          borderColor: 'transparent',
          backgroundColor: 'transparent',
          paddingHorizontal: 8,
        },
        filled && { backgroundColor: color.brand, borderColor: color.brand },
        (pressed || disabled) && { opacity: 0.55 },
      ]}
    >
      <Text
        style={[s.buttonText, plain && { color: color.brand }, filled && { color: color.onBrand }]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string | undefined } & TextInputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={color.inkSoft}
        {...input}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          s.input,
          focused && { borderColor: color.brand, borderWidth: 2, paddingHorizontal: 13 },
        ]}
      />
      {hint && <Text style={s.soft}>{hint}</Text>}
    </View>
  );
}

const TONES = {
  plain: [color.sunken, color.ink],
  good: [color.goodTint, color.good],
  warn: [color.warnTint, color.warn],
  error: [color.dangerTint, color.danger],
} as const;
type Tone = keyof typeof TONES;
export function Notice({ tone = 'plain', children }: { tone?: Tone; children: ReactNode }) {
  const [backgroundColor, text] = TONES[tone];
  return (
    <View
      style={[s.notice, { backgroundColor }]}
      accessibilityLiveRegion="polite"
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <Text style={[s.body, { color: text }]}>{children}</Text>
    </View>
  );
}
export function Tag({ tone = 'plain', children }: { tone?: Tone; children: string }) {
  const [backgroundColor, text] = TONES[tone];
  return (
    <Text
      style={{
        backgroundColor,
        color: text,
        fontFamily: font.semi,
        fontSize: 13,
        lineHeight: 18,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 5,
        overflow: 'hidden',
      }}
    >
      {children}
    </Text>
  );
}

export function Choice({
  label,
  options,
  value,
  onChange,
  hint,
}: {
  label: string;
  options: readonly { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
  hint?: string | undefined;
}) {
  return (
    <View style={{ gap: 6 }} role="group" aria-label={label}>
      <Text style={s.label}>{label}</Text>
      <View style={[s.row, { gap: 8 }]}>
        {options.map((o) => (
          <Button
            key={o.id}
            title={o.name}
            selected={o.id === value}
            onPress={() => onChange(o.id)}
          />
        ))}
      </View>
      {hint && <Text style={s.soft}>{hint}</Text>}
    </View>
  );
}
