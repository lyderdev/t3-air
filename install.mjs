import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
  renameSync,
  unlinkSync,
  chmodSync,
} from "node:fs";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
process.chdir(import.meta.dirname);
const home = homedir(),
  read = (p) => readFileSync(p, "utf8");
const dir =
  process.env.AIR_FRONTEND ||
  JSON.parse(read(home + "/.t3/userdata/desktop-settings.json")).customFrontend
    ?.directory;
if (!dir || !existsSync(join(dir, "index.html")))
  throw Error(
    "Choose a local build folder in T3 Code → View → Use Custom Frontend first.",
  );
const index = join(dir, "index.html"),
  script = join(dir, "t3-air.js");
const html = read(index),
  uninstall = process.argv.includes("--remove");
// Custom frontend builds may add their own cache version when they reload.
const tag =
  html.match(
    /<script src="\/t3-air\.js(?:\?v=[\w.-]+)?" defer><\/script>/,
  )?.[0] ?? '<script src="/t3-air.js" defer></script>';
if (!html.includes("</body>") || !html.includes("assets/"))
  throw Error("Expected a T3 Code build folder.");
if (existsSync(script) && !html.includes(tag))
  throw Error("Unmanaged t3-air.js already exists.");
const target = home + "/Library/Application Support/T3 Air",
  label = "local.t3-air.helper";
const plist = home + "/Library/LaunchAgents/" + label + ".plist",
  domain = "gui/" + process.getuid();
function atomic(p, s) {
  writeFileSync(p + ".air-tmp", s, { mode: 0o600 });
  renameSync(p + ".air-tmp", p);
}
function unload() {
  if (existsSync(plist)) {
    try {
      execFileSync("launchctl", ["bootout", domain, plist], {
        stdio: "ignore",
      });
    } catch {}
  }
}
if (uninstall) {
  if (html.includes(tag)) {
    atomic(index, html.replace(tag, ""));
    if (existsSync(script)) unlinkSync(script);
  }
  unload();
  if (existsSync(plist)) unlinkSync(plist);
  console.log(
    "Removed Air from the custom frontend and unloaded the helper. Local data was kept.",
  );
} else {
  if (process.platform !== "darwin")
    throw Error("The desktop installer currently requires macOS.");
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const backup = home + "/.t3/backups/t3-air";
  mkdirSync(backup, { recursive: true, mode: 0o700 });
  copyFileSync(index, join(backup, "index-" + Date.now() + ".html"));
  for (const p of [
    "server.mjs",
    "providers.mjs",
    "local-agent.mjs",
    "cloud-auth.mjs",
    "task-tool.mjs",
    "modal-model.mjs",
    "mcp.mjs",
    "index.html",
    "welcome.html",
    "t3-air-source.zip",
    "package.json",
    "package-lock.json",
  ])
    copyFileSync(p, join(target, p));
  if (existsSync(".bin/boat")) {
    mkdirSync(join(target, ".bin"), { recursive: true });
    copyFileSync(".bin/boat", join(target, ".bin/boat"));
    chmodSync(join(target, ".bin/boat"), 0o700);
  }
  execFileSync(
    "npm",
    ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"],
    { cwd: target, stdio: "inherit" },
  );
  const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  mkdirSync(home + "/Library/LaunchAgents", { recursive: true });
  unload();
  const node = existsSync("/opt/homebrew/bin/node")
    ? "/opt/homebrew/bin/node"
    : process.execPath;
  atomic(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
 <key>Label</key><string>${label}</string><key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
 <key>ProgramArguments</key><array><string>${xml(node)}</string><string>server.mjs</string></array>
 <key>WorkingDirectory</key><string>${xml(target)}</string>
 <key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:${xml(home)}/.local/bin:${xml(home)}/.ascii/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
 </dict></plist>`,
  );
  execFileSync("launchctl", ["bootstrap", domain, plist]);
  let ready = false;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (
      await fetch("http://127.0.0.1:4317/health")
        .then((r) => r.ok)
        .catch(() => false)
    ) {
      ready = true;
      break;
    }
  }
  if (!ready) {
    unload();
    throw Error("Air did not start. Check port 4317.");
  }
  if (read(index) !== html)
    throw Error("Frontend changed during installation. Run again.");
  const source = read("sidebar.js");
  const changed = !existsSync(script) || read(script) !== source;
  if (changed) {
    if (existsSync(script))
      copyFileSync(script, join(backup, "t3-air-" + Date.now() + ".js"));
    atomic(script, source);
  }
  if (changed || !html.includes(tag)) {
    const fresh =
      '<script src="/t3-air.js?v=' + Date.now() + '" defer></script>';
    atomic(
      index,
      html.includes(tag)
        ? html.replace(tag, fresh)
        : html.replace("</body>", fresh + "</body>"),
    );
  }
  console.log("Installed T3 Air in " + dir);
}
