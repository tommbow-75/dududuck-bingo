const maximumDelay = 30_000;

export function createRetrySchedule(scope) {
  const key = `dududuck-bingo:retry:${scope}`;
  let state = { failures: 0, nextAt: 0 };
  try {
    const stored = JSON.parse(sessionStorage.getItem(key));
    if (stored && Number.isInteger(stored.failures) && stored.failures >= 0
      && Number.isFinite(stored.nextAt) && stored.nextAt <= Date.now() + maximumDelay) state = stored;
  } catch { /* 儲存空間無法使用時，仍在目前頁面控制重試。 */ }

  function save() {
    try { sessionStorage.setItem(key, JSON.stringify(state)); } catch { /* 沿用記憶體狀態。 */ }
  }

  return {
    remaining: () => Math.max(0, state.nextAt - Date.now()),
    reserve: () => {
      state.nextAt = Date.now() + 1_000;
      save();
    },
    defer: () => {
      state.failures = Math.min(state.failures + 1, 6);
      const base = Math.min(maximumDelay, 1_000 * 2 ** (state.failures - 1));
      const delay = Math.min(maximumDelay, Math.round(base * (0.8 + Math.random() * 0.4)));
      state.nextAt = Date.now() + delay;
      save();
      return delay;
    },
    reset: () => {
      state = { failures: 0, nextAt: 0 };
      try { sessionStorage.removeItem(key); } catch { /* 狀態已在記憶體清除。 */ }
    },
  };
}
