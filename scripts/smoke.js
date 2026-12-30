import { findWorkspace } from "../backend/workspace-port.js";
const port = await findWorkspace();
if (!port) throw Error("Start the workspace before running the smoke test.");
const url = "http://127.0.0.1:" + port;
async function rpc(op, id) {
  const r = await fetch(url + "/api", {
    method: "POST",
    headers: { origin: url, "Content-Type": "application/json" },
    body: JSON.stringify({ op, id }),
  });
  if (!r.ok) throw Error(await r.text());
  return r.json();
}
const { data } = await rpc("list");
console.log("threads", data.length);
if (data.length) {
  const t = await rpc("read", data[0].id);
  console.log(t.status, t.turns.length, t.turns.at(-1)?.status);
}
console.log("models", (await rpc("models")).length);
