// Cloud sign-in: a separate Codex / Claude Code session that lives on the cloud
// computer, so agents keep working while this Mac sleeps or goes offline.
// The Mac's own sign-ins are never read, copied or changed.
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  renameSync,
  chmodSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const home = homedir();
const PATH =
  home + "/.local/bin:/opt/homebrew/bin:/usr/local/bin:" + process.env.PATH;
const bins = {
  codex: process.env.AIR_CODEX_BIN || "codex",
  claudeAgent: process.env.AIR_CLAUDE_BIN || "claude",
};
export const root = () =>
  resolve(process.env.AIR_CLOUD_AUTH || join(".state", "cloud"));
const codexHome = () => join(root(), "codex");
const claudeFile = () => join(root(), "claude-token");
const DAY = 86400000;

function writePrivate(file, data) {
  mkdirSync(root(), { recursive: true, mode: 0o700 });
  writeFileSync(file + ".tmp", data, { mode: 0o600 });
  renameSync(file + ".tmp", file);
  chmodSync(file, 0o600);
}
function codexAuth() {
  try {
    const file = join(codexHome(), "auth.json");
    if (statSync(file).mode & 0o077) chmodSync(file, 0o600);
    const auth = JSON.parse(readFileSync(file, "utf8"));
    return auth?.tokens?.refresh_token ? auth : null;
  } catch {
    return null;
  }
}
function claudeToken() {
  try {
    const t = readFileSync(claudeFile(), "utf8").trim();
    return /^sk-ant-oat01-[\w-]{20,}$/.test(t) ? t : null;
  } catch {
    return null;
  }
}
export function status() {
  return { codex: !!codexAuth(), claudeAgent: !!claudeToken() };
}
export function disconnect(agent) {
  if (agent === "codex") rmSync(codexHome(), { recursive: true, force: true });
  else if (agent === "claudeAgent") rmSync(claudeFile(), { force: true });
  else throw Error("Unknown agent");
}

// ---- Codex: official app-server login and refresh, in Air's own CODEX_HOME.
function appServer() {
  mkdirSync(codexHome(), { recursive: true, mode: 0o700 });
  const config = join(codexHome(), "config.toml");
  if (!existsSync(config))
    writeFileSync(config, 'cli_auth_credentials_store = "file"\n', {
      mode: 0o600,
    });
  const proc = spawn(bins.codex, ["app-server"], {
    env: { ...process.env, PATH, CODEX_HOME: codexHome(), NO_COLOR: "1" },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const waiting = new Map();
  const listeners = new Set();
  let id = 0,
    buf = "";
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    for (let i; (i = buf.indexOf("\n")) >= 0;) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id != null && waiting.has(msg.id)) {
        const [ok, fail] = waiting.get(msg.id);
        waiting.delete(msg.id);
        msg.error
          ? fail(Error(msg.error.message || "Codex error"))
          : ok(msg.result);
      } else if (msg.method) for (const l of listeners) l(msg);
    }
  });
  const closed = new Promise((ok) => proc.once("close", ok));
  closed.then(() => {
    for (const [, fail] of waiting.values()) fail(Error("Codex stopped"));
    waiting.clear();
  });
  proc.stdin.on("error", () => {});
  const request = (method, params) =>
    new Promise((ok, fail) => {
      waiting.set(++id, [ok, fail]);
      proc.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  const ready = new Promise((ok, fail) => {
    proc.once("error", () => fail(Error("Install Codex first.")));
    proc.once("spawn", ok);
  }).then(async () => {
    await request("initialize", {
      clientInfo: { name: "t3-air", version: "0.4.0" },
    });
    proc.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
  });
  return {
    ready,
    request,
    on: (fn) => listeners.add(fn),
    closed,
    stop: () => proc.kill(),
  };
}

// Refresh in one place (here) so cloud computers never rotate the token
// themselves. Codex refreshes after about eight days; keep copies younger.
export async function freshCodex(maxAge = 3 * DAY) {
  let auth = codexAuth();
  if (!auth) throw Error("Connect Codex for cloud in Air → Settings.");
  const age = Date.now() - Date.parse(auth.last_refresh || 0);
  if (!(age < maxAge)) {
    const app = appServer();
    try {
      await app.ready;
      const r = await Promise.race([
        app.request("account/read", { refreshToken: true }),
        new Promise((_, fail) =>
          setTimeout(() => fail(Error("timeout")), 30000),
        ),
      ]);
      if (!r?.account) throw Error();
    } catch {
      throw Error(
        "Codex cloud sign-in expired. Reconnect it in Air → Settings.",
      );
    } finally {
      app.stop();
    }
    auth = codexAuth();
    if (!auth || !(Date.now() - Date.parse(auth.last_refresh || 0) < maxAge))
      throw Error(
        "Codex cloud sign-in expired. Reconnect it in Air → Settings.",
      );
  }
  return auth;
}

// Environment for one cloud computer. Sent as an ephemeral Modal secret, never
// on a command line or in Air's state.
export async function cloudEnv(agent) {
  if (agent === "codex")
    return {
      AIR_CODEX_AUTH: Buffer.from(JSON.stringify(await freshCodex())).toString(
        "base64",
      ),
    };
  const token = claudeToken();
  if (!token) throw Error("Connect Claude Code for cloud in Air → Settings.");
  return { CLAUDE_CODE_OAUTH_TOKEN: token };
}

// Script run on the cloud computer before T3 starts.
export function installScript(agent) {
  if (agent === "codex")
    return `set -e; umask 077; mkdir -p "$HOME/.codex"
test -n "$AIR_CODEX_AUTH"
printf %s "$AIR_CODEX_AUTH" | base64 -d > "$HOME/.codex/auth.json"
grep -qs cli_auth_credentials_store "$HOME/.codex/config.toml" || printf 'cli_auth_credentials_store = "file"\\n' >> "$HOME/.codex/config.toml"
codex login status 2>&1 | grep -qi chatgpt`;
  return `set -e; test -n "$CLAUDE_CODE_OAUTH_TOKEN"
test -f "$HOME/.claude.json" || printf '{"hasCompletedOnboarding":true}' > "$HOME/.claude.json"
claude auth status --json | grep -q '"loggedIn": *true'`;
}

// ---- Interactive connect flows. Only the sign-in link (and an optional
// one-time code prompt) reach the UI; tokens stay in this process.
const flows = new Map();
export function flow(agent) {
  const f = flows.get(agent);
  return f ? { url: f.url, needsCode: !!f.needsCode, error: f.error } : null;
}
export function flowsState() {
  return Object.fromEntries(
    ["codex", "claudeAgent"].map((a) => [a, flow(a)]).filter(([, v]) => v),
  );
}
const openUrl = (url) => {
  if (process.platform === "darwin" && !process.env.AIR_NO_BROWSER)
    spawn("/usr/bin/open", [url], { stdio: "ignore" }).on("error", () => {});
};

export async function connect(agent, onDone = () => {}) {
  if (flows.has(agent) && !flows.get(agent).error)
    throw Error("Sign-in already running.");
  flows.delete(agent);
  if (agent === "codex") return connectCodex(onDone);
  if (agent === "claudeAgent") return connectClaude(onDone);
  throw Error("Unknown agent");
}
export function cancel(agent) {
  flows.get(agent)?.stop?.();
  flows.delete(agent);
}
export function submitCode(agent, code) {
  const f = flows.get(agent);
  if (!f?.needsCode || !f.write) throw Error("No code requested.");
  if (!/^[\w#.~-]{4,512}$/.test(code)) throw Error("Check the code.");
  f.write(code + "\r");
  f.needsCode = false;
}

async function connectCodex(onDone) {
  const app = appServer();
  const f = { stop: () => app.stop() };
  flows.set("codex", f);
  const timer = setTimeout(
    () => finish("Sign-in timed out. Try again."),
    600000,
  );
  function finish(error) {
    clearTimeout(timer);
    app.stop();
    if (error) {
      if (flows.get("codex") === f) f.error = error;
    } else flows.delete("codex");
    onDone(error);
  }
  try {
    await app.ready;
    app.on((msg) => {
      if (msg.method !== "account/login/completed") return;
      if (msg.params?.success && codexAuth()) finish();
      else finish("Codex sign-in failed or was cancelled. Try again.");
    });
    const start = await app.request("account/login/start", { type: "chatgpt" });
    if (!/^https:\/\/auth\.openai\.com\//.test(start?.authUrl || ""))
      throw Error();
    f.url = start.authUrl;
    openUrl(f.url);
  } catch (e) {
    finish(
      e.message === "Install Codex first."
        ? e.message
        : "Codex sign-in could not start. Update Codex and try again.",
    );
    throw Error(f.error);
  }
  return {};
}

// `claude setup-token` is a terminal UI, so run it in a wide pseudo-terminal
// and read the one-year token from its final screen.
async function connectClaude(onDone) {
  // macOS ships expect. It gives the CLI a real terminal while Air talks to
  // it over plain pipes (macOS `script` refuses pipes).
  const proc = spawn(
    "/usr/bin/expect",
    [
      "-c",
      'log_user 1; set timeout -1; spawn -noecho /bin/sh -c {stty cols 1000 rows 60 2>/dev/null; exec "$AIR_SETUP_BIN" setup-token}; interact',
    ],
    {
      env: Object.fromEntries(
        Object.entries({
          ...process.env,
          PATH,
          TERM: "xterm-256color",
          COLUMNS: "1000",
          AIR_SETUP_BIN: bins.claudeAgent,
        }).filter(
          ([k]) =>
            !/^(CLAUDECODE|CLAUDE_CODE_|ANTHROPIC_)/.test(k) ||
            k === "CLAUDE_CONFIG_DIR",
        ),
      ),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const f = {
    stop: () => proc.kill(),
    write: (s) => proc.stdin.write(s),
  };
  flows.set("claudeAgent", f);
  proc.stdin.on("error", () => {});
  let screen = "",
    token;
  const timer = setTimeout(() => proc.kill(), 600000);
  const read = (chunk) => {
    screen = (screen + chunk).slice(-65536);
    // eslint-disable-next-line no-control-regex
    const text = screen.replace(
      /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[@-_]/g,
      "",
    );
    const url = text.match(
      /https:\/\/(?:claude\.ai|claude\.com|console\.anthropic\.com|platform\.claude\.com)\/[^\s"'<>]+/,
    );
    if (url && !f.url) {
      f.url = url[0];
    }
    if (/Paste code here/i.test(text) && !token) f.needsCode = true;
    const t = text.match(/sk-ant-oat01-[\w-]{20,}(?=\s)/);
    if (t && !token) {
      token = t[0];
      writePrivate(claudeFile(), token);
      proc.kill();
    }
  };
  proc.stdout.setEncoding("utf8").on("data", read);
  proc.stderr.setEncoding("utf8").on("data", read);
  proc.once("close", () => {
    clearTimeout(timer);
    if (token) {
      flows.delete("claudeAgent");
      onDone();
    } else if (flows.get("claudeAgent") === f) {
      f.error = "Claude sign-in stopped before it finished. Try again.";
      onDone(f.error);
    }
  });
  await new Promise((ok, fail) => {
    proc.once("spawn", ok);
    proc.once("error", () => fail(Error("Claude sign-in could not start.")));
  });
  return {};
}
