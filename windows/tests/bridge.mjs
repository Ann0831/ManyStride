// Use the same two real JSON-RPC clients, local responses fixture and assertions
// as the Mac probe, replacing only its transport and temporary paths.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { root } from "../build/release.mjs";
import { prepareBridge } from "../launcher/main.mjs";
import { standaloneCli } from "../adapters/environment.js";
import { standaloneCli as hostCli } from "../../backend/environment.js";
import { fixture } from "./fixture.mjs";

const { base, dir, clean } = fixture();
try {
  const win = process.platform === "win32";
  const cli = win ? standaloneCli() : hostCli();
  if (win && !/\.exe$/i.test(cli))
    throw Error(
      "Set codexCli in config.json to a native codex.exe for the wrapper test",
    );
  const command = win ? prepareBridge(base, dir) : process.execPath;
  const home = path.join(base, "codex");
  fs.mkdirSync(home);
  const privateDir = win ? process.env.MANYSTRIDE_PRIVATE_DIR : base;
  const probe = fs
    .readFileSync(path.join(root, "scripts/probe.mjs"), "utf8")
    .replaceAll("\r\n", "\n")
    .replace(
      /const home = fs\.mkdtempSync[\s\S]*?sock = home .*?;/,
      'const home=process.env.CODEX_HOME, sock=process.env.MANYSTRIDE_PRIVATE_DIR+"/desktop.json";',
    )
    .replace('"../backend/bridge.js"', '"./backend/bridge.js"')
    .replace('"./backend/desktop-cli"', "process.env.WRAPPER")
    .replace(
      'args: ["app-server"',
      win
        ? 'args: ["app-server"'
        : 'args: ["backend/host.js",process.env.MANYSTRIDE_BUNDLED_CLI,"app-server"',
    )
    .replace("printf 'shared test'", "echo 'shared test'")
    .replace(
      "const a = connect(listen(0)",
      `
      const standalone=connect(()=>{}, {command:process.env.MANYSTRIDE_BUNDLED_CLI});
      try {
        await standalone.ready;
        const ids = [];
        for (let i=0;i<2;i++){
          const result=await standalone.call("thread/start",{cwd:home,approvalPolicy:"untrusted",sandbox:"read-only"});
          ids.push(result.thread.id);
        }
        const loaded=(await standalone.call("thread/loaded/list",{})).data;
        assert.ok(ids[0]!==ids[1] && ids.every(id=>loaded.includes(id)));
        console.log("Standalone CLI independent threads OK");
      } finally {standalone.close()}
      const a = connect(listen(0)`,
    )
    .replace(
      "b = connect(listen(1)",
      `
      const {socketFor,readEndpoint}=await import('./backend/transport.js');
      const invalid=socketFor({...readEndpoint(),token:'0'.repeat(64)});
      await new Promise((resolve,reject)=>{
        invalid.once('open',()=>{invalid.close();reject(Error('Unauthenticated client accepted'))});
        invalid.once('error',err=>/401|403/.test(err.message)?resolve():reject(err));
      });
      console.log('Invalid bearer rejected');
      b = connect(listen(1)`,
    );
  if (
    probe.includes("/tmp/manystride-test-") ||
    probe.includes("backend/desktop-cli")
  )
    throw Error("Unsupported probe layout");
  fs.writeFileSync(path.join(dir, "probe.mjs"), probe);
  execFileSync(process.execPath, ["probe.mjs"], {
    cwd: dir,
    timeout: 55000,
    stdio: "inherit",
    env: {
      ...process.env,
      WRAPPER: command,
      MANYSTRIDE_NODE: process.execPath,
      MANYSTRIDE_BUNDLED_CLI: cli,
      CODEX_HOME: home,
      MANYSTRIDE_PRIVATE_DIR: privateDir,
    },
  });
} finally {
  clean();
}
