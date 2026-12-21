import { localAccounts, runLocal } from "./local-agent.mjs";
export { defaultModel } from "./local-agent.mjs";
import { verified, modelAccess, configureCodex } from "./modal-model.mjs";
import { ModalClient } from "modal";
import * as cloudAuth from "./cloud-auth.mjs";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { homedir } from "node:os";
const cli =
  process.env.BOAT_BIN || (existsSync(".bin/boat") ? ".bin/boat" : "boat");
const exec = promisify(execFile);
const forwards = new Map();
const endpoint = 3773;
const packages =
  "t3@0.1.17 @openai/codex@0.179.0 @anthropic-ai/claude-code@2.1.353";
let client;
function modal() {
  return (client ??= new ModalClient());
}
async function boat(...args) {
  try {
    return (await exec(cli, args, { timeout: 420000, maxBuffer: 18e6 })).stdout;
  } catch (e) {
    throw Error(
      e.code === "ENOENT"
        ? "Install the Boat CLI."
        : "Boat " +
            args[0] +
            " failed. Check your account and machine in Boat.",
    );
  }
}
export function resetAccount() {
  client?.close();
  client = undefined;
}
export async function accounts() {
  const configured = !!(
    (process.env.MODAL_TOKEN_ID && process.env.MODAL_TOKEN_SECRET) ||
    existsSync(process.env.MODAL_CONFIG_PATH || homedir() + "/.modal.toml")
  );
  const [connected, boatReady, local] = await Promise.all([
    configured && verified(),

    boat("status", "--json")
      .then((s) => !!JSON.parse(s).account.signedIn)
      .catch(() => false),
    localAccounts(),
  ]);
  return {
    local,
    cloud: cloudAuth.status(),
    modal: connected,
    boat: boatReady,
    modalInvalid: configured && !connected,
  };
}
const shellPath = 'export PATH="$HOME/.air/node_modules/.bin:$PATH"; ';
export const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
export const patchScript = `set -eu
cd "$HOME/project"
export GIT_INDEX_FILE=$(mktemp)
trap 'rm -f "$GIT_INDEX_FILE"' EXIT
git read-tree HEAD
git add -A -- . ':!.env' ':!.env.*' ':!**/.env' ':!**/.env.*'
git diff --cached --binary --no-ext-diff "$(cat "$HOME/.air-base")" -- . ':!.env' ':!.env.*' ':!**/.env' ':!**/.env.*' > "$GIT_INDEX_FILE.patch"
trap 'rm -f "$GIT_INDEX_FILE" "$GIT_INDEX_FILE.patch"' EXIT
test $(wc -c < "$GIT_INDEX_FILE.patch") -le 10000000
base64 < "$GIT_INDEX_FILE.patch" | tr -d '\n'`;
async function sb(m) {
  return modal().sandboxes.fromId(m.remote);
}
async function run(m, script) {
  const cmd = ["bash", "-lc", shellPath + script];
  if (m.provider === "boat") {
    // Encode the response so JSON lines and arbitrary terminal output cannot mix.
    const raw = await boat(
      "exec",
      m.remote,
      "--timeout",
      "400",
      "--",
      "bash",
      "-lc",
      "set -o pipefail; bash -lc " +
        quote(shellPath + script) +
        " | base64 -w0",
    );
    let out = raw.trim();
    try {
      const parsed = JSON.parse(out);
      out = parsed.stdout ?? parsed.data?.stdout ?? parsed.output ?? out;
    } catch {}
    if (!/^[A-Za-z0-9+/=\s]*$/.test(out))
      throw Error("Unexpected Boat response.");
    return Buffer.from(out, "base64").toString();
  }
  const p = await (await sb(m)).exec(cmd);
  const [code, out] = await Promise.all([
    p.wait(),
    p.stdout.readText(),
    p.stderr.readText(),
  ]);
  if (code !== 0)
    throw Error(
      "Remote command failed. Check the repository, T3 sign-in and workspace files.",
    );
  return out;
}
export async function provision(m, save) {
  if (m.provider === "modal") {
    const api = modal();
    let access;
    if (m.managed) {
      m.state = "Preparing model";
      save();
      access = await modelAccess(api);
      m.model = access.hostname;
      m.state = "Creating";
      save();
    }
    const app = await api.apps.fromName("t3-air", { createIfMissing: true });
    const image = api.images
      .fromRegistry("node:24-bookworm")
      .dockerfileCommands([
        "RUN apt-get update && apt-get install -y --no-install-recommends git curl ripgrep && rm -rf /var/lib/apt/lists/*",
        "RUN npm install -g " + packages + " && t3 --version",
        "RUN useradd -m -s /bin/bash air && cp -r /root/.t3 /home/air/ && chown -R air:air /home/air",
        "USER air",
        "ENV HOME=/home/air",
        "WORKDIR /home/air",
      ]);
    const codex = m.agent === "codex";
    const secrets = m.carry
      ? [await api.secrets.fromObject(await cloudAuth.cloudEnv(m.agent))]
      : m.auto && !m.managed && !m.local
        ? [
            await api.secrets.fromName(codex ? "air-codex" : "air-claude", {
              requiredKeys: [codex ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY"],
            }),
          ]
        : [];
    const machine = await api.sandboxes.create(app, image, {
      secrets,
      ...(access
        ? {
            outboundPolicy: access.outboundPolicy,
            env: {
              MODAL_PROXY_TOKEN: "air-placeholder",
              NODE_USE_SYSTEM_CA: "1",
              SSL_CERT_FILE: "/etc/ssl/certs/ca-certificates.crt",
            },
          }
        : {}),
      ...(m.idle ? { idleTimeoutMs: 1800000 } : {}),
      timeoutMs: m.hours * 3600000,
      cpu: 1,
      memoryMiB: 2048,
      encryptedPorts: [endpoint],
      command: ["sleep", "infinity"],
    });
    m.remote = machine.sandboxId;
  } else {
    const result = await boat(
      "new",
      "--json",
      "--no-env",
      "--ttl",
      String(m.hours * 3600),
      "--name",
      "Air " + m.id,
    );
    m.remote = result
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l))
      .find((e) => e.event === "ready")?.id;
    if (!/^bx_[\w-]+$/.test(m.remote))
      throw Error("Check Boat for a pending VM before retrying.");
  }
  m.until = Date.now() + m.hours * 3600000;
  save();
}
export async function setup(m, stage) {
  if (m.provider === "boat") {
    stage("Installing tools");
    await run(
      m,
      "set -e; if ! command -v npm >/dev/null; then sudo apt-get update -qq && sudo apt-get install -y npm; fi; mkdir -p ~/.air; npm install --prefix ~/.air node@24; npm install --prefix ~/.air " +
        packages +
        "; t3 --version",
    );
  }
  stage("Cloning repository");
  await run(
    m,
    'set -e; cd "$HOME"; test -d project/.git || GIT_TERMINAL_PROMPT=0 git clone https://github.com/' +
      m.repo +
      ".git project; test -f .air-base || git -C project rev-parse HEAD > .air-base",
  );
  stage("Starting T3");
  if (m.managed) {
    try {
      await run(m, configureCodex(m.model));
    } catch {
      throw Error(
        "Kimi verification failed. Check the t3-air-inference secret and Model API access, then retry setup.",
      );
    }
  } else if (m.carry) {
    stage("Signing in");
    try {
      await run(m, cloudAuth.installScript(m.agent));
    } catch {
      throw Error(
        (m.agent === "codex" ? "Codex" : "Claude Code") +
          " cloud sign-in was refused. Reconnect it in Air → Settings, then retry.",
      );
    }
  } else if (!m.local && m.auto && m.agent === "codex")
    await run(m, "printenv OPENAI_API_KEY | codex login --with-api-key");
  const start =
    'umask 077; cd "$HOME/project" && exec t3 serve --port 3773 --host ' +
    (m.provider === "boat" ? "127.0.0.1" : "0.0.0.0") +
    ' > "$HOME/.air-t3.log" 2>&1';
  if (
    !(
      await run(
        m,
        "curl -fsS http://127.0.0.1:3773/ >/dev/null 2>&1 && echo up || echo down",
      )
    ).includes("up")
  ) {
    if (m.provider === "boat")
      await boat(
        "exec",
        m.remote,
        "--detach",
        "--",
        "bash",
        "-lc",
        shellPath + start,
      );
    else await (await sb(m)).exec(["bash", "-lc", start]);
  }
  await run(
    m,
    'for i in {1..60}; do if curl -fsS http://127.0.0.1:3773/ >/dev/null 2>&1; then t3 environment name "Air ' +
      m.id +
      '" && t3 project add "$HOME/project" --title ' +
      quote(m.repo + " · " + m.id) +
      ' 2>"$HOME/.air-add.log" || grep -q ProjectAlreadyExistsError "$HOME/.air-add.log"; exit $?; fi; sleep 1; done; exit 1',
  );
}
async function address(m) {
  if (m.provider === "modal")
    return (await (await sb(m)).tunnels(30000))[endpoint].url;
  if (!forwards.has(m.id)) {
    const child = spawn(
      cli,
      ["forward", m.remote, "--remote", "3773", "--local", String(m.port)],
      { stdio: "ignore" },
    );
    forwards.set(m.id, child);
    const clear = () => {
      if (forwards.get(m.id) === child) forwards.delete(m.id);
    };
    child.on("error", clear).on("exit", clear);
  }
  const url = "http://127.0.0.1:" + m.port;
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    if (!forwards.has(m.id)) break;
    if (
      await fetch(url, { signal: AbortSignal.timeout(1200) })
        .then((r) => r.ok)
        .catch(() => false)
    )
      return url;
  }
  throw Error("Boat SSH tunnel unavailable.");
}
export async function environmentId(m) {
  const id = (await run(m, 'cat "$HOME/.t3/userdata/environment-id"')).trim();
  if (!/^[a-zA-Z0-9_-]{1,140}$/.test(id))
    throw Error("T3 could not identify this computer.");
  return id;
}
export async function pair(m) {
  const base = await address(m);
  const result = JSON.parse(
    await run(
      m,
      "t3 auth pairing create --ttl 5m --base-url " + quote(base) + " --json",
    ),
  );
  if (!result.credential) throw Error("Missing pairing code.");
  return { url: base + "/pair#token=" + encodeURIComponent(result.credential) };
}
export function commandScript(command) {
  return (
    'cd "$HOME/project" || exit 1; out=$(mktemp) || exit 1; trap \'rm -f "$out"\' EXIT; ' +
    "timeout -k 5 300 bash -c " +
    quote(command) +
    ' >"$out" 2>&1; code=$?; head -c 48000 "$out"; printf "\\n[exit %s]\\n" "$code"'
  );
}
export async function launch(m, signal, onCommand) {
  if (m.local)
    return runLocal(
      m,
      (command) => run(m, commandScript(command)),
      signal,
      onCommand,
    );

  const result = await run(
    m,
    messageScript(
      "start .",
      m.task,
      " --provider " + m.agent + " --model " + quote(m.model),
    ),
  );
  return threadId(JSON.parse(result).threadId);
}

function threadId(value) {
  if (
    typeof value !== "string" ||
    !/^[a-z0-9_][a-z0-9_:-]{0,255}$/i.test(value)
  )
    throw Error("T3 could not identify this chat.");
  return value;
}
function messageScript(command, text, options = "") {
  return (
    'cd "$HOME/project" && printf %s ' +
    quote(Buffer.from(text).toString("base64")) +
    " | base64 -d | t3 thread " +
    command +
    " - --json" +
    options
  );
}
// Keep reads scoped to this machine's project. Only show user-visible messages.
export function threadAccess(execute) {
  return {
    async threads(m) {
      const rows = JSON.parse(
        await execute(m, 'cd "$HOME/project" && t3 thread list --json'),
      );
      return rows.map((t) => ({
        id: threadId(t.threadId),
        title: String(t.title || "Untitled chat").slice(0, 120),
      }));
    },
    async readChat(m, id) {
      const { thread, messages, error } = JSON.parse(
        await execute(
          m,
          'cd "$HOME/project" && t3 thread show ' +
            quote(threadId(id)) +
            " --messages 50 --json",
        ),
      );
      if (thread.threadId !== id)
        throw Error("The selected chat is no longer available.");
      return {
        status: thread.status,
        pending: !!thread.pendingRequestCount,
        failed: !!error,
        messages: messages
          .filter(
            (x) =>
              ["user", "assistant"].includes(x.role) &&
              typeof x.text === "string",
          )
          .map(({ role, text }) => ({ role, text })),
      };
    },
    async startChat(m, text) {
      const flags =
        m.auto && !m.local
          ? " --provider " + m.agent + " --model " + quote(m.model)
          : "";
      const result = JSON.parse(
        await execute(m, messageScript("start .", text, flags)),
      );
      return threadId(result.threadId);
    },
    async sendChat(m, id, text) {
      const result = JSON.parse(
        await execute(m, messageScript("send " + quote(threadId(id)), text)),
      );
      if (result.threadId !== id) throw Error("Check T3 before sending again.");
    },
  };
}
export const { threads, readChat, startChat, sendChat } = threadAccess(run);

export async function patch(m) {
  return Buffer.from(await run(m, patchScript), "base64");
}
export async function stop(m) {
  if (m.provider === "modal") await (await sb(m)).terminate();
  else {
    await boat("stop", m.remote);
    forwards.get(m.id)?.kill();
  }
}
export async function resume(m) {
  await boat("resume", m.remote, "--ttl", String(m.hours * 3600), "--no-env");
}
export async function alive(m) {
  if (m.provider === "modal") return (await (await sb(m)).poll()) === null;
  return (await boat("list", "--json", "--filter", "r")).includes(m.remote);
}
export function cleanup() {
  for (const child of forwards.values()) child.kill();
  client?.close();
}
export async function linkLocal({ url }, baseDir = process.env.AIR_T3_HOME) {
  const pairUrl = new URL(url);
  const token = new URLSearchParams(pairUrl.hash.slice(1)).get("token");
  if (!token || /\s/.test(token)) throw Error("Invalid T3 pairing code");
  const command = exec(
    "./node_modules/.bin/t3",
    [
      "environment",
      "link",
      ...(baseDir ? ["--base-dir", baseDir] : []),
      "--from",
      "-",
      "--access",
      "approval-required",
    ],
    { timeout: 30000 },
  );
  command.child.stdin.on("error", () => {});
  command.child.stdin.end(pairUrl.origin + " " + token + "\n");
  try {
    const { stdout } = await command;
    if (!/1 of 1 linked|already linked/i.test(stdout)) throw Error();
  } catch {
    throw Error(
      "Cannot link. Check that the local T3 server is running, or use Settings → Environments in T3.",
    );
  }
}
