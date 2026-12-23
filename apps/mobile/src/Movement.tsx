import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ZodError } from 'zod';
import { summarize } from '@estancia/assistant';
import {
  addDays,
  commandBodySchema,
  formatQuantity,
  isWholeUnit,
  todayIn,
  UNIT_LABELS,
} from '@estancia/domain';
import { useSession } from './session';
import { Button, Choice, Field, Notice, s } from './ui';

export function Movement({
  kind,
  onClose,
}: {
  kind: 'forage.receive' | 'forage.consume';
  onClose: (message?: string) => void;
}) {
  const { view, farm, enqueue } = useSession();
  const data = view.snapshot!;
  const warehouses = data.warehouses.filter((w) => w.farmId === farm?.id);
  const forages = data.items.filter((i) => i.kind === 'forage');
  const today = todayIn(farm!.timezone);
  const [itemId, setItem] = useState(forages[0]?.id ?? '');
  const [warehouseId, setWarehouse] = useState(warehouses[0]?.id ?? '');
  const [quantity, setQuantity] = useState('');
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const item = forages.find((i) => i.id === itemId);
  const line = view.stock.find((l) => l.itemId === itemId && l.warehouseId === warehouseId);
  const entry = kind === 'forage.receive';

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const command = commandBodySchema.parse({
        type: kind,
        payload: { warehouseId, itemId, quantity: quantity.replace(',', '.'), occurredOn: date },
      });
      if (item && isWholeUnit(item.unit) && Number(quantity.replace(',', '.')) % 1 !== 0)
        throw new Error(`${item.name} se cuenta en unidades enteras`);
      await enqueue(command, summarize(command, data));
      onClose('Guardado en el teléfono. Se registra cuando el servidor lo confirma.');
    } catch (e) {
      setError(
        e instanceof ZodError ? (e.issues[0]?.message ?? 'Revisá los datos') : (e as Error).message,
      );
      setBusy(false);
    }
  };
  return (
    <ScrollView
      contentContainerStyle={{ padding: 20, gap: 20 }}
      keyboardShouldPersistTaps="handled"
    >
      <Text role="heading" style={s.title}>
        {entry ? 'Entrada de forraje' : 'Salida de forraje'}
      </Text>
      <Choice label="Forraje" options={forages} value={itemId} onChange={setItem} />
      <Choice label="Depósito" options={warehouses} value={warehouseId} onChange={setWarehouse} />
      {!entry && item && (
        <Text style={s.soft}>
          Hay {formatQuantity((line?.confirmed ?? 0) + (line?.pending ?? 0), item.unit)}, contando
          lo pendiente.
        </Text>
      )}
      <Field
        label={`Cantidad${item ? ` (${UNIT_LABELS[item.unit].many})` : ''}`}
        value={quantity}
        onChangeText={setQuantity}
        inputMode="decimal"
        autoFocus
      />
      <Choice
        label="Fecha"
        value={date}
        onChange={setDate}
        options={[
          { id: today, name: 'Hoy' },
          { id: addDays(today, -1), name: 'Ayer' },
          { id: addDays(today, -2), name: 'Anteayer' },
        ]}
      />
      {error && <Notice tone="error">{error}</Notice>}
      <View style={{ gap: 10 }}>
        <Button
          primary
          disabled={busy}
          title={entry ? 'Guardar entrada' : 'Guardar salida'}
          onPress={() => void save()}
        />
        <Button title="Cancelar" onPress={() => onClose()} />
      </View>
    </ScrollView>
  );
}
