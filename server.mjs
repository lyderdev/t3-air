import http from "node:http";
import qrcode from "qrcode-generator";
import { randomUUID, randomBytes } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
} from "node:fs";
import { z } from "zod";
import { cliArgs } from "./modal-model.mjs";
import * as cloud from "./providers.mjs";
import * as cloudAuth from "./cloud-auth.mjs";
import { spawn, execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
const exec = promisify(execFile);
// Resolve one selected local thread. Never load messages or return paths, credentials or other remotes.
export async function repoForThread(
  { thread, environment },
  root = process.env.AIR_T3_HOME || homedir() + "/.t3",
) {
  if (typeof thread !== "string" || !/^[-a-z0-9_:]{1,140}$/i.test(thread))
    return {};
  try {
    const userdata = root + "/userdata/";
    if (
      readFileSync(userdata + "environment-id", "utf8").trim() !== environment
    )
      return {};
    for (const name of ["statev2.sqlite", "state.sqlite"]) {
      if (!existsSync(userdata + name)) continue;
      const query = async (sql) => {
        const { stdout } = await exec(
          "/usr/bin/sqlite3",
          ["-readonly", "-json", userdata + name, sql],
          { timeout: 1800 },
        );
        return JSON.parse(stdout.trim() || "[]")[0];
      };
      // Current T3 builds may keep the legacy tables alongside the new ones.
      // Resolve only the requested thread, preferring the current projection.
      const modern = await query(
        "select 1 from sqlite_master where type='table' and name='orchestration_v2_projection_threads'",
      );
      const suffix =
        " left join projection_projects p on p.project_id=t.project_id where t.thread_id='" +
        thread +
        "' limit 1";
      let row =
        modern &&
        (await query(
          "select t.deleted_at, t.default_provider as agent, coalesce(nullif(json_extract(t.payload_json,'$.worktreePath'),''),p.workspace_root) as root from orchestration_v2_projection_threads t" +
            suffix,
        ));
      if (!row) {
        const model = await query(
          "select 1 from pragma_table_info('projection_threads') where name='model_selection_json'",
        );
        row = await query(
          "select t.deleted_at," +
            (model
              ? "json_extract(t.model_selection_json,'$.provider')"
              : "null") +
            " as agent,coalesce(nullif(t.worktree_path,''),p.workspace_root) as root from projection_threads t" +
            suffix,
        );
      }
      if (!row) continue;
      if (row.deleted_at || !row.root) return {};
      const context = {};
      if (["claudeAgent", "codex"].includes(row.agent))
        context.agent = row.agent;
      const url = (
        await exec(
          "/usr/bin/git",
          ["config", "--local", "--get", "remote.origin.url"],
          { cwd: row.root, timeout: 1800 },
        ).catch(() => ({ stdout: "" }))
      ).stdout.trim();
      const match =
        /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9_-]+\/[a-z0-9_.-]+)$/i.exec(
          url,
        );
      if (match) context.repo = match[1].replace(/\.git$/i, "");
      return context;
    }
  } catch {}
  return {};
}
import { pathToFileURL } from "node:url";
export const spec = z.object({
  provider: z.enum(["boat", "modal"]),
  repo: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9_.-]{0,99}$/i),
  hours: z.union([1, 2, 4, 8].map((x) => z.literal(x))),
  tasks: z.array(z.string().trim().max(4000)).min(1).max(10),
  agent: z.enum(["codex", "claudeAgent"]),
  model: z.string().regex(/^[a-zA-Z0-9][\w.:-]{0,79}$/),
  local: z
    .boolean()
    .optional()
    .describe(
      "Use the user's own Codex or Claude Code plan. Runs in the cloud when a cloud sign-in is connected, otherwise from this Mac while it stays awake. Requires a task and explicit user approval.",
    ),
});
const pending = new Set([
  "Creating",
  "Preparing model",
  "Linking",
  "Installing tools",
  "Cloning repository",
  "Starting T3",
  "Signing in",
  "Stopping",
  "Resuming",
  "Sending task",
  "Running locally",
]);
export function air({ port = 4317, dir = ".state", backend = cloud } = {}) {
  const host = "127.0.0.1",
    origin = "http://" + host + ":" + port;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = dir + "/machines.json",
    keyfile = dir + "/key";
  if (!existsSync(keyfile))
    writeFileSync(keyfile, randomBytes(32).toString("hex"), { mode: 0o600 });
  const key = readFileSync(keyfile, "utf8");
  const machines = existsSync(file) ? JSON.parse(readFileSync(file)) : [];
  for (const m of machines) if (pending.has(m.state)) m.state = "Interrupted";
  function save() {
    writeFileSync(file + ".tmp", JSON.stringify(machines), { mode: 0o600 });
    renameSync(file + ".tmp", file);
  }
  const running = new Map();
  const sending = new Set();
  function localMessages(m) {
    return [
      ...(m.previous || []),
      ...(m.task ? [{ role: "user", text: m.task }] : []),
      ...(m.result ? [{ role: "assistant", text: m.result }] : []),
    ];
  }
  function nextTask(m, task) {
    delete m.previous;
    m.task = task;
    m.sent = false;
    delete m.threadId;
  }
  async function selectedThread(m, id) {
    if (!id || !(await backend.threads(m)).some((t) => t.id === id))
      throw Error("Chat unavailable. Reopen this workspace to choose a chat.");
    return id;
  }
  const requests = new Map(),
    outcomes = new Map(),
    loginError = {};
  function settle(id, result) {
    requests.delete(id);
    if (outcomes.size >= 100) outcomes.delete(outcomes.keys().next().value);
    outcomes.set(id, { id, ...result });
  }
  function expire() {
    for (const [id, r] of requests)
      if (r.expires < Date.now()) settle(id, { status: "expired" });
  }
  function allowed(m, kind) {
    if (m?.state === "Running locally") return kind === "stop";
    if (!m?.remote || pending.has(m.state)) return false;
    if (kind === "resume")
      return m.provider === "boat" && m.state === "Stopped";
    if (m.state === "Stopped") return false;
    if (kind === "stop" || kind === "patch") return true;
    if (kind === "retry") return ["Interrupted", "Failed"].includes(m.state);
    return (
      m.state === "Ready" &&
      (kind === "link" ||
        kind === "task" ||
        (kind === "send" && m.task && !m.sent))
    );
  }
  async function linkMachine(m) {
    const id = await backend.environmentId(m);
    await backend.linkLocal(await backend.pair(m));
    m.environmentId = id;
  }
  async function work(m, op) {
    const stage = (state) => {
      m.state = state;
      save();
    };
    const prior = m.state;
    delete m.error;
    try {
      if (op === "stop") {
        running.get(m.id)?.abort();
        stage("Stopping");
        await backend.stop(m);
        stage("Stopped");
        return;
      }
      if (op === "send") {
        if (m.local) {
          const controller = new AbortController();
          running.set(m.id, controller);
          delete m.result;
          m.commands = 0;
          stage("Running locally");
          try {
            const reply = await backend.launch(m, controller.signal, (n) => {
              m.commands = n;
            });
            if (controller.signal.aborted) return;
            m.result = reply;
          } catch (err) {
            if (controller.signal.aborted) return;
            throw err;
          } finally {
            if (running.get(m.id) === controller) running.delete(m.id);
          }
        } else {
          stage("Sending task");
          m.threadId = await backend.launch(m);
        }
        m.sent = true;
        stage("Ready");
        return;
      }
      if (op === "resume") {
        stage("Resuming");
        await backend.resume(m);
        m.until = Date.now() + m.hours * 3600000;
      }
      if (op === "retry") stage("Starting T3");
      if (op === "create") {
        stage("Creating");
        await backend.provision(m, save);
      }
      await backend.setup(m, stage);
      stage("Ready");

      if (m.autolink && op === "create" && !m.error) {
        try {
          stage("Linking");
          await linkMachine(m);
          m.linked = true;
        } catch {
          m.error =
            "Local link failed. Open T3 or choose Link locally to retry.";
        }
        stage("Ready");
      }
      if (m.auto && m.task && !m.sent && op === "create") {
        const linkError = m.error;
        await work(m, "send");
        if (linkError && !m.error) m.error = linkError;
      }
    } catch (e) {
      m.error = e.message.slice(0, 320);
      stage(
        prior === "Running locally"
          ? "Ready"
          : ["send", "stop", "resume"].includes(op)
            ? prior
            : "Failed",
      );
    }
  }
  const login = new Set();
  let modalCode;
  async function action(input, agent) {
    const { op, id } = input;
    expire();
    if (agent) {
      if (op === "list")
        return {
          machines: machines.map(
            ({
              id,
              provider,
              repo,
              state,
              until,
              sent,
              linked,
              group,
              local,
              carry,
              agent,
              task,
              error,
            }) => ({
              group,
              local: !!local,
              cloudSignIn: !!carry,
              agent,
              linked: !!linked,
              hasTask: !!task,
              needsAttention: !!error,
              id,
              provider,
              repo,
              state,
              until,
              sent,
            }),
          ),
          pending: [...requests.keys()],
          decisions: [...outcomes.values()],
        };
      if (!["request", "control"].includes(op) || requests.size >= 10)
        throw Error("Request unavailable");
      const requestId = randomUUID();
      const expires = Date.now() + 15 * 60 * 1000;
      if (op === "control") {
        const m = machines.find((m) => m.id === id);
        if (!allowed(m, input.action))
          throw Error("Action unavailable for this workspace.");
        if (
          [...requests.values()].some(
            (r) => r.target === id && r.action === input.action,
          )
        )
          throw Error("Already awaiting approval.");
        const task =
          input.action === "task"
            ? z.string().trim().min(1).max(4000).parse(input.task)
            : m.task;
        requests.set(requestId, {
          target: id,
          action: input.action,
          repo: m.repo,
          provider: m.provider,
          task,
          model: m.model,
          local: m.local,
          agent: m.agent,
          hours: m.hours,
          expires,
          expected: m.state,
          previous: m.task,
        });
      } else {
        const data = spec.parse(input);
        if (data.local && (input.managed || data.tasks.some((t) => !t)))
          throw Error(
            "Choose one sign-in and provide a task for each local agent.",
          );
        requests.set(requestId, {
          ...data,
          expires,
          managed:
            input.managed === true &&
            data.provider === "modal" &&
            data.agent === "codex",
        });
      }
      return {
        requestId,
        approval: origin,
        next: "Pending user approval. Ask the user to review the Air card above the T3 Code message box. If it is hidden, open Air → Approvals. Do not launch anything separately.",
      };
    }
    if (op === "status")
      return {
        machines: machines.map(({ previous, ...m }) => m),
        requests: [...requests],
        login: [...login],
        modalCode,
        loginError,
        cloudLogin: cloudAuth.flowsState(),
      };
    if (op === "context") return repoForThread(input);
    if (op === "accounts") return backend.accounts();
    if (op === "cloudConnect") {
      const agentName = z.enum(["codex", "claudeAgent"]).parse(input.agent);
      return cloudAuth.connect(agentName);
    }
    if (op === "cloudCancel") {
      cloudAuth.cancel(z.enum(["codex", "claudeAgent"]).parse(input.agent));
      return {};
    }
    if (op === "cloudCode") {
      cloudAuth.submitCode(
        z.enum(["codex", "claudeAgent"]).parse(input.agent),
        z.string().trim().parse(input.code),
      );
      return {};
    }
    if (op === "cloudDisconnect") {
      const agentName = z.enum(["codex", "claudeAgent"]).parse(input.agent);
      cloudAuth.cancel(agentName);
      cloudAuth.disconnect(agentName);
      return {};
    }
    if (op === "connect") {
      const modal = input.provider === "modal";
      const name = modal ? "modal" : "boat";
      delete loginError[name];
      if (login.has(name)) throw Error("Sign-in already running.");
      const proc = spawn(
        modal ? "uv" : existsSync(".bin/boat") ? ".bin/boat" : "boat",
        modal
          ? [...cliArgs, "token", "new", "--activate"]
          : ["login", "--wait", "--json"],
        {
          stdio: ["ignore", "pipe", modal ? "pipe" : "ignore"],
          env: {
            ...process.env,
            NO_COLOR: "1",
            PYTHONUNBUFFERED: "1",
            COLUMNS: "200",
          },
          timeout: 600000,
        },
      );
      if (modal) {
        // The CLI opens the browser itself. Only forward the short verification
        // code to the local UI, never the CLI output or a persistent token.
        for (const stream of [proc.stdout, proc.stderr]) {
          let tail = "";
          stream.on("data", (chunk) => {
            tail = (tail + chunk).slice(-4096);
            const code = tail.match(
              /Enter this code:[ \t]*([A-Za-z0-9-]{4,24})[\r\n]/,
            );
            if (code) modalCode = code[1];
          });
        }
      } else {
        let output = "",
          opened = false;
        proc.stdout.on("data", (chunk) => {
          output += chunk;
          if (opened) return;
          for (const line of output.split("\n")) {
            try {
              const obj = JSON.parse(line);
              const address = Object.values(obj).find(
                (x) =>
                  typeof x === "string" &&
                  /^https:\/\/([a-z0-9-]+\.)*boat\.dev\//i.test(x),
              );
              if (address && process.platform === "darwin") {
                opened = true;
                spawn("/usr/bin/open", [address], { stdio: "ignore" });
                break;
              }
            } catch {}
          }
        });
      }

      login.add(name);
      proc.once("close", (code) => {
        login.delete(name);
        if (modal) modalCode = undefined;
        if (code !== 0)
          loginError[name] =
            "Sign-in stopped or failed. Try again in Connections.";
        else if (modal) backend.resetAccount?.();
      });
      await new Promise((ok, fail) => {
        proc.once("spawn", ok);
        proc.once("error", () =>
          fail(Error("Install " + (modal ? "uv" : "the Boat CLI") + " first.")),
        );
      });
      return {};
    }
    if (op === "dismiss") {
      if (requests.has(id)) settle(id, { status: "declined" });
      return {};
    }
    if (op === "accept") {
      const r = requests.get(id);
      if (!r?.target) throw Error("Request expired or already handled.");
      const m = machines.find((m) => m.id === r.target);
      if (
        !allowed(m, r.action) ||
        m.state !== r.expected ||
        m.task !== r.previous
      ) {
        settle(id, { status: "stale" });
        throw Error("Workspace changed. Request the action again.");
      }
      settle(id, { status: "approved" });
      if (r.action === "task") {
        nextTask(m, r.task);
        void work(m, "send");
        return {};
      }
      try {
        return await action({ op: r.action, id: m.id }, false);
      } catch (e) {
        settle(id, { status: "failed" });
        throw e;
      }
    }
    if (op === "create" || op === "approve") {
      const { tasks, ...settings } = spec.parse(
        op === "approve" ? requests.get(id) : input,
      );
      // Only a human reviewing a manual launch can choose the Mac instead.
      if (op === "approve" && input.useMac === true) {
        if (requests.get(id)?.managed || settings.local)
          throw Error("Sign-in mode already selected.");
        settings.local = true;
      }
      const accounts = await backend.accounts();
      // A cloud sign-in lets "your plan" tasks run entirely on the cloud
      // computer, so they keep going while this Mac sleeps or goes offline.
      const carry =
        !!settings.local &&
        settings.provider === "modal" &&
        input.onMac !== true &&
        !!accounts.cloud?.[settings.agent];
      if (settings.local) {
        if (!carry && !accounts.local?.[settings.agent])
          throw Error(
            "Sign in to the selected provider in T3 Code, then check Connections.",
          );
        if (input.auto || input.managed || tasks.some((t) => !t))
          throw Error(
            "Local sign-in needs one task per machine and cannot use a cloud secret.",
          );
      }
      if (!accounts[settings.provider])
        throw Error("Connect " + settings.provider + " first.");

      if (
        machines.filter(
          (m) => m.state !== "Stopped" && (m.remote || pending.has(m.state)),
        ).length +
          tasks.length >
        10
      )
        throw Error("Stop a workspace first. Air allows ten at a time.");
      if (
        op === "approve" &&
        (!requests.has(id) || requests.get(id).expires < Date.now())
      )
        throw Error("Request expired");
      const managed =
        settings.provider === "modal" &&
        settings.agent === "codex" &&
        input.managed === true;
      if (op === "approve" && !!requests.get(id).managed !== managed)
        throw Error("Model selection changed. Request approval again.");
      const auto =
        !!settings.local ||
        managed ||
        (settings.provider === "modal" &&
          input.auto === true &&
          tasks.every((t) => t.length > 0));
      const idle = settings.provider === "modal" && input.idle === true;
      const group = randomUUID();
      if (op === "approve") settle(id, { status: "approved", group });
      const model = carry
        ? backend.defaultModel?.(settings.agent, settings.model) ||
          settings.model
        : settings.model;
      for (const task of tasks) {
        const m = {
          ...settings,
          ...(carry ? { local: false, carry: true, model } : {}),
          task,
          managed,
          autolink: op === "create" && input.autolink === true,
          auto,
          idle,
          id: randomUUID().slice(0, 8),
          group,
          port: Array.from({ length: 30000 }, (_, i) => 24300 + i).find(
            (p) => !machines.some((m) => m.port === p),
          ),
        };
        machines.unshift(m);
        void work(m, "create");
      }
      return { group };
    }
    const m = machines.find((m) => m.id === id);
    if (["chats", "chat", "message", "phone"].includes(op)) {
      if (
        !m?.remote ||
        (m.state !== "Ready" && !(m.local && m.state === "Running locally")) ||
        (m.until && m.until <= Date.now())
      )
        throw Error("This computer is unavailable. Check Workspaces.");
      const text =
        op === "message"
          ? z.string().trim().min(1).max(4000).parse(input.text)
          : null;
      if (m.local && input.thread === "mac" && op !== "phone") {
        if (op === "chat")
          return {
            messages: localMessages(m),
            status: m.state === "Running locally" ? "running" : "completed",
            failed: !!m.error,
          };
        if (op === "message") {
          if (m.state !== "Ready") throw Error("Wait for this task to finish.");
          const recent = localMessages(m).slice(-12);
          nextTask(m, text);
          m.previous = recent;
          void work(m, "send");
          return {};
        }
      }
      if (m.state !== "Ready")
        throw Error("Wait for the local task to finish.");
      if (op === "chats")
        return { threads: await backend.threads(m), selected: m.threadId };
      if (op === "phone") {
        if (m.provider !== "modal")
          throw Error("Phone pairing requires a Modal workspace.");
        const thread = input.thread
          ? await selectedThread(m, input.thread)
          : null;
        const env = thread ? await backend.environmentId(m) : null;
        const expires = Date.now() + 300000;
        const url = new URL((await backend.pair(m)).url);
        if (url.protocol !== "https:" || !url.hash.startsWith("#token="))
          throw Error("Phone pairing is unavailable.");
        if (thread)
          url.pathname =
            "/" + encodeURIComponent(env) + "/" + encodeURIComponent(thread);
        const qr = qrcode(0, "M");
        qr.addData(url.href);
        qr.make();
        const n = qr.getModuleCount();
        return {
          expires,
          rows: Array.from({ length: n }, (_, i) =>
            Array.from({ length: n }, (_, j) =>
              qr.isDark(i, j) ? "1" : "0",
            ).join(""),
          ),
        };
      }
      if (op === "chat") {
        const thread =
          input.thread === m.threadId && m.threadId
            ? m.threadId
            : await selectedThread(m, input.thread);
        return backend.readChat(m, thread);
      }
      if (op === "message") {
        if (sending.has(m.id)) throw Error("A message is already being sent.");
        sending.add(m.id);
        try {
          if (input.thread === "new") {
            const created = await backend.startChat(m, text);
            return { created };
          }
          const thread = await selectedThread(m, input.thread);
          const current = await backend.readChat(m, thread);
          if (current.pending)
            throw Error("Open T3 to review the pending request first.");
          if (m.state !== "Ready") throw Error("Computer unavailable.");
          await backend.sendChat(m, thread, text);
          return {};
        } finally {
          sending.delete(m.id);
        }
      }
      throw Error("Chat unavailable.");
    }
    if (m?.state === "Running locally") {
      if (op === "cancel") {
        running.get(m.id)?.abort();
        m.error =
          "Local agent stopped. Commands already sent may finish on the machine.";
        m.state = "Ready";
        save();
        return {};
      }
      if (op === "stop") {
        void work(m, op);
        return {};
      }
    }
    if (!m || pending.has(m.state))
      throw Error("Workspace unavailable or busy.");
    if (op === "remove" && (m.state === "Stopped" || !m.remote)) {
      machines.splice(machines.indexOf(m), 1);
      save();
      return {};
    }
    if (!m.remote) throw Error("No machine available.");
    if (op === "check") {
      if (!(await backend.alive(m))) {
        m.state = "Stopped";
        save();
      }
      return {};
    }
    if (op === "resume" && m.provider === "boat" && m.state === "Stopped") {
      void work(m, op);
      return {};
    }
    if (m.state === "Stopped") throw Error("Workspace stopped.");
    if (op === "link" && m.state === "Ready") {
      await linkMachine(m);
      m.linked = true;
      save();
      return {};
    }
    if (op === "pair" && m.state === "Ready") return backend.pair(m);
    if (op === "patch")
      return { data: (await backend.patch(m)).toString("base64") };
    if (
      op === "stop" ||
      (op === "retry" && ["Failed", "Interrupted"].includes(m.state)) ||
      (op === "send" && m.task && !m.sent && m.state === "Ready")
    ) {
      void work(m, op);
      return {};
    }
    throw Error("Action unavailable.");
  }
  return http
    .createServer(async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'self' t3code://app t3code-dev://app; base-uri 'none'",
      );
      if (req.headers.host !== host + ":" + port)
        return res.writeHead(403).end();
      if (req.method === "GET" && req.url === "/favicon.ico")
        return res.writeHead(204).end();
      if (req.method === "GET" && req.url === "/health") {
        expire();
        if (
          ["t3code://app", "t3code-dev://app"].includes(req.headers.origin) ||
          !req.headers.origin
        )
          res.setHeader(
            "Access-Control-Allow-Origin",
            req.headers.origin || "t3code://app",
          );
        return res.end(
          JSON.stringify({
            pending: requests.size,
            running: machines.filter((m) => m.state === "Ready").length,
          }),
        );
      }
      if (req.method === "GET" && req.url === "/t3-air-source.zip") {
        const zip = new URL("./t3-air-source.zip", import.meta.url);
        if (!existsSync(zip))
          return res.writeHead(404).end("Run npm run bundle first.");
        return res
          .writeHead(200, {
            "Content-Type": "application/zip",
            "Content-Disposition": 'attachment; filename="t3-air-source.zip"',
          })
          .end(readFileSync(zip));
      }
      if (req.method === "GET" && req.url === "/welcome")
        return res
          .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
          .end(readFileSync(new URL("./welcome.html", import.meta.url)));
      if (req.method === "GET" && req.url === "/")
        return res
          .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
          .end(readFileSync(new URL("./index.html", import.meta.url)));
      const agent =
        req.url === "/agent" && req.headers.authorization === "Bearer " + key;
      if (
        req.method !== "POST" ||
        (!agent && (req.url !== "/api" || req.headers.origin !== origin)) ||
        req.headers["content-type"] !== "application/json"
      )
        return res.writeHead(403).end();
      try {
        let body = "";
        req.setEncoding("utf8");
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 64000) throw Error("Request too large");
        }
        res.end(JSON.stringify(await action(JSON.parse(body), agent)));
      } catch (e) {
        res.writeHead(400).end(
          JSON.stringify({
            error:
              e instanceof z.ZodError
                ? "Check the repository, task count and model."
                : e.message,
          }),
        );
      }
    })
    .on("close", () => {
      for (const active of running.values()) active.abort();
    })
    .listen(port, host);
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const port = Number(process.env.PORT || 4317);
  air({ port }).on("listening", () =>
    console.log("T3 Air · http://127.0.0.1:" + port),
  );
  process.on("exit", cloud.cleanup);
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit());
}
