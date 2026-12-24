import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Archivo_400Regular } from '@expo-google-fonts/archivo/400Regular';
import { Archivo_500Medium } from '@expo-google-fonts/archivo/500Medium';
import { Archivo_600SemiBold } from '@expo-google-fonts/archivo/600SemiBold';
import { Archivo_700Bold } from '@expo-google-fonts/archivo/700Bold';
import { useFonts } from 'expo-font';
import { agenda, can, isOverdue, ROLE_LABELS, todayIn } from '@estancia/domain';
import { guide, menuOption, type Go } from '@estancia/forms';
import { AddScreen, ArticlesScreen, GuideScreen, PlaceScreen, StartProvider } from './add';
import { Assistant } from './Assistant';
import { Mark } from './brand';
import {
  ChuteScreen,
  FarmingScreen,
  GrazingScreen,
  MachineryScreen,
  RainScreen,
  StorageScreen,
} from './fieldwork';
import { CostsScreen, type CostView } from './costs';
import { SalesScreen } from './sales';
import { MarketScreen } from './market';
import { PlanScreen } from './plan';
import { VisionScreen } from './vision';
import { DocumentsScreen, ReportsScreen, type Period } from './documents';
import { MoneyScreen, OrdersScreen } from './money';
import { Form } from './Form';
import { Icon } from './icons';
import { Calendar, Health, Livestock, TaskDetail, Today, type Act } from './screens';
import { SessionProvider, useSession } from './session';
import { isDark, Button, Choice, color, Field, font, Heading, Notice, s, Title } from './ui';
import { canDownload, canListen, downloadOffline, offlineLocale } from './voice';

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
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <Mark />
        <Text style={s.heading}>EstancIA</Text>
      </View>
      <Title>Ingresar</Title>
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
        Revisalas en Más, Pendientes.
      </Notice>
    );
  if (status === 'offline')
    return (
      <Notice tone="warn">{`Sin conexión. ${waiting ? `${waiting} ${waiting === 1 ? 'carga espera' : 'cargas esperan'} para enviarse.` : 'Podés seguir cargando.'}`}</Notice>
    );
  return null;
}

function Pending() {
  const { view, retry, discard, sync, status } = useSession();
  const list = view.queue.filter((q) => q.status !== 'accepted');
  return (
    <>
      <Title>Pendientes</Title>
      {list.length === 0 && (
        <Text style={s.body}>Todo lo que cargaste ya está registrado en el servidor.</Text>
      )}
      {list.map((q) => (
        <View
          key={q.commandId}
          style={{ gap: 8, paddingVertical: 12, borderBottomWidth: 1, borderColor: color.line }}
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

/** Dictar sin señal depende de un idioma instalado en el teléfono. Se dice cómo está. */
function VoiceStatus() {
  const [locale, setLocale] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => void offlineLocale().then(setLocale), []);
  const available = canListen();
  return (
    <View style={{ gap: 8 }}>
      <Heading>Voz</Heading>
      <Text style={s.body}>
        {!available
          ? 'Este teléfono no ofrece dictado. El asistente funciona igual escribiendo.'
          : locale
            ? 'Podés dictar sin señal: el audio no sale del teléfono.'
            : `Podés dictar con señal. El reconocimiento lo hace el sistema del teléfono, que puede enviar el audio a ${canDownload ? 'Google' : 'su fabricante'}.`}
      </Text>
      {available && !locale && canDownload && (
        <Button
          title="Instalar el idioma para dictar sin señal"
          onPress={() =>
            void downloadOffline().then(setMessage, () =>
              setMessage('No se pudo descargar. Probá con WiFi o desde los ajustes de Android.'),
            )
          }
        />
      )}
      {message && <Notice>{message}</Notice>}
    </View>
  );
}

/** Módulos que se abren desde Más, con el permiso que piden. */
const MODULES = [
  ['Manga', 'cattle.read'],
  ['Pastoreo y corrales', 'cattle.read'],
  ['Sanidad', 'cattle.read'],
  ['EstancIA Vision', 'cattle.read'],
  ['Agricultura', 'crop.read'],
  ['Maquinaria', 'machine.read'],
  ['Lluvias', 'farm.read'],
  ['Depósitos', 'stock.read'],
  ['Pedidos', 'stock.read'],
  ['Reservas y viajes', 'stock.read'],
  ['Mercado', 'sale.write'],
  ['Finanzas', 'finance.read'],
  ['Costos', 'finance.read'],
  ['Documentos', 'farm.read'],
  ['Reportes', 'farm.read'],
  ['Plan', 'org.manage'],
] as const;
type Inner = (typeof MODULES)[number][0] | 'Pendientes';

function More({ onSignIn, onGo }: { onSignIn: () => void; onGo: (screen: Inner) => void }) {
  const { saved, view, farm, choose, signOut } = useSession();
  const [asking, setAsking] = useState(false);
  const waiting = view.queue.filter((q) => q.status !== 'accepted').length;
  return (
    <>
      <Title>Más</Title>
      <Text style={s.body}>
        {saved!.me.email}
        {view.snapshot ? `, ${ROLE_LABELS[view.snapshot.role]}` : ''}
      </Text>
      <View style={{ gap: 10 }}>
        {view.snapshot &&
          farm &&
          MODULES.filter(([, needs]) => can(view.snapshot!.role, needs)).map(([name]) => (
            <Button key={name} title={name} onPress={() => onGo(name)} />
          ))}
        <Button
          title={waiting ? `Pendientes (${waiting})` : 'Pendientes'}
          onPress={() => onGo('Pendientes')}
        />
      </View>
      <VoiceStatus />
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

const TABS = [
  ['Hoy', 'today'],
  ['Calendario', 'calendar'],
  ['Asistente', 'voice'],
  ['Hacienda', 'cattle'],
  ['Más', 'more'],
] as const;
type Screen = (typeof TABS)[number][0] | Inner;

function Main() {
  const session = useSession();
  const [screen, setScreen] = useState<Screen>('Hoy');
  /** El menú "Agregar", lo que se quiere cargar y el paso previo que se está completando. */
  const [menu, setMenu] = useState(false);
  const [goal, setGoal] = useState<string | null>(null);
  const [step, setStep] = useState<Go | null>(null);
  // Vive acá para volver a la misma vista después de guardar un formulario.
  const [costView, setCostView] = useState<CostView>('Resumen');
  /** El período que pidió el asistente. */
  const [period, setPeriod] = useState<Period | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);

  // El botón Atrás de Android sale de lo último que se abrió antes de cerrar la aplicación.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (menu) setMenu(false);
      else if (step) setStep(null);
      else if (goal) setGoal(null);
      else if (taskId) setTaskId(null);
      else if (!TABS.some(([t]) => t === screen)) setScreen('Más');
      else if (screen !== 'Hoy') setScreen('Hoy');
      else return false;
      return true;
    });
    return () => sub.remove();
  }, [menu, step, goal, taskId, screen]);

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
        <Title>¿Con cuál trabajás hoy?</Title>
        {me.organizations.length === 0 && (
          <Notice>Todavía no tenés organización. Creala desde la web y volvé a ingresar.</Notice>
        )}
        {me.organizations.map((o) => (
          <Button key={o.id} title={o.name} onPress={() => void session.choose({ orgId: o.id })} />
        ))}
        <Button title="Salir" onPress={() => void session.signOut()} />
      </View>
    );
  const { farm, status, view } = session;
  const data = view.snapshot;
  const go = (next: Screen) => {
    setScreen(next);
    setTaskId(null);
    setMessage(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const missing = goal && data && farm ? guide(goal, data, farm) : [];
  const now: Go | null = step ?? (goal && missing.length === 0 ? menuOption(goal).go : null);
  const act: Act = (name, preset = {}) => {
    setGoal(null);
    setStep({ act: name, preset });
  };
  const start = (id: string) => {
    const { go: to } = menuOption(id);
    setMenu(false);
    setStep(null);
    if ('open' in to && to.open === 'document') return go('Documentos');
    setGoal(id);
  };
  /** Cerrar un paso vuelve a la guía; cerrar lo que se quería cargar, termina. */
  const close = (m?: string) => {
    if (step) setStep(null);
    else setGoal(null);
    if (m) setTaskId(null);
    setMessage(m ?? null);
  };
  const working = data && farm && (menu || now || goal);
  const open = (t: { id: string }) => {
    setMessage(null);
    setTaskId(t.id);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const tasks = data && farm ? agenda(data, farm.id) : [];
  const task = tasks.find((t) => t.id === taskId);
  const late = farm ? tasks.filter((t) => isOverdue(t, todayIn(farm.timezone))).length : 0;
  const waiting = view.queue.filter((q) => q.status !== 'accepted').length;
  const count = (name: string) => (name === 'Calendario' ? late : name === 'Más' ? waiting : 0);

  const body = () => {
    if (screen === 'Más') return <More onSignIn={() => setAgain(true)} onGo={go} />;
    if (screen === 'Pendientes') return <Pending />;
    if (!data)
      return status === 'syncing' ? (
        <Text style={s.body}>Bajando los datos del campo…</Text>
      ) : (
        <Notice>Todavía no hay datos en este teléfono. Hace falta señal la primera vez.</Notice>
      );
    if (!farm) return <Notice>No tenés campos activos. Se agregan desde la web.</Notice>;
    if (task) return <TaskDetail task={task} act={act} onClose={() => setTaskId(null)} />;
    if (screen === 'Calendario') return <Calendar act={act} onOpen={open} />;
    if (screen === 'Hacienda') return <Livestock act={act} onChute={() => go('Manga')} />;
    if (screen === 'Manga') return <ChuteScreen act={act} />;
    if (screen === 'Lluvias') return <RainScreen act={act} />;
    if (screen === 'Maquinaria') return <MachineryScreen act={act} onOpen={open} />;
    if (screen === 'Pastoreo y corrales') return <GrazingScreen act={act} />;
    if (screen === 'Agricultura') return <FarmingScreen act={act} onOpen={open} />;
    if (screen === 'Depósitos') return <StorageScreen act={act} />;
    if (screen === 'Pedidos') return <OrdersScreen act={act} />;
    if (screen === 'Reservas y viajes') return <SalesScreen act={act} />;
    if (screen === 'Finanzas') return <MoneyScreen act={act} />;
    if (screen === 'Costos') return <CostsScreen act={act} view={costView} setView={setCostView} />;
    if (screen === 'Documentos') return <DocumentsScreen act={act} />;
    if (screen === 'EstancIA Vision') return <VisionScreen act={act} />;
    if (screen === 'Plan') return <PlanScreen act={act} />;
    if (screen === 'Mercado') return <MarketScreen act={act} />;
    if (screen === 'Reportes') return <ReportsScreen start={period} />;
    if (screen === 'Sanidad') return <Health act={act} onOpen={open} />;
    return <Today act={act} onOpen={open} onTalk={() => go('Asistente')} />;
  };
  return (
    <View style={{ flex: 1 }}>
      {working && menu ? (
        <AddScreen onPick={start} onClose={() => setMenu(false)} />
      ) : working && now && 'act' in now ? (
        <Form
          key={`${now.act} ${step ? '' : goal}`}
          name={now.act}
          preset={now.preset ?? {}}
          onClose={close}
        />
      ) : working && now && 'open' in now && now.open === 'items' ? (
        <ArticlesScreen kind={now.kind} onClose={close} />
      ) : working &&
        now &&
        'open' in now &&
        (now.open === 'warehouse' || now.open === 'paddock') ? (
        <PlaceScreen key={now.open} kind={now.open} onClose={close} />
      ) : working && goal ? (
        <GuideScreen
          id={goal}
          steps={missing}
          onStep={(id) => setStep(menuOption(id).go)}
          onClose={() => setGoal(null)}
        />
      ) : screen === 'Asistente' && data ? (
        <Assistant
          key={farm?.id}
          onGo={({ screen: to, from, to: end }) => {
            setPeriod(from && end ? { from, to: end } : null);
            go(
              (
                {
                  documentos: 'Documentos',
                  inventario: 'Depósitos',
                  finanzas: 'Finanzas',
                  reportes: 'Reportes',
                  vision: 'EstancIA Vision',
                  mercado: 'Mercado',
                  plan: 'Plan',
                } as const
              )[to],
            );
          }}
        />
      ) : (
        <>
          {data && farm && (
            <View
              style={[
                s.between,
                {
                  paddingHorizontal: 20,
                  paddingVertical: 8,
                  backgroundColor: color.surface,
                  borderBottomWidth: 1,
                  borderColor: color.line,
                },
              ]}
            >
              <Text numberOfLines={1} style={[s.label, { flex: 1 }]}>
                {farm.name}
              </Text>
              <Button title="Agregar" onPress={() => setMenu(true)} />
            </View>
          )}
          <ScrollView
            ref={scroll}
            contentContainerStyle={{ padding: 20, gap: 24, paddingBottom: 48 }}
            keyboardShouldPersistTaps="handled"
          >
            <StartProvider value={start}>{body()}</StartProvider>
          </ScrollView>
        </>
      )}
      {!working && (message !== null || status !== 'synced') && screen !== 'Asistente' && (
        <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 8 }}>
          {message && <Notice tone="good">{message}</Notice>}
          <SyncStatus />
        </View>
      )}
      {!working && (
        <View
          role="tablist"
          style={{
            flexDirection: 'row',
            borderTopWidth: 1,
            borderColor: color.line,
            backgroundColor: color.surface,
          }}
        >
          {TABS.map(([t, icon]) => {
            const here = screen === t;
            const voice = t === 'Asistente';
            const n = count(t);
            return (
              <Pressable
                key={t}
                role="tab"
                aria-selected={here}
                aria-label={n > 0 ? `${t}, ${n}` : t}
                onPress={() => go(t)}
                style={{ flex: 1, minHeight: 66, alignItems: 'center', justifyContent: 'center' }}
              >
                {voice ? (
                  <View
                    style={{
                      width: 68,
                      height: 68,
                      marginTop: -22,
                      borderRadius: 34,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: color.tag,
                      borderWidth: here ? 3 : 0,
                      borderColor: color.brand,
                    }}
                  >
                    <Icon name={icon} size={30} filled tint={color.onTag} />
                  </View>
                ) : (
                  <>
                    <Icon name={icon} filled={here} tint={here ? color.brand : color.inkSoft} />
                    <Text
                      style={{
                        fontSize: 13,
                        lineHeight: 18,
                        fontFamily: font.semi,
                        color: here ? color.brand : color.inkSoft,
                      }}
                    >
                      {t}
                    </Text>
                    {n > 0 && (
                      <Text
                        style={{
                          position: 'absolute',
                          top: 6,
                          left: '56%',
                          minWidth: 20,
                          paddingHorizontal: 5,
                          borderRadius: 10,
                          overflow: 'hidden',
                          textAlign: 'center',
                          fontFamily: font.bold,
                          fontSize: 12,
                          lineHeight: 20,
                          color: color.surface,
                          backgroundColor: color.danger,
                        }}
                      >
                        {n}
                      </Text>
                    )}
                  </>
                )}
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

export function App() {
  const [loaded, failed] = useFonts({
    Archivo_400Regular,
    Archivo_500Medium,
    Archivo_600SemiBold,
    Archivo_700Bold,
  });
  // Si la letra no carga, la aplicación abre igual con la del sistema.
  if (!loaded && !failed) return null;
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <SafeAreaView style={{ flex: 1, backgroundColor: color.ground }}>
          <StatusBar style={isDark ? 'light' : 'dark'} />
          <Main />
        </SafeAreaView>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
