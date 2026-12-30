export const releaseRepository = "Ann0831/ManyStride";

// Validate all three fields, but use only major.minor for notifications.
export function releaseLine(version) {
  if (
    typeof version !== "string" ||
    !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)
  )
    return null;
  const parts = version.split(".").map(Number);
  if (!parts.every(Number.isSafeInteger)) return null;
  return { major: parts[0], minor: parts[1] };
}

export function isNewerRelease(current, latest) {
  return (
    latest.major > current.major ||
    (latest.major === current.major && latest.minor > current.minor)
  );
}
