import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

export const color = {
  paper: '#faf8f3',
  surface: '#ffffff',
  sunken: '#f1ede3',
  ink: '#20241f',
  soft: '#565b50',
  line: '#d9d4c6',
  edge: '#8a8c7d',
  field: '#1f4633',
  fieldTint: '#e4ece3',
  earthTint: '#f7e9dc',
  earth: '#6b3514',
  danger: '#a12a1e',
  dangerTint: '#f9e6e2',
};

export const s = StyleSheet.create({
  title: { fontSize: 27, fontWeight: '700', color: color.ink },
  heading: { fontSize: 20, fontWeight: '700', color: color.ink },
  body: { fontSize: 17, lineHeight: 25, color: color.ink },
  soft: { fontSize: 15, lineHeight: 21, color: color.soft },
  label: { fontSize: 17, fontWeight: '600', color: color.ink },
  input: {
    minHeight: 52,
    borderWidth: 1.5,
    borderColor: color.edge,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 18,
    color: color.ink,
    backgroundColor: color.surface,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  button: {
    minHeight: 54,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: color.field,
    paddingHorizontal: 18,
    paddingVertical: 12,
    justifyContent: 'center',
    backgroundColor: color.surface,
  },
  buttonText: { fontSize: 17, fontWeight: '600', color: color.field, textAlign: 'center' },
  notice: { padding: 13, borderRadius: 6, backgroundColor: color.sunken },
});

export function Button({
  title,
  onPress,
  primary,
  disabled,
  selected,
}: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  selected?: boolean;
}) {
  const filled = primary || selected;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled), selected: Boolean(selected) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        filled && { backgroundColor: color.field },
        (pressed || disabled) && { opacity: 0.6 },
      ]}
    >
      <Text style={[s.buttonText, filled && { color: '#fff' }]}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, ...input }: { label: string } & TextInputProps) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} style={s.input} {...input} />
    </View>
  );
}

const TONES = {
  plain: [color.sunken, color.ink],
  good: [color.fieldTint, color.field],
  warn: [color.earthTint, color.earth],
  error: [color.dangerTint, color.danger],
} as const;
export function Notice({
  tone = 'plain',
  children,
}: {
  tone?: keyof typeof TONES;
  children: ReactNode;
}) {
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

export function Choice<T extends { id: string; name: string }>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <View style={{ gap: 6 }} role="group" aria-label={label}>
      <Text style={s.label}>{label}</Text>
      <View style={s.row}>
        {options.map((o) => (
          <Button
            key={o.id}
            title={o.name}
            selected={o.id === value}
            onPress={() => onChange(o.id)}
          />
        ))}
      </View>
    </View>
  );
}
