import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { Task } from '@estancia/domain';
import { planReminders } from '@estancia/sync';

/** Los avisos se programan en el teléfono: llegan aunque no haya señal ni proveedor de envío. */
export const supported = Platform.OS !== 'web';
export async function allowed(): Promise<boolean> {
  return supported && (await Notifications.getPermissionsAsync()).granted;
}
export async function ask(): Promise<boolean> {
  return supported && (await Notifications.requestPermissionsAsync()).granted;
}
export async function clear() {
  if (supported) await Notifications.cancelAllScheduledNotificationsAsync();
}
/** Reemplaza todo lo programado: una tarea hecha, movida o cancelada deja de avisar. */
export async function schedule(tasks: readonly Task[], userId: string) {
  if (!(await allowed())) return;
  if (Platform.OS === 'android')
    await Notifications.setNotificationChannelAsync('calendario', {
      name: 'Calendario',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  await clear();
  for (const r of planReminders(tasks, userId))
    await Notifications.scheduleNotificationAsync({
      identifier: r.id,
      content: { title: r.title, body: r.body },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: r.at,
        channelId: 'calendario',
      },
    });
}
