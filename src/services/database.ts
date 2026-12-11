import {
  ref as rtdbRef,
  push,
  remove,
  onValue,
  update,
  DataSnapshot,
} from 'firebase/database';
import { firebaseService } from './firebase';

export const DB_PATH = 'kalkulator_emerytalny_warianty';

export async function getOnce(collection: string, id?: string | null): Promise<any[]> {
  const db = firebaseService.database;
  if (!db) return [];

  try {
    const path = id && id !== 'all' ? `${collection}/${id}` : collection;
    const snapshot: DataSnapshot = await new Promise((resolve, reject) => {
      const unsubscribe = onValue(rtdbRef(db, path), (snap) => {
        unsubscribe();
        resolve(snap);
      }, {
        onlyOnce: true,
      });
    });

    const val = snapshot.val();
    if (!val) return [];

    if (typeof val === 'object' && !Array.isArray(val)) {
      return Object.keys(val).map((k) => ({ ...val[k], id: k }));
    }
    return Array.isArray(val) ? val : [val];
  } catch (err) {
    console.error(`[database.getOnce] Błąd pobierania ${collection}/${id || 'all'}:`, err);
    return [];
  }
}

export async function pushEntry(collection: string, data: any): Promise<string> {
  const db = firebaseService.database;
  if (!db) throw new Error('Baza danych nie jest zainicjalizowana');

  const newRef = push(rtdbRef(db, collection));
  await newRef.set(data);
  return newRef.key!;
}

export async function updateEntry(collection: string, key: string, data: any): Promise<void> {
  const db = firebaseService.database;
  if (!db) throw new Error('Baza danych nie jest zainicjalizowana');

  await update(rtdbRef(db, `${collection}/${key}`), data);
}

export async function removeEntry(collection: string, key: string): Promise<void> {
  const db = firebaseService.database;
  if (!db) throw new Error('Baza danych nie jest zainicjalizowana');

  await remove(rtdbRef(db, `${collection}/${key}`));
}

export function subscribeToCollection(
  collection: string,
  callback: (entries: any[]) => void
): () => void {
  const db = firebaseService.database;
  if (!db) return () => {};

  const unsubscribe = onValue(rtdbRef(db, collection), (snapshot) => {
    const val = snapshot.val();
    if (!val) {
      callback([]);
      return;
    }
    const entries = Object.keys(val).map((k) => ({ ...val[k], id: k }));
    callback(entries);
  });

  return unsubscribe;
}

export { rtdbRef, push, remove, onValue, update };
export { getOnce, pushEntry, updateEntry, removeEntry };
export { firebaseService };