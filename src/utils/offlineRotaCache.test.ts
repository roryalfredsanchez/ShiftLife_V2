import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearOfflineRotaCache,
  loadOfflineRotaSnapshot,
  saveOfflineRotaSnapshot,
} from './offlineRotaCache';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('offlineRotaCache UID isolation', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    clearOfflineRotaCache();
  });

  it('returns cached rota only for the matching UID and rejects mismatched or empty-string UIDs', () => {
    saveOfflineRotaSnapshot({
      uid: 'uid_alice_001',
      displayName: 'Alice Mercer',
      shiftTypes: [],
      rotaConfig: null,
      rotaPatterns: [],
      dayOverrides: [],
      manualShifts: [],
    });

    // Exact UID matches
    const forAlice = loadOfflineRotaSnapshot('uid_alice_001');
    expect(forAlice).not.toBeNull();
    expect(forAlice?.uid).toBe('uid_alice_001');

    // Different UID is strictly rejected
    expect(loadOfflineRotaSnapshot('uid_bob_002')).toBeNull();

    // Empty-string expectedUid MUST NOT bypass UID check
    expect(loadOfflineRotaSnapshot('')).toBeNull();

    // Offline cold-boot without expectedUid still works when explicitly omitted
    expect(loadOfflineRotaSnapshot()?.uid).toBe('uid_alice_001');

    // Clearing removes cache completely
    clearOfflineRotaCache();
    expect(loadOfflineRotaSnapshot('uid_alice_001')).toBeNull();
  });
});
