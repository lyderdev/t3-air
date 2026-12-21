import { air } from "./server.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { strict as assert } from "node:assert";
import http from "node:http";
import { configureCodex } from "./modal-model.mjs";
import { chromium } from "playwright-core";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  readFileSync as read,
  writeFileSync,
} from "node:fs";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { homedir, tmpdir } from "node:os";
import { createServer } from "node:net";
process.chdir(import.meta.dirname);
const home = mkdtempSync(tmpdir() + "/air-handoff-"),
  cwd = home + "/store";
mkdirSync(cwd);
const binary = homedir() + "/.t3/runtime/versions/0.1.17/t3";
const env = {
  HOME: home,
  PATH: process.env.PATH,
  T3CODE_HOME: home + "/.t3",
  CODEX_HOME: home + "/.codex",
  LANG: "en_US.UTF-8",
};
const run = async (cmd, ...args) =>
  (await promisify(execFile)(cmd, args, { cwd, env, timeout: 14000 })).stdout;
let calls = 0;
const server = http.createServer(async (req, res) => {
  req.resume();
  if (req.url === "/v1/models")
    return res.end(JSON.stringify({ data: [{ id: model }] }));
  if (req.url !== "/v1/responses") {
    res.writeHead(404);
    res.end();
    return;
  }
  calls++;
  const output = {
    id: "msg_dummy",
    type: "message",
    role: "assistant",
    content: [
      {
        type: "output_text",
        text: "I’ll run three tasks in parallel with Air. Approve below to start.",
        annotations: [],
      },
    ],
    status: "completed",
  };
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const obj of [
    {
      type: "response.created",
      response: { id: "resp_dummy", status: "in_progress" },
    },
    { type: "response.output_item.done", output_index: 0, item: output },
    {
      type: "response.completed",
      response: {
        id: "resp_dummy",
        status: "completed",
        output: [output],
        usage: { input_tokens: 4, output_tokens: 4, total_tokens: 8 },
      },
    },
  ])
    res.write("event: " + obj.type + "\ndata: " + JSON.stringify(obj) + "\n\n");
  res.end();
});
const model = "sample.us-west.modal.direct";
env.MODAL_PROXY_TOKEN = "air-placeholder";
let b, child, remote, helper, client;
const other = home + "/air",
  repo = other + "/store";
mkdirSync(repo, { recursive: true });
const env2 = {
  ...env,
  HOME: other,
  T3CODE_HOME: other + "/.t3",
  CODEX_HOME: other + "/.codex",
};
const run2 = async (...args) =>
  (
    await promisify(execFile)(binary, args, {
      cwd: repo,
      env: env2,
      timeout: 14000,
    })
  ).stdout;
async function link(src, work, dest, cli) {
  const pair = JSON.parse(
    await cli(
      binary,
      "auth",
      "pairing",
      "create",
      "--ttl",
      "5m",
      "--base-url",
      dest,
      "--json",
    ),
  );
  const cp = spawn(
    binary,
    ["environment", "link", "--from", "-", "--access", "approval-required"],
    { env: src, cwd: work, stdio: ["pipe", "ignore", "ignore"] },
  );
  cp.stdin.end(dest + " " + pair.credential + "\n");
  const [code] = await once(cp, "exit");
  assert.equal(code, 0);
}
try {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = String(probe.address().port);
  probe.close();
  const base = "http://127.0.0.1:" + port;
  await run("git", "init", "-q");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await run(
    "bash",
    "-c",
    configureCodex(model).replaceAll(
      "https://inference.us-west.modal.direct",
      "http://127.0.0.1:" + server.address().port,
    ),
  );
  child = spawn(binary, ["serve", "--host", "127.0.0.1", "--port", port], {
    cwd,
    env,
    stdio: "ignore",
  });
  for (let i = 0; i < 35; i++) {
    await delay(350);
    if (
      await fetch(base)
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
  }
  await run(
    "git",
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--allow-empty",
    "-qm",
    "init",
  );
  await run(
    "git",
    "remote",
    "add",
    "origin",
    "https://github.com/acme/store.git",
  );
  await run("git", "clone", "-q", cwd, repo);
  await run(
    "git",
    "-C",
    repo,
    "remote",
    "set-url",
    "origin",
    "https://github.com/acme/store.git",
  );
  await run(binary, "project", "add", cwd);
  const sock = createServer().listen(0, "127.0.0.1");
  await once(sock, "listening");
  const port2 = String(sock.address().port);
  sock.close();
  const base2 = "http://127.0.0.1:" + port2;
  remote = spawn(binary, ["serve", "--host", "127.0.0.1", "--port", port2], {
    cwd: repo,
    env: env2,
    stdio: "ignore",
  });
  for (let i = 0; i < 35; i++) {
    await delay(320);
    if (
      await fetch(base2)
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
  }
  await run2("environment", "name", "Air 0fafa001");
  await run2("project", "add", repo);

  const pair = JSON.parse(
    await run(
      binary,
      "auth",
      "pairing",
      "create",
      "--ttl",
      "5m",
      "--base-url",
      base,
      "--json",
    ),
  );
  b = await chromium.launch({ channel: "chrome" });
  const p = await b.newPage({
    viewport: { width: 1160, height: 840 },
    deviceScaleFactor: 3,
    colorScheme: "light",
  });
  p.setDefaultTimeout(12000);

  const environmentId = read(
    other + "/.t3/userdata/environment-id",
    "utf8",
  ).trim();
  const spec = {
    provider: "modal",
    repo: "acme/store",
    local: true,
    agent: "codex",
    model: "default",
    hours: 1,
    tasks: ["Fix mobile navigation", "Test the checkout", "Review sign-in"],
  };
  const testDir = home + "/helper";
  mkdirSync(testDir);
  const slot = createServer().listen(0, "127.0.0.1");
  await once(slot, "listening");
  const port3 = slot.address().port;
  slot.close();
  const host = "http://127.0.0.1:" + port3;
  process.env.AIR_T3_HOME = env.T3CODE_HOME;
  let starts = 0;
  const backend = {
    accounts: async () => ({ modal: true, local: { codex: true } }),
    provision: async (m) => {
      if (++starts === 1) m.id = "0fafa001";
      m.remote = "fixture";
      m.until = Date.now() + 3600000;
    },
    setup: async () => {},
    launch: async () => "Done",
    pair: async () => ({}),
    linkLocal: async () => link(env, cwd, base2, (_, ...args) => run2(...args)),
    environmentId: async () => environmentId,
  };
  helper = air({ port: port3, dir: testDir, backend });
  await once(helper, "listening");
  client = new Client({ name: "air-chat-test", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["./mcp.mjs"],
      env: { ...env, AIR_STATE_DIR: testDir, PORT: String(port3) },
    }),
  );
  // Test-only same-origin stand-in for the T3 desktop protocol.
  await p.route("**/*", async (r) => {
    const { origin, pathname } = new URL(r.request().url());
    if (origin !== base) return r.abort();
    if (pathname === "/air")
      return r.fulfill({
        contentType: "text/html",
        body: read("./index.html"),
      });
    if (pathname === "/health" || pathname === "/api") {
      const r2 = await fetch(host + pathname, {
        method: r.request().method(),
        headers: { origin: host, "content-type": "application/json" },
        body: r.request().postData() ?? undefined,
      });
      const value = await r2.json();
      return r.fulfill({ status: r2.status, json: value });
    }
    return r.continue();
  });
  await p.goto(base + "/pair#token=" + encodeURIComponent(pair.credential));
  await p.waitForTimeout(2100);
  await p.addScriptTag({
    content: read("./sidebar.js", "utf8")
      .replace("http://127.0.0.1:4317", base)
      .replace('"/#inline"', '"/air#inline"')
      .replace('"/#handoff"', '"/air#handoff"'),
  });
  await p.waitForTimeout(1400);

  const editor = p
    .locator('[data-slot="composer-host"] [contenteditable=true]')
    .first();
  await editor.waitFor();
  await editor.fill("Use Air to get my store ready to launch.");
  await p.getByRole("button", { name: "Submit message" }).click();
  await p
    .getByText(/Approve below to start/)
    .first()
    .waitFor({ timeout: 18000 });
  const ask = await client.callTool({ name: "request_swarm", arguments: spec });
  assert.equal(ask.isError, false);
  assert.match(JSON.parse(ask.content[0].text).next, /Air card/);
  assert(calls > 0);
  const yes = p
    .frameLocator(".t3-air-approval")
    .getByRole("button", { name: "Start 3 computers" });
  await yes.waitFor();
  assert.equal(starts, 0);
  await yes.click();
  await p.locator(".t3-air-approval").waitFor({ state: "detached" });
  assert.equal(starts, 3);
  console.log(
    "MCP request, embedded approval and three isolated launches passed",
  );
  const from = new URL(p.url()).pathname.split("/")[1];
  const hand = p.getByRole("button", { name: "Hand off to cloud" });
  p.on("pageerror", (err) => console.log("error", err.message));
  await hand.click();
  const f = p.frameLocator("iframe[title='T3 Air workspaces']");
  await f.locator("#handBody button").first().waitFor();
  await f.locator('[data-act=selectAir][data-id="0fafa001"]').click();
  await f.locator("[data-act=linkAir]").click();
  await f.locator("#rememberAir").check();
  writeFileSync(cwd + "/air-local.txt", "unsaved edits");
  if (!process.env.FIRST) {
    // Model a previously remembered target for this project.
    await f.locator("#closeHand").click();
    await p.evaluate(
      ([from, id]) =>
        localStorage.setItem("airMove:" + from + ":acme/store", id),
      [from, environmentId],
    );
    await p.waitForTimeout(300);
  }
  const start = Date.now();
  if (!process.env.FIRST) await hand.click();
  else await f.locator("[data-act=sendAir]").click();
  await p
    .getByText("Thread moved from", { exact: false })
    .first()
    .waitFor({ timeout: 8000 });
  console.log("elapsed ms", Date.now() - start);
  const dest = await run2("thread", "list", "--json");

  if (!dest.includes("Use Air to get my store ready to launch."))
    throw Error("Move failed");
  const exported = await run(
    "/usr/bin/find",
    other,
    "-name",
    "air-local.txt",
    "-type",
    "f",
  );
  assert.equal(
    await p.evaluate(
      (from) => localStorage.getItem("airMove:" + from + ":acme/store"),
      from,
    ),
    environmentId,
  );
  assert(exported.trim(), "Missing uncommitted file");
  assert.equal(read(exported.trim().split("\n")[0], "utf8"), "unsaved edits");
} finally {
  await client?.close();
  helper?.close();
  server.close();
  await b?.close();
  if (remote?.pid && remote.exitCode === null) {
    const x = once(remote, "exit");
    remote.kill();
    await x;
  }
  if (child?.pid && child.exitCode === null) {
    const exit = once(child, "exit");
    child.kill();
    await exit;
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 4 });
}
