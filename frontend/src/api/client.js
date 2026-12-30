import uploads from "../../../shared/uploads.cjs";
// The Node host selects the backend. Never infer mock mode from a URL or user input.
export function createClient({
  mockMode,
  mockInputs,
  signal: lifetime,
  request = fetch,
}) {
  return async function api(op, { upload, longInput, ...args } = {}, signal) {
    // Mock receives only the display name and input excerpt. Real uploads share one request
    // with the turn so a failed turn can discard its private file.
    const input = longInput && !mockMode ? new Blob([longInput]) : null;
    // Mock has no attachment store. Keep recent originals in this tab only.
    const inputId =
      mockMode && longInput && mockInputs ? crypto.randomUUID() : null;
    const binary = op === "send" && (upload || input) && !mockMode;
    const endpoint = input
      ? "/api/send-input"
      : binary
        ? "/api/send-file"
        : "/api";
    const json = JSON.stringify({
      op,
      ...args,
      ...(upload && { filename: upload.name }),
      ...(input && { inputBytes: input.size }),
      ...(inputId && { inputId }),
      ...(longInput && { inputPreview: uploads.inputPreview(longInput) }),
      ...(mockMode && { mock: true }),
    });
    const response = await request(endpoint, {
      // A small preference update should survive an immediate page reload.
      keepalive: op === "preferences/update" && new Blob([json]).size < 60000,
      signal:
        op === "preferences/update"
          ? signal
          : signal && lifetime
            ? AbortSignal.any([signal, lifetime])
            : (signal ?? lifetime),
      method: "POST",
      headers: {
        "Content-Type": binary
          ? "application/octet-stream"
          : "application/json",
      },
      body: binary
        ? new Blob([json, "\n", input, upload].filter(Boolean))
        : json,
    });
    if (binary && response.status === 403)
      throw Error("請重新啟動 {appName} 後台以上傳檔案。");
    if (!response.ok) throw Error(await response.text());
    if (inputId) {
      if (mockInputs.size >= 10)
        mockInputs.delete(mockInputs.keys().next().value);
      mockInputs.set(inputId, { text: longInput });
    }
    return response.json();
  };
}
