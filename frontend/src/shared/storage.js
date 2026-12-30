// Keep existing profiles on the same keys and Web Locks as their open tabs.
// Copying keys on every load could restore removed rules or dismissed notices.
export function storagePrefix(storage) {
  const keys = Object.keys(storage);
  if (keys.some((key) => /^manystride[A-Z]/.test(key))) return "manystride";
  return keys.some((key) =>
    /^parallel(?:Language|FontScale|Projects|Pins|ApprovalNotifications|RequestSound|SoundedIds|Persistent|MockSound|MockSoundedIds|MockPersistent|(?:Mock)?(?:Skills|Long|Rules)|ReadUpdate)(?:$|:)/.test(
      key,
    ),
  )
    ? "parallel"
    : "manystride";
}

const prefix =
  typeof window === "undefined"
    ? "manystride"
    : storagePrefix(window.localStorage);
export const storageKey = (suffix) => prefix + suffix;
