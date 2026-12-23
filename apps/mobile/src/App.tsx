import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { can, formatQuantity, ROLE_LABELS } from '@estancia/domain';
import { Assistant } from './Assistant';
import { Movement } from './Movement';
import { SessionProvider, useSession } from './session';
import { Button, Choice, color, Field, Notice, s } from './ui';

function SignIn() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = () => {
    setBusy(true);
    setError(null);
    signIn(email.trim())
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <View style={{ padding: 24, gap: 18 }}>
      <Text style={[s.heading, { color: color.field }]}>EstancIA</Text>
      <Text role="heading" style={s.title}>
        Ingresar
      </Text>
      <Notice tone="warn">
        Ambiente de desarrollo: se ingresa solo con el correo. La primera vez hace falta señal.
      </Notice>
      <Field
        label="Correo"
        value={email}
        onChangeText={setEmail}
        inputMode="email"
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={submit}
      />
      {error && <Notice tone="error">{error}</Notice>}
      <Button
        primary
        title={busy ? 'Ingresando…' : 'Ingresar'}
        disabled={busy || !email.trim()}
        onPress={submit}
      />
    </View>
  );
}

function SyncStatus() {
  const { status, view } = useSession();
  const waiting = view.queue.filter((q) => q.status === 'pending').length;
  const rejected = view.queue.filter((q) => q.status === 'rejected').length;
  if (status === 'signed_out')
    return (
      <Notice tone="warn">
        Tu sesión venció. Ingresá de nuevo desde Más; lo que cargaste sigue guardado.
      </Notice>
    );
  if (status === 'no_access')
    return (
      <Notice tone="error">
        Ya no tenés acceso a esta organización. Sus datos se borraron del teléfono.
      </Notice>
    );
  if (rejected)
    return (
      <Notice tone="error">
        {rejected === 1 ? 'Una carga fue rechazada' : `${rejected} cargas fueron rechazadas`}.
        Revisalas en Pendientes.
      </Notice>
    );
  if (status === 'offline')
    return (
      <Notice tone="warn">{`Sin conexión. ${waiting ? `${waiting} ${waiting === 1 ? 'carga espera' : 'cargas esperan'} para enviarse.` : 'Podés seguir cargando.'}`}</Notice>
    );
  return null;
}

function Home({
  onMove,
  message,
}: {
  onMove: (k: 'forage.receive' | 'forage.consume') => void;
  message: string | null;
}) {
  const { view, farm, status } = useSession();
  const data = view.snapshot;
  if (!data)
    return status === 'syncing' ? (
      <Text style={s.body}>Bajando los datos del campo…</Text>
    ) : (
      <Notice>Todavía no hay datos en este teléfono. Hace falta señal la primera vez.</Notice>
    );
  if (!farm) return <Notice>No tenés campos activos. Se agregan desde la web.</Notice>;
  const warehouses = data.warehouses.filter((w) => w.farmId === farm.id);
  const ready = warehouses.length > 0 && data.items.some((i) => i.kind === 'forage');
  const lines = view.stock.filter((l) => warehouses.some((w) => w.id === l.warehouseId));
  return (
    <>
      <Text role="heading" style={s.title}>
        {farm.name}
      </Text>
      {message && <Notice tone="good">{message}</Notice>}
      {ready ? (
        <View style={{ gap: 10 }}>
          {can(data.role, 'stock.receive') && (
            <Button primary title="Entrada de rollos" onPress={() => onMove('forage.receive')} />
          )}
          {can(data.role, 'stock.consume') && (
            <Button title="Salida de rollos" onPress={() => onMove('forage.consume')} />
          )}
        </View>
      ) : (
        <Notice>
          Falta un depósito o un forraje en el catálogo. Se agregan desde la web, en Inventario.
        </Notice>
      )}
      {can(data.role, 'stock.read') && (
        <View>
          <Text role="heading" style={s.heading}>
            Forraje disponible
          </Text>
          {lines.length === 0 && (
            <Text style={[s.body, { paddingVertical: 12 }]}>Todavía no hay movimientos.</Text>
          )}
          {lines.map((l) => {
            const item = data.items.find((i) => i.id === l.itemId)!;
            return (
              <View
                key={l.warehouseId + l.itemId}
                style={{
                  paddingVertical: 14,
                  borderBottomWidth: 1,
                  borderColor: color.line,
                  flexDirection: 'row',
                  gap: 12,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>{item.name}</Text>
                  <Text style={s.soft}>{warehouses.find((w) => w.id === l.warehouseId)!.name}</Text>
                  {l.pending !== 0 && (
                    <Text style={[s.soft, { color: color.earth }]}>
                      {l.pending > 0 ? '+' : '−'}
                      {formatQuantity(Math.abs(l.pending), item.unit)} sin confirmar
                    </Text>
                  )}
                </View>
                <Text style={{ fontSize: 24, fontWeight: '700', color: color.ink }}>
                  {formatQuantity(l.confirmed, item.unit)}
                </Text>
              </View>
            );
          })}
        </View>
      )}
    </>
  );
}

function Pending() {
  const { view, retry, discard, sync, status } = useSession();
  const list = view.queue.filter((q) => q.status !== 'accepted');
  return (
    <>
      <Text role="heading" style={s.title}>
        Pendientes
      </Text>
      {list.length === 0 && (
        <Text style={s.body}>Todo lo que cargaste ya está registrado en el servidor.</Text>
      )}
      {list.map((q) => (
        <View
          key={q.commandId}
          style={{ gap: 8, paddingVertical: 12, borderTopWidth: 1, borderColor: color.line }}
        >
          <Text style={s.body}>{q.summary}</Text>
          {q.status === 'rejected' ? (
            <>
              <Notice tone="error">{`No se registró. ${q.problem ?? ''}`}</Notice>
              <View style={s.row}>
                <Button title="Reintentar" onPress={() => void retry(q.commandId)} />
                <Button title="Descartar" onPress={() => void discard(q.commandId)} />
              </View>
            </>
          ) : (
            <Text style={s.soft}>Guardado en el teléfono, falta enviarlo.</Text>
          )}
        </View>
      ))}
      <Button
        title={status === 'syncing' ? 'Sincronizando…' : 'Sincronizar ahora'}
        disabled={status === 'syncing'}
        onPress={() => void sync()}
      />
    </>
  );
}

function More({ onSignIn }: { onSignIn: () => void }) {
  const { saved, view, farm, choose, signOut } = useSession();
  const [asking, setAsking] = useState(false);
  const waiting = view.queue.filter((q) => q.status !== 'accepted').length;
  return (
    <>
      <Text role="heading" style={s.title}>
        Más
      </Text>
      <Text style={s.body}>
        {saved!.me.email}
        {view.snapshot ? `, ${ROLE_LABELS[view.snapshot.role]}` : ''}
      </Text>
      {view.snapshot && farm && (
        <Choice
          label="Campo"
          value={farm.id}
          options={view.snapshot.farms.filter((f) => f.status === 'active')}
          onChange={(farmId) => void choose({ farmId })}
        />
      )}
      {saved!.me.organizations.length > 1 && (
        <Choice
          label="Organización"
          value={saved!.orgId ?? ''}
          options={saved!.me.organizations}
          onChange={(orgId) => void choose({ orgId })}
        />
      )}
      <Button title="Volver a ingresar" onPress={onSignIn} />
      {asking && waiting > 0 && (
        <Notice tone="error">{`Hay ${waiting} ${waiting === 1 ? 'carga' : 'cargas'} sin registrar. Si salís, se pierden.`}</Notice>
      )}
      <Button
        title={asking && waiting > 0 ? 'Salir y perder lo pendiente' : 'Salir'}
        onPress={() => (waiting > 0 && !asking ? setAsking(true) : void signOut())}
      />
    </>
  );
}

const TABS = ['Inicio', 'Asistente', 'Pendientes', 'Más'] as const;
type Tab = (typeof TABS)[number];

function Main() {
  const session = useSession();
  const [tab, setTab] = useState<Tab>('Inicio');
  const [moving, setMoving] = useState<'forage.receive' | 'forage.consume' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  if (session.phase === 'loading') return <Text style={[s.body, { padding: 24 }]}>Abriendo…</Text>;
  if (session.phase === 'broken')
    return (
      <View style={{ padding: 24 }}>
        <Notice tone="error">{session.problem}</Notice>
      </View>
    );
  if (session.phase === 'signed_out' || !session.saved) return <SignIn />;
  if (again)
    return (
      <>
        <SignIn />
        <View style={{ paddingHorizontal: 24 }}>
          <Button title="Volver" onPress={() => setAgain(false)} />
        </View>
      </>
    );
  const { me, orgId } = session.saved;
  if (!orgId)
    return (
      <View style={{ padding: 24, gap: 18 }}>
        <Text role="heading" style={s.title}>
          ¿Con cuál trabajás hoy?
        </Text>
        {me.organizations.length === 0 && (
          <Notice>Todavía no tenés organización. Creala desde la web y volvé a ingresar.</Notice>
        )}
        {me.organizations.map((o) => (
          <Button key={o.id} title={o.name} onPress={() => void session.choose({ orgId: o.id })} />
        ))}
        <Button title="Salir" onPress={() => void session.signOut()} />
      </View>
    );
  const count = session.view.queue.filter((q) => q.status !== 'accepted').length;
  return (
    <View style={{ flex: 1 }}>
      {moving && session.view.snapshot ? (
        <Movement
          kind={moving}
          onClose={(m) => {
            setMoving(null);
            setMessage(m ?? null);
          }}
        />
      ) : tab === 'Asistente' && session.view.snapshot ? (
        <Assistant key={session.farm?.id} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 20, gap: 20 }}>
          <SyncStatus />
          {tab === 'Pendientes' ? (
            <Pending />
          ) : tab === 'Más' ? (
            <More onSignIn={() => setAgain(true)} />
          ) : (
            <Home onMove={setMoving} message={message} />
          )}
        </ScrollView>
      )}
      {!moving && (
        <View
          role="tablist"
          style={{
            flexDirection: 'row',
            borderTopWidth: 1,
            borderColor: color.line,
            backgroundColor: color.surface,
          }}
        >
          {TABS.map((t) => (
            <Pressable
              key={t}
              role="tab"
              aria-selected={tab === t}
              onPress={() => {
                setTab(t);
                setMessage(null);
              }}
              style={{
                flex: 1,
                minHeight: 62,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: t === 'Asistente' ? color.field : undefined,
                borderTopWidth: 3,
                borderColor: tab === t ? color.field : 'transparent',
              }}
            >
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: '600',
                  color: t === 'Asistente' ? '#fff' : tab === t ? color.field : color.soft,
                }}
              >
                {t}
                {t === 'Pendientes' && count ? ` (${count})` : ''}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

export function App() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <SafeAreaView style={{ flex: 1, backgroundColor: color.paper }}>
          <StatusBar style="dark" />
          <Main />
        </SafeAreaView>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
