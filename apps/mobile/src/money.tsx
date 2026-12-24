import { Text, View } from 'react-native';
import {
  compareQuotes,
  formatDate,
  formatMoney,
  formatQuantity,
  inPlay,
  isPaid,
  owed,
  pendingOf,
  quotePrice,
  quoteTerms,
  relativeDay,
  UNIT_LABELS,
  monthName,
  negate,
  toCents,
  vatPosition,
  type Bill,
} from '@estancia/domain';
import { fromQuotePreset } from '@estancia/forms';
import { useFarm, type Act } from './screens';
import { Button, Heading, Notice, s, Tag, Title } from './ui';

/** Pedidos por llegar: lo que se necesita en el galpón. */
export function OrdersScreen({ act }: { act: Act }) {
  const { data, farm, allowed, today } = useFarm();
  if (!allowed('stock.read')) return <Notice>Tu rol no incluye las compras.</Notice>;
  const open = data.orders.filter((o) => o.farmId === farm.id && o.status === 'open');
  const quotes = compareQuotes(
    (data.quotes ?? []).filter((q) => q.farmId === farm.id),
    today,
  )
    .map((g) => ({ ...g, offers: g.offers.filter((o) => !o.expired) }))
    .filter((g) => g.offers.length > 0);
  const name = (id: string) => data.partners.find((p) => p.id === id)?.name ?? '';
  return (
    <>
      <Title>Pedidos</Title>
      {allowed('purchase.write') &&
        (data.partners.length === 0 ? (
          <Button primary title="Agregar proveedor" onPress={() => act('partner')} />
        ) : (
          <View style={s.row}>
            <Button primary title="Cargar pedido" onPress={() => act('order')} />
            <Button title="Cargar cotización" onPress={() => act('quote')} />
          </View>
        ))}
      {open.length === 0 && (
        <Text style={s.body}>
          No hay nada por llegar. Podés decirle al asistente «pedimos 100 rollos de alfalfa».
        </Text>
      )}
      {open.map((o) => (
        <View key={o.id} style={[s.line, { gap: 8 }]}>
          <Text style={s.label}>{name(o.partnerId)}</Text>
          <Text style={s.soft}>
            {`Pedido el ${formatDate(o.orderedOn)}${o.expectedOn ? `, llega ${relativeDay(o.expectedOn, today)}` : ''}`}
          </Text>
          {o.expectedOn && o.expectedOn < today && (
            <View style={s.row}>
              <Tag tone="error">Entrega atrasada</Tag>
            </View>
          )}
          {o.lines
            .filter((l) => pendingOf(l) !== '0')
            .map((l) => {
              const item = data.items.find((i) => i.id === l.itemId);
              return (
                item && (
                  <View key={l.id} style={s.between}>
                    <Text style={[s.body, { flex: 1 }]}>
                      {`Faltan ${formatQuantity(pendingOf(l), item.unit)} de ${item.name}`}
                    </Text>
                    {allowed('stock.receive') && (
                      <Button
                        plain
                        title="Recibir"
                        onPress={() => act('orderReceive', { line: l.id })}
                      />
                    )}
                  </View>
                )
              );
            })}
        </View>
      ))}
      {quotes.length > 0 && (
        <View style={{ gap: 4 }}>
          <Heading>Cotizaciones</Heading>
          <Text style={s.soft}>
            Sin IVA. Pesos y dólares no se comparan entre sí, y no se suma un flete que falta.
          </Text>
        </View>
      )}
      {quotes.map((g) => {
        const item = data.items.find((i) => i.id === g.itemId);
        return (
          item && (
            <View key={g.itemId} style={[s.line, { gap: 12 }]}>
              <Text style={s.label}>{item.name}</Text>
              {g.offers.map((o) => (
                <View key={o.id} style={{ gap: 4 }}>
                  <Text style={s.body}>
                    {`${name(o.partnerId)}: ${quotePrice(o)} cada ${UNIT_LABELS[item.unit].one}`}
                  </Text>
                  <Text style={s.soft}>{quoteTerms(o).join(', ')}</Text>
                  {(o.lowest || o.ordered) && (
                    <View style={s.row}>
                      {o.lowest && <Tag tone="good">Precio más bajo</Tag>}
                      {o.ordered && <Tag>Ya pedido</Tag>}
                    </View>
                  )}
                  {allowed('purchase.write') && (
                    <View style={[s.row, { marginLeft: -8 }]}>
                      <Button
                        plain
                        title="Hacer el pedido"
                        onPress={() => act('order', fromQuotePreset(o))}
                      />
                    </View>
                  )}
                </View>
              ))}
            </View>
          )
        );
      })}
    </>
  );
}

/** Saldos, vencimientos y gastos. Los reportes y las facturas con pedido están en la web. */
export function MoneyScreen({ act }: { act: Act }) {
  const { data, allowed, today } = useFarm();
  const { finance } = data;
  if (!finance) return <Notice>Las finanzas las ve quien administra toda la organización.</Notice>;
  const write = allowed('finance.write');
  const due = finance.bills
    .filter((b) => !isPaid(b))
    .sort((a, b) => (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999'));
  const cheques = finance.cheques.filter(inPlay);
  const month = today.slice(0, 7);
  const vat = vatPosition(finance.vat, month, month, finance.taxes);
  const row = (b: Bill) => (
    <View key={b.id} style={[s.line, { gap: 6 }]}>
      <Text style={s.label}>{data.partners.find((p) => p.id === b.partnerId)?.name ?? ''}</Text>
      <Text style={s.body}>
        {`${formatMoney(owed(b), b.currency)} ${b.direction === 'sale' ? 'por cobrar' : 'por pagar'}`}
      </Text>
      {b.dueOn && (
        <View style={s.row}>
          <Tag tone={b.dueOn < today ? 'error' : 'plain'}>
            {`${b.dueOn < today ? 'Venció' : 'Vence'} ${relativeDay(b.dueOn, today)}`}
          </Tag>
        </View>
      )}
      {write && (
        <View style={[s.row, { marginLeft: -8 }]}>
          <Button
            plain
            title={b.direction === 'sale' ? 'Registrar cobro' : 'Registrar pago'}
            onPress={() => act('payment', { direction: b.direction, bill: b.id })}
          />
        </View>
      )}
    </View>
  );
  return (
    <>
      <Title>Finanzas</Title>
      {write &&
        (finance.accounts.length > 0 ? (
          <Button primary title="Registrar gasto" onPress={() => act('expense')} />
        ) : (
          <Button primary title="Agregar caja o banco" onPress={() => act('accountOpen')} />
        ))}
      {finance.accounts.length > 0 && (
        <View>
          <Heading>Cajas y bancos</Heading>
          {finance.accounts.map((a) => (
            <View key={a.id} style={[s.line, s.between]}>
              <Text style={[s.body, { flex: 1 }]}>{a.name}</Text>
              <Text style={s.label}>{formatMoney(a.balance, a.currency)}</Text>
            </View>
          ))}
        </View>
      )}
      <View>
        <Heading>Por pagar y por cobrar</Heading>
        {due.length === 0 && <Text style={s.body}>No hay facturas pendientes.</Text>}
        {due.map(row)}
      </View>
      <View>
        <Heading>{`IVA de ${monthName(month)}`}</Heading>
        {vat.length === 0 && <Text style={s.body}>Sin facturas este mes.</Text>}
        {vat.map((x) => {
          const back = toCents(x.balance) < 0n;
          return (
            <View key={x.companyId + x.currency} style={[s.line, { gap: 4 }]}>
              <Text style={s.label}>
                {`${formatMoney(back ? negate(x.balance) : x.balance, x.currency)} ${back ? 'a favor' : 'a pagar'}`}
              </Text>
              <Text style={s.soft}>
                {`${x.company}: ventas ${formatMoney(x.debit, x.currency)}, compras ${formatMoney(x.credit, x.currency)}`}
              </Text>
              {toCents(x.prepaid) !== 0n && (
                <Text style={s.soft}>
                  {`A cuenta, ${formatMoney(x.prepaid, x.currency)} de percepciones y retenciones de IVA: ${toCents(x.net) < 0n ? `queda ${formatMoney(negate(x.net), x.currency)} a favor` : `queda ${formatMoney(x.net, x.currency)} a pagar`}`}
                </Text>
              )}
            </View>
          );
        })}
        <Text style={s.soft}>
          Según las facturas cargadas. No es la declaración: faltan saldos anteriores.
        </Text>
      </View>
      {cheques.length > 0 && (
        <View>
          <Heading>Cheques</Heading>
          {cheques.map((c) => {
            const own = c.kind === 'own';
            return (
              <View key={c.id} style={[s.line, { gap: 6 }]}>
                <Text style={s.label}>
                  {`${own ? 'A' : 'De'} ${data.partners.find((p) => p.id === c.partnerId)?.name ?? ''}`}
                </Text>
                <Text style={s.body}>
                  {`${formatMoney(c.amount, c.currency)}, N.º ${c.number} de ${c.bank}`}
                </Text>
                <View style={s.row}>
                  <Tag tone={c.dueOn < today ? 'error' : 'plain'}>
                    {`${own ? 'Se debita' : 'Se deposita'} ${relativeDay(c.dueOn, today)}`}
                  </Tag>
                </View>
                {write && (
                  <View style={[s.row, { marginLeft: -8 }]}>
                    {c.dueOn <= today && (
                      <Button
                        plain
                        title={own ? 'Se debitó' : 'Se depositó'}
                        onPress={() =>
                          act('cheque', { cheque: c.id, to: own ? 'cleared' : 'deposited' })
                        }
                      />
                    )}
                    <Button
                      plain
                      title="Lo rechazaron"
                      onPress={() => act('cheque', { cheque: c.id, to: 'rejected' })}
                    />
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
      {finance.credits.length > 0 && (
        <View>
          <Heading>Anticipos y saldos a favor</Heading>
          {finance.credits.map((c) => (
            <View key={c.id} style={[s.line, { gap: 4 }]}>
              <Text style={s.label}>
                {data.partners.find((p) => p.id === c.partnerId)?.name ?? ''}
              </Text>
              <Text style={s.body}>
                {`${formatMoney(c.left, c.currency)} ${c.direction === 'purchase' ? 'a favor nuestro' : 'a favor del cliente'}`}
              </Text>
            </View>
          ))}
        </View>
      )}
      {write && data.partners.length > 0 && (
        <Button
          title="Pagar un anticipo"
          onPress={() => act('advance', { direction: 'purchase' })}
        />
      )}
      {write && finance.bills.length > 0 && (
        <Button title="Cargar nota de crédito" onPress={() => act('billCredit')} />
      )}
      {write && finance.accounts.length > 0 && (
        <Button title="Conciliar con el extracto" onPress={() => act('reconcile')} />
      )}
      {write && data.partners.length > 0 && (
        <Button
          title="Cargar factura de compra"
          onPress={() => act('bill', { direction: 'purchase' })}
        />
      )}
      <Text style={s.soft}>
        Según lo cargado. No se conecta con bancos ni con ARCA. El libro diario está en la web.
      </Text>
    </>
  );
}
