interface StoredCookie {
  value: string;
}

export function createMockCookieStore() {
  const store = new Map<string, StoredCookie>();

  return {
    get(name: string) {
      const entry = store.get(name);
      return entry ? { name, value: entry.value } : undefined;
    },
    set(name: string, value: string) {
      store.set(name, { value });
    },
    _dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

export type MockCookieStore = ReturnType<typeof createMockCookieStore>;
