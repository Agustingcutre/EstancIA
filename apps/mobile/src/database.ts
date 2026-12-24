import { getRandomBytes } from 'expo-crypto';
import { openDatabaseAsync } from 'expo-sqlite';
import { Platform } from 'react-native';
import type { SqlDriver } from '@estancia/sync';
import { secure } from './secure';

const KEY = 'estancia.db.key';

async function databaseKey(): Promise<string> {
  const saved = await secure.get(KEY);
  if (saved) return saved;
  const key = [...getRandomBytes(32)].map((b) => b.toString(16).padStart(2, '0')).join('');
  await secure.set(KEY, key);
  return key;
}

/** Base local cifrada. Si la compilación no trae SQLCipher, se niega a guardar datos en claro. */
export async function openDatabase(): Promise<SqlDriver> {
  const db = await openDatabaseAsync('estancia.db');
  if (Platform.OS !== 'web') {
    const cipher = await db.getFirstAsync('PRAGMA cipher_version');
    if (!cipher)
      throw new Error(
        'Esta instalación no puede cifrar los datos del teléfono. Instalá una versión oficial.',
      );
    await db.execAsync(`PRAGMA key = "x'${await databaseKey()}'"`);
  }
  return {
    exec: (sql) => db.execAsync(sql),
    run: async (sql, params) => void (await db.runAsync(sql, params)),
    all: (sql, params) => db.getAllAsync(sql, params),
  };
}
