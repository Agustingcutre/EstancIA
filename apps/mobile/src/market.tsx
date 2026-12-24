import { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import {
  DEAL_LABELS,
  formatDate,
  LISTING_STATUS_LABELS,
  listingPlace,
  listingTitle,
  MARKET_LIMITS,
  priceText,
  toAnswer,
  type Listing,
} from '@estancia/domain';
import { fromDeal, offerPreset } from '@estancia/forms';
import { useFarm, type Act } from './screens';
import { useSession } from './session';
import { Button, Heading, Notice, s, Tag, Title } from './ui';

/** Lo que espera respuesta primero; buscar lo de otros necesita señal. */
export function MarketScreen({ act }: { act: Act }) {
  const { api, saved } = useSession();
  const { data, allowed } = useFarm();
  const [found, setFound] = useState<Listing[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const m = data.market;
  const joined = Boolean(m?.profile);
  const orgId = saved!.orgId!;
  useEffect(() => {
    if (!joined) return;
    let live = true;
    api.market(orgId, {}).then(
      (list) => {
        if (!live) return;
        setFound(list);
        setProblem(null);
      },
      () => live && setProblem('Buscar en el mercado necesita señal.'),
    );
    return () => {
      live = false;
    };
  }, [api, orgId, joined, data.revision]);
  if (!m)
    return (
      <Notice>
        El mercado compromete a toda la organización: lo usa quien tiene acceso a todos los campos.
      </Notice>
    );
  const write = allowed('sale.write');
  if (!m.profile)
    return (
      <>
        <Title>Mercado</Title>
        <Text style={s.body}>
          Para entrar, contá cómo querés que te vean: nombre, zona y teléfono. Tu campo y tu stock
          no se muestran a nadie.
        </Text>
        {write && (
          <Button primary title="Completar mis datos" onPress={() => act('marketProfile')} />
        )}
        <Notice>{MARKET_LIMITS}</Notice>
      </>
    );
  const waiting = toAnswer(m);
  const mine = m.listings.filter((l) => l.mine && l.status !== 'closed');
  const deals = m.deals.filter(
    (d) => d.status !== 'cancelled' && !(d.status === 'done' && d.reviewed),
  );
  return (
    <>
      <Title>Mercado</Title>
      {write && <Button primary title="Publicar" onPress={() => act('marketPublish')} />}
      {waiting.length > 0 && <Heading>Esperan tu respuesta</Heading>}
      {waiting.map((o) => {
        const l = m.listings.find((x) => x.id === o.listingId)!;
        const who = l.mine ? o.bidder : l.owner;
        return (
          <View key={o.id} style={[s.line, { gap: 6 }]}>
            <Text style={s.label}>{who.name}</Text>
            <Text style={s.body}>{priceText(o)}</Text>
            <Text style={s.soft}>{`${listingTitle(l)}. ${priceText(l)}`}</Text>
            {o.message && <Text style={s.soft}>{`«${o.message}»`}</Text>}
            {write && (
              <View style={s.row}>
                <Button
                  title="Aceptar"
                  label={`Aceptar la oferta de ${who.name}`}
                  onPress={() => act('marketAnswer', { offer: o.id, answer: 'accept' })}
                />
                <Button
                  plain
                  title="Contraofertar"
                  onPress={() =>
                    act('marketOffer', offerPreset(l, l.mine ? o.bidder.id : undefined))
                  }
                />
                <Button
                  plain
                  title="Rechazar"
                  onPress={() => act('marketAnswer', { offer: o.id, answer: 'reject' })}
                />
              </View>
            )}
          </View>
        );
      })}
      {deals.length > 0 && <Heading>Acuerdos</Heading>}
      {deals.map((d) => {
        const l = m.listings.find((x) => x.id === d.listingId);
        const o = m.offers.find((x) => x.id === d.offerId);
        const next = fromDeal(d, data);
        return (
          <View key={d.id} style={[s.line, { gap: 6 }]}>
            <Text style={s.label}>{d.other.name}</Text>
            {l && o && <Text style={s.body}>{`${listingTitle(l)}. ${priceText(o)}`}</Text>}
            {d.reason && <Text style={s.soft}>{`«${d.reason}»`}</Text>}
            <View style={s.row}>
              <Tag tone={d.status === 'disputed' ? 'error' : 'plain'}>{DEAL_LABELS[d.status]}</Tag>
            </View>
            <View style={s.row}>
              {d.phone && (
                <Button
                  title="Llamar"
                  label={`Llamar a ${d.other.name}`}
                  onPress={() => void Linking.openURL(`tel:${d.phone!.replace(/[^\d+]/g, '')}`)}
                />
              )}
              {write && d.status === 'agreed' && !d.iConfirmed && (
                <Button
                  title="Se cumplió"
                  onPress={() => act('marketDeal', { deal: d.id, action: 'done' })}
                />
              )}
              {write && d.status === 'agreed' && next && (
                <Button plain title={next.label} onPress={() => act(next.action, next.preset)} />
              )}
              {write && d.status === 'done' && (
                <Button title="Calificar" onPress={() => act('marketReview', { deal: d.id })} />
              )}
            </View>
          </View>
        );
      })}
      {mine.length > 0 && <Heading>Lo que publiqué</Heading>}
      {mine.map((l) => (
        <View key={l.id} style={[s.line, { gap: 6 }]}>
          <Text style={s.label}>{listingTitle(l)}</Text>
          <Text style={s.body}>{priceText(l)}</Text>
          <Text style={s.soft}>{`${listingPlace(l)} · hasta el ${formatDate(l.until)}`}</Text>
          <View style={s.row}>
            <Tag>{LISTING_STATUS_LABELS[l.status]}</Tag>
            {write && l.status === 'open' && (
              <Button plain title="Cerrar" onPress={() => act('marketClose', { listing: l.id })} />
            )}
          </View>
        </View>
      ))}
      <Heading>Lo que publican otros</Heading>
      {problem && !found && <Notice tone="warn">{problem}</Notice>}
      {found?.length === 0 && <Text style={s.body}>Todavía no hay publicaciones.</Text>}
      {found?.map((l) => (
        <View key={l.id} style={[s.line, { gap: 6 }]}>
          <Text style={s.label}>{listingTitle(l)}</Text>
          <Text style={s.body}>{priceText(l)}</Text>
          <Text style={s.soft}>{`${listingPlace(l)} · ${l.owner.name}`}</Text>
          {write && (
            <View style={s.row}>
              <Button
                title="Ofertar"
                label={`Ofertar por ${listingTitle(l)}`}
                onPress={() => act('marketOffer', offerPreset(l))}
              />
              <Button
                plain
                title="Denunciar"
                onPress={() => act('marketReport', { listing: l.id })}
              />
            </View>
          )}
        </View>
      ))}
      <Notice>{MARKET_LIMITS}</Notice>
      <Text style={s.soft}>
        Reclamos, cancelaciones, camiones y tus datos se manejan desde la web.
      </Text>
    </>
  );
}
