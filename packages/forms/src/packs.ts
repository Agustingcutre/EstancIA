import {
  formatQuantity,
  packLabel,
  packPlural,
  unpack,
  UNIT_LABELS,
  type Item,
} from '@estancia/domain';
import { decimal, type Field, type Values } from './index.ts';

/**
 * La cantidad de un artículo, en su unidad o en el envase en que viene. Lo que se guarda va
 * siempre en la unidad: el envase solo ahorra la cuenta. `i` distingue los renglones de un pedido.
 */
export function quantityFields(item: Item | undefined, v: Values, field: Field, i = ''): Field[] {
  const name = `pack${i}`;
  if (!item?.packName || !item.packSize)
    return [
      { ...field, label: `${field.label}${item ? ` (${UNIT_LABELS[item.unit].many})` : ''}` },
    ];
  const packed = v[name] === 'pack';
  const said = decimal(v[field.name]);
  const total = /^\d{1,9}(\.\d{1,3})?$/.test(said) && packed && unpack(said, item.packSize);
  return [
    {
      name,
      label: 'Se cuenta en',
      type: 'select',
      half: true,
      options: [
        { value: 'unit', label: UNIT_LABELS[item.unit].many },
        { value: 'pack', label: packLabel(item)! },
      ],
    },
    {
      ...field,
      half: true,
      label: `${field.label} (${packed ? packPlural(item.packName) : UNIT_LABELS[item.unit].many})`,
      hint: total ? `Son ${formatQuantity(total, item.unit)}` : field.hint,
    },
  ];
}
export const quantityOf = (item: Item | undefined, v: Values, field = 'quantity', i = '') => {
  const said = decimal(v[field]);
  return v[`pack${i}`] === 'pack' && item?.packSize && Number(said) > 0
    ? unpack(said, item.packSize)
    : said;
};
