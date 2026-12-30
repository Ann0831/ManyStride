import { createStore } from "../core/store.js";
import { tr } from "../shared/i18n/index.js";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Apply local edits immediately. Serialize requests and layer any remaining
// edits over the last server snapshot so a late poll cannot undo a click.
export function createPreferences({ api, signal, onError }) {
  const store = createStore({});
  let confirmed,
    failed = false,
    queue = Promise.resolve(),
    refreshing;
  const pending = [];
  const channel =
    typeof BroadcastChannel === "function"
      ? new BroadcastChannel("manystride-preferences")
      : null;
  const get = (key) => store.getState()[key] ?? null;
  function publish() {
    const values = { ...confirmed?.values };
    for (const batch of pending)
      for (const change of batch) values[change.key] = change.value;
    try {
      store.setState(values);
    } catch (error) {
      // Rendering failures must not stall the write queue.
      onError(error);
    }
  }
  function accept(next) {
    if (!next?.revision || !next.values)
      throw Error(tr("請重新啟動 {appName} 後台以使用本機設定。"));
    confirmed = next;
    failed = false;
  }
  function report(error) {
    if (!failed && !signal.aborted) onError(error);
    failed = true;
  }
  function refresh(revision) {
    if (revision && revision === confirmed?.revision && !failed) return queue;
    if (refreshing && queue === refreshing) return refreshing;
    refreshing = queue = queue.then(async () => {
      try {
        const next = await api(
          "preferences/read",
          {},
          AbortSignal.timeout(5000),
        );
        const changed = next?.revision !== confirmed?.revision;
        accept(next);
        if (changed) publish();
        return true;
      } catch (error) {
        report(
          error.message === "未知操作"
            ? Error(tr("請重新啟動 {appName} 後台以使用本機設定。"))
            : error,
        );
        return false;
      } finally {
        refreshing = null;
      }
    });
    return refreshing;
  }
  async function requireCurrent() {
    if (!(await refresh()))
      throw Error(tr("無法讀寫本機設定，請檢查設定檔與資料夾權限。"));
  }
  function update(values, expected = {}) {
    if (!confirmed || failed) {
      queueMicrotask(() =>
        onError(Error(tr("無法讀寫本機設定，請檢查設定檔與資料夾權限。"))),
      );
      return Promise.resolve(false);
    }
    if (
      Object.entries(expected).some(([key, value]) => !same(get(key), value))
    ) {
      onError(Error(tr("其他視窗已更新設定，請確認後再試。")));
      return Promise.resolve(false);
    }
    const changes = Object.entries(values)
      .map(([key, value]) => ({ key, value, previous: get(key) }))
      .filter(({ value, previous }) => !same(value, previous));
    if (!changes.length)
      return queue.then(
        () =>
          !failed && Object.entries(values).every(([k, v]) => same(get(k), v)),
      );
    const { revision } = confirmed;
    pending.push(changes);
    publish();
    queue = queue.then(async () => {
      try {
        const next = await api(
          "preferences/update",
          { changes, revision },
          AbortSignal.timeout(8000),
        );
        accept(next);
        if (next.conflict) {
          onError(Error(tr("其他視窗已更新設定，請確認後再試。")));
          return false;
        }
        if (!signal.aborted) channel?.postMessage(next.revision);
        return true;
      } catch (error) {
        report(error);
        return false;
      } finally {
        pending.shift();
        publish();
      }
    });
    return queue;
  }
  // Consumers already render their own optimistic edits. Notify them about
  // changes from other windows, and about rollbacks on a rejected write.
  function listen(fn) {
    let current;
    return store.subscribe(
      (values) => values,
      (next) => {
        const before = current;
        current = next;
        if (!before) return;
        const keys = new Set([...Object.keys(before), ...Object.keys(next)]);
        for (const key of keys) {
          if (
            pending.some((batch) => batch.some((change) => change.key === key))
          )
            continue;
          if (!same(before[key] ?? null, next[key] ?? null))
            fn(key, next[key] ?? null);
        }
      },
    );
  }
  if (channel) channel.onmessage = (event) => refresh(event.data);
  signal.addEventListener(
    "abort",
    () => {
      store.dispose();
      channel?.close();
    },
    { once: true },
  );
  return {
    get,
    refresh,
    requireCurrent,
    listen,
    update,
    set: (key, value, previous = get(key)) =>
      update({ [key]: value }, { [key]: previous }),
  };
}
