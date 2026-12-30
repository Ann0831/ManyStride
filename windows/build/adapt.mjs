// All changes are applied in memory to a private release, never to the checkout.
// Fail closed when an upstream integration point has moved.
export function adapt(file, source) {
  let text = source.replaceAll("\r\n", "\n");
  function replace(find, value, count = 1) {
    const found =
      typeof find === "string"
        ? text.split(find).length - 1
        : [...text.matchAll(find)].length;
    if (found !== count)
      throw Error(
        "Windows adapter mismatch in " +
          file +
          " for " +
          find +
          " (" +
          found +
          " matches)",
      );
    text = text.replaceAll(find, () => value);
  }
  const raw = String.raw;
  switch (file) {
    case "backend/server.js":
      replace(
        "const frontend = await openFrontend();",
        raw`if (process.connected && process.env.MANYSTRIDE_LAUNCHED === "1") {
        process.on("message", m=>{if(m==="shutdown")process.exit()});
        process.once("disconnect",()=>process.exit());
      }
      const frontend = await openFrontend();`,
      );
      replace(
        "process.cwd()",
        "(process.env.MANYSTRIDE_SOURCE || process.cwd())",
        3,
      );
      replace(
        "await next.ready;",
        raw`if(useSocket) {
        let timer;
        try { await Promise.race([next.ready, new Promise((_,reject)=>{ timer=setTimeout(()=>reject(Error("Desktop handshake timed out")),7000) })]) }
        finally {clearTimeout(timer)}
      } else await next.ready;`,
      );
      replace("import { endpoint }", "import { endpoint, available }");
      replace("fs.existsSync(endpoint)", "available()", 3);
      replace(
        'const useSocket = shared || upgrade || process.argv.includes("--shared");',
        'const useSocket = upgrade || available() && shared || process.argv.includes("--shared");',
      );
      replace(
        "if (next === bridge) reset();",
        "if (next === bridge) { shared = false; reset(); }",
      );
      replace(
        "next.close();\n      throw e;",
        raw`next.close();
      if (!useSocket || process.argv.includes("--shared")) throw e;
      if (bridge?.online()) return;
      const fallback = connect((...args)=>{if(bridge===fallback) event(...args)},{
        command:standaloneCli(), onClose:()=>{if(bridge===fallback)reset()}
      });
      await fallback.ready;
      reset();
      bridge=fallback;
      shared=false;
      return;`,
      );
      replace(
        'process.platform === "darwin"',
        'process.platform === "win32"',
        2,
      );
      replace('from "./project-folder.js";', 'from "./system.js";');
      replace(
        "const desktop = desktopSession();",
        raw`import { projectPath, localProject } from './paths.js';
      import { supportsDesktopLinks } from './system.js';
      const desktop = desktopSession();
      const desktopLinks = process.platform==='win32' && !process.argv.includes('--mock') && supportsDesktopLinks();`,
      );
      replace(
        "desktop: desktop.status(),",
        "desktop: desktop.status(), desktopLinks,",
      );
      replace(
        "    cwd,\n    updatedAt,",
        "    cwd: projectPath(cwd),\n    updatedAt,",
      );
      replace("fs.realpathSync(a.cwd)", "localProject(a.cwd)", 2);
      replace(
        'a.skillProject !== (thread.cwd.replace(/\\/+$/, "") || "/")',
        "projectPath(a.skillProject) !== projectPath(thread.cwd)",
      );
      replace(
        'res.setHeader("Cache-Control", "no-store");',
        raw`res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-ManyStride-Windows",research?"research":mockMode?"mock":"workspace");
      res.setHeader("X-Parallel-Windows", res.getHeader("X-ManyStride-Windows"));`,
      );
      break;
    case "backend/bridge.js":
      replace('["app-server", "--stdio"]', '["app-server"]');
      replace(
        "const child = socket",
        raw`if(!socket && /\.[cm]?js$/i.test(command)){
        args=[command,...args]; command=process.execPath;
      }
      const child = socket`,
      );
      replace(
        "spawn(command, args, { stdio:",
        "spawn(command, args, { windowsHide:true, stdio:",
      );
      break;
    case "backend/desktop-session.js":
      replace(
        /async function desktopRunning\(\) \{[\s\S]*?\n\}/g,
        'import {desktopRunning,checkTransport} from "./environment.js";',
      );
      replace("import { endpoint }", "import { available }");
      replace("fs.existsSync(endpoint)", "available()", 2);
      replace(
        "if (!(await desktopRunning()))",
        "if (!available() && !(await desktopRunning()))",
      );
      replace(
        "fs.accessSync(wrapper, fs.constants.X_OK);",
        raw`if(!process.env.MANYSTRIDE_PRIVATE_DIR || !fs.existsSync(wrapper))
        throw Error("Windows Desktop Bridge unavailable. Using standalone CLI.");
      checkTransport(cli);`,
      );
      break;
    case "backend/local-html.js":
      text =
        "import {launchFile} from './system.js';\nimport {localTarget} from './paths.js';\n" +
        text;
      replace("launch = promisify(execFile)", "launch = launchFile", 2);
      replace('"/usr/bin/open"', '"default"', 2);
      replace(
        "const target = fileURLToPath(url);",
        "const target = localTarget(fileURLToPath(url));",
      );
      replace('new Set([tmpdir(), "/tmp"])', "[tmpdir()]");
      break;
    case "backend/project-skill-links.js":
      text = "import {controlledLink} from './paths.js';\n" + text;
      replace(
        "fs.readlinkSync(link) === path.relative(path.dirname(link), source)",
        "controlledLink(link,source)",
      );
      replace(
        'fs.symlinkSync(path.relative(path.dirname(link), source), link, "dir")',
        'fs.symlinkSync(source,link,"junction")',
      );
      break;
    case "backend/skill-files.js":
      replace('dir.split("/")', raw`dir.split(/[\\/]/)`);
      replace(
        "return path.resolve(dir);",
        raw`const resolved=path.resolve(dir);
        if(process.platform!=='win32')return resolved;
        if(!/^[a-z]:[\\/]/i.test(dir))throw Error(conflict);
        const actual=fs.realpathSync.native(resolved);
        if(actual.toLowerCase()!==resolved.toLowerCase()) throw Error(conflict);
        return actual;`,
      );
      break;
    case "frontend/src/events/handlers/conversationHandlers.js":
      // Older event emitters may omit the optional settings payload.
      if (text.includes("settings.collaborationMode ? settings : choice"))
        replace(
          "settings.collaborationMode ? settings : choice",
          "settings?.collaborationMode ? settings : choice",
        );
      break;
    case "shared/file-citations.cjs":
      replace(
        "function codexFileCitations(md) {",
        raw`function codexFileCitations(md) {
        const normalize=md.normalizeLink;
        md.normalizeLink=(url)=>{
          if (/^[a-z]:(?:[\\/]|%5c)/i.test(url))
            url='file:///'+url.replace(/\\|%5c/gi,'/');
          return normalize(url);
        };`,
      );
      replace(
        'if (path.startsWith("//") || /^[a-z][\\w+.-]*:/i.test(path)) return false;',
        raw`path=path.replace(/\\+/g,'/');
      if (path.startsWith("//") || (/^[a-z][\w+.-]*:/i.test(path) && !/^[a-z]:\//i.test(path))) return false;`,
      );
      replace(
        'const href = path.split("/").map(encodeURIComponent).join("/");',
        raw`const href = /^[a-z]:\//i.test(path)
        ? "file:///"+path.slice(0,3)+path.slice(3).split("/").map(encodeURIComponent).join("/")
        : path.split("/").map(encodeURIComponent).join("/");`,
      );
      break;
    case "frontend/src/shared/projects.js":
      replace('split("/")', raw`split(/[\\/]/)`, 2);
      replace(
        'return cwd ? cwd.replace(/\\/+$/, "") || "/" : "";',
        raw`if (cwd && /^[a-z]:[\\/]/i.test(cwd)) {
        const dir = cwd[0].toUpperCase()+cwd.slice(1).replaceAll("/", "\\").replace(/\\+$/, "");
        return dir.length===2?dir+"\\":dir;
      }
      return cwd ? cwd.replace(/\/+$/, "") || "/" : "";`,
      );
      break;
    case "frontend/src/shared/activity.js":
      replace(
        /  const root = cwd && cwd\.replace[\s\S]*?  const files = new Map\(\);/g,
        raw`  const root=cwd && cwd.replaceAll("\\","/").replace(/\/+$/,"")+"/";
      const relative=(name)=>{
        const p=name.replaceAll("\\","/");
        return root && p.toLowerCase().startsWith(root.toLowerCase()) ? p.slice(root.length):p.replace(/^\.\//,"");
      };
      const files = new Map();`,
      );
      break;
    case "frontend/src/features/conversation/timeline.js":
      replace('part.path?.split("/")', raw`part.path?.split(/[\\/]/)`);
      break;
    case "frontend/src/ui/status.js":
      replace(
        ` : '<a href="codex://threads/'`,
        ` : session.state.desktopLinks === false ? "" : '<a href="codex://threads/'`,
      );
      break;
  }
  if (
    file.startsWith("frontend/") ||
    file === "backend/server.js" ||
    file === "backend/desktop-session.js" ||
    file === "backend/local-html.js"
  )
    text = text
      .replaceAll("-macOS.command", "-Windows.cmd")
      .replaceAll("⌘Q", "Alt+F4")
      .replaceAll("⌘", "Ctrl")
      .replaceAll("macOS", "Windows")
      .replaceAll("Keynote", "LibreOffice Impress")
      .replace(/\bMac\b/g, "Windows")
      .replaceAll("Finder", "Explorer");
  return text;
}
