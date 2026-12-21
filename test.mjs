import { prepare, configureCodex } from "./modal-model.mjs";
import { air, repoForThread } from "./server.mjs";
import { patchScript, commandScript, quote } from "./providers.mjs";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync as exec } from "node:child_process";
import { chromium } from "playwright-core";
import { strict as assert } from "node:assert";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
const dir = mkdtempSync(tmpdir() + "/air-");
const port = 44981;
const origin = "http://127.0.0.1:" + port;
let local;
const launched = [];
const backend = {
  accounts: async () => ({ modal: true, boat: true, local }),
  provision: async (m) => {
    m.remote = "mock-" + m.id;
    m.until = Date.now() + 3600000;
  },
  setup: async () => {},
  launch: async (m, signal, progress) => {
    if (!m.local) return "mcp:from-task";
    launched.push(m.agent);
    progress(1);
    if (m.task === "wait") await delay(20000, undefined, { signal });
    return "Private result <script>bad()</script>";
  },
  threads: async () => [{ id: "mcp:from-task", title: "Cloud task" }],
  readChat: async () => ({
    status: "completed",
    messages: [{ role: "assistant", text: "A remote response" }],
  }),
  stop: async () => {},
  alive: async () => true,
  pair: async () => ({ url: "https://example.org/pair#token=fake" }),
  linkLocal: async () => {},
  environmentId: async () => "test-air",
  patch: async () =>
    Buffer.from(
      "diff --git a/air-check.txt b/air-check.txt\nnew file mode 100644\n--- /dev/null\n+++ b/air-check.txt\n@@ -0,0 +1 @@\n+<script>bad()</script>\n",
    ),
};
const server = air({ port, dir, backend });
let browser, client;
try {
  const project = dir + "/project";
  mkdirSync(project);
  const git = (...args) =>
    exec("git", args, { cwd: project }).toString().trim();
  git("init", "-q");
  writeFileSync(project + "/one", "before");
  git("add", "one");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "-qm",
    "test",
  );
  writeFileSync(dir + "/.air-base", git("rev-parse", "HEAD"));
  writeFileSync(project + "/one", "after");
  writeFileSync(project + "/two", Buffer.from([0, 5, 4, 0]));
  writeFileSync(project + "/.env", "hidden-secret");
  const patch = Buffer.from(
    exec("bash", ["-c", patchScript], {
      env: { ...process.env, HOME: dir },
    }).toString(),
    "base64",
  );
  assert.match(patch.toString(), /GIT binary patch/);
  assert(!patch.includes("hidden-secret"));
  assert.equal(git("diff", "--cached"), "");
  git("restore", "one");
  rmSync(project + "/two");
  exec("git", ["apply", "-"], { cwd: project, input: patch });
  assert.equal(readFileSync(project + "/one", "utf8"), "after");
  assert.equal(
    exec("bash", ["-c", "printf %s " + quote("abc' $HOME")]).toString(),
    "abc' $HOME",
  );
  // The host may not have GNU timeout installed. Exercise quoting and the
  // remote script's status handling without a cloud account.
  const testRemote = exec(
    "bash",
    [
      "-c",
      'timeout(){ shift 3; "$@"; }; ' +
        commandScript("printf '%s' 'cloud test' >&2; exit 9"),
    ],
    { env: { ...process.env, HOME: dir } },
  ).toString();
  assert.match(testRemote, /cloud test\n\[exit 9\]/);
  mkdirSync(dir + "/userdata");
  writeFileSync(dir + "/userdata/environment-id", "local");
  exec("sqlite3", [
    dir + "/userdata/statev2.sqlite",
    "create table projection_projects (project_id,workspace_root);create table projection_threads(thread_id,project_id,worktree_path,deleted_at);insert into projection_projects values(1,'" +
      project +
      "');insert into projection_threads values('active',1,null,null)",
  ]);
  git("remote", "add", "origin", "git@github.com:example/read-me.git");
  assert.deepEqual(
    await repoForThread({ thread: "active", environment: "local" }, dir),
    { repo: "example/read-me" },
  );
  assert.deepEqual(
    await repoForThread({ thread: "active", environment: "remote" }, dir),
    {},
  );
  exec("sqlite3", [
    dir + "/userdata/statev2.sqlite",
    `create table orchestration_v2_projection_threads(thread_id,project_id,payload_json,default_provider,deleted_at);
    insert into orchestration_v2_projection_threads values('thread:import:123',1,'{}','codex',null);
    insert into orchestration_v2_projection_threads values('active',1,'{}','codex',1);`,
  ]);
  assert.deepEqual(
    await repoForThread(
      { thread: "thread:import:123", environment: "local" },
      dir,
    ),
    { repo: "example/read-me", agent: "codex" },
  );
  assert.deepEqual(
    await repoForThread({ thread: "active", environment: "local" }, dir),
    {},
  );
  exec("sqlite3", [
    dir + "/userdata/statev2.sqlite",
    "drop table orchestration_v2_projection_threads",
  ]);
  git(
    "remote",
    "set-url",
    "origin",
    "https://secret@example.org/fake/other.git",
  );
  assert.deepEqual(
    await repoForThread({ thread: "active", environment: "local" }, dir),
    {},
  );
  exec("sqlite3", [
    dir + "/userdata/statev2.sqlite",
    `alter table projection_threads add column model_selection_json; update projection_threads set model_selection_json='{"provider":"claudeAgent"}';`,
  ]);
  assert.deepEqual(
    await repoForThread({ thread: "active", environment: "local" }, dir),
    { agent: "claudeAgent" },
  );
  const info = {
    serving_mode: "shared",
    repo_id: "moonshotai/Kimi-K3",
    status: "live",
    requires_proxy_auth: true,
    service_url: "https://test.us-west.modal.direct",
  };
  let creates = 0,
    secret = 0;
  const mock = async (...args) => {
    if (args[1] === "list") return creates ? [{ name: "t3-air-kimi-k3" }] : [];
    if (args[1] === "create") {
      assert(args.includes("--shared"));
      creates++;
      return;
    }
    return info;
  };
  for (let i = 0; i < 2; i++) {
    const host = await prepare("dev", mock, async () => secret++);
    assert.equal(host, "test.us-west.modal.direct");
    const script = configureCodex(host);
    exec("bash", ["-n", "-c", script]);
    assert(script.includes('model_provider = "modal"'));
  }
  assert.equal(creates, 1);
  info.serving_mode = "dedicated";
  await assert.rejects(prepare("dev", mock, async () => secret++));
  assert.equal(secret, 2);
  console.log("Repository lookup and simulated Modal authentication passed");
  console.log("Git round trip passed");
  const request = async (body, src = origin) =>
    fetch(origin + "/api", {
      method: "POST",
      headers: { origin: src, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await request({ op: "status" }, "https://example.org")).status,
    403,
  );
  assert.equal(
    (await request({ op: "create", repo: "bad;touch" })).status,
    400,
  );
  const swarm = {
    repo: "example/project",
    provider: "modal",
    tasks: ["task a", "task b"],
    hours: 1,
    agent: "codex",
    model: "gpt-5.4",
  };
  client = new Client({ name: "air-tests", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["mcp.mjs"],
      env: { ...process.env, PORT: String(port), AIR_STATE_DIR: dir },
    }),
  );
  const result = await client.callTool({
    name: "request_swarm",
    arguments: swarm,
  });
  assert.equal(result.isError, false);
  const status = async () => await (await request({ op: "status" })).json();
  assert.equal((await status()).machines.length, 0);
  const oldPath = process.env.PATH;
  writeFileSync(
    dir + "/uv",
    "#!/bin/sh\necho 'Enter this code: DEMO-0101' >&2\necho 'private-test-output'\nsleep 1\n",
    { mode: 0o700 },
  );
  try {
    process.env.PATH = dir + ":" + oldPath;
    assert.equal(
      (await request({ op: "connect", provider: "modal" })).status,
      200,
    );
  } finally {
    process.env.PATH = oldPath;
  }
  let login = await status();
  for (let i = 0; i < 40 && !login.modalCode; i++) {
    await delay(50);
    login = await status();
  }
  assert.equal(login.modalCode, "DEMO-0101");
  assert(!JSON.stringify(login).includes("private-test-output"));
  const agentStatus = await client.callTool({
    name: "list_workspaces",
    arguments: {},
  });
  assert(!JSON.stringify(agentStatus).includes("DEMO-0101"));
  await delay(1100);
  assert.equal((await status()).modalCode, undefined);
  console.log(
    "Temporary sign-in code stays in the user UI and clears on completion",
  );
  console.log("MCP approval boundary passed");
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.setDefaultTimeout(4500);
  page.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  page.on("dialog", (d) => d.accept());
  await page.goto(origin);
  const click = (name) =>
    page
      .getByRole("button", { name, exact: true })
      .first()
      .click({ timeout: 4000 });
  await click("Start 2 computers");
  await page.waitForSelector(".Ready", { timeout: 4000 });
  assert.equal((await status()).machines.length, 2);
  await click("Link locally");
  await click("Link");
  await page.waitForSelector("text=Relink", { timeout: 4000 });
  await click("Start task");
  await click("Start");
  await page.waitForSelector("text=Sent to T3", { timeout: 4000 });
  await click("Chat");
  await page.locator("#chatLog").getByText("A remote response").waitFor();
  assert.equal(await page.inputValue("#conversation"), "mcp:from-task");
  await click("Back to workspaces");
  await click("Open T3 ↗");
  await page.waitForSelector("#detail:not([hidden])");
  await click("Close");
  const download = page.waitForEvent("download", { timeout: 4000 });
  await click("Save changes to Mac");
  await download;
  await click("Close");
  await click("Stop");
  await click("Stop machine");
  await page.waitForSelector("text=Forget", { timeout: 4000 });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await click("New task");
  await page.fill("#repo", "https://github.com/acme/demo.git");
  await click("Workspace only");
  await click("Review launch →");
  assert.match(await page.locator("#review").innerText(), /No task will start/);
  await click("Launch 1 machine");
  await page.waitForSelector("text=acme/demo", { timeout: 4000 });
  const machine = (await status()).machines.find((m) => m.repo === "acme/demo");
  assert(machine.managed && machine.auto);
  const control = (action, task) =>
    client.callTool({
      name: "request_workspace_action",
      arguments: { action, id: machine.id, task },
    });
  const stop = await control("stop");
  const stopId = JSON.parse(stop.content[0].text).requestId;
  assert(stopId);
  assert.equal((await status()).machines[0].state, "Ready");
  await (await request({ op: "dismiss", id: stopId })).json();
  assert.equal((await request({ op: "accept", id: stopId })).status, 400);
  const task = await control("task", "Fix only the README");
  const taskId = JSON.parse(task.content[0].text).requestId;
  assert.equal((await status()).machines[0].task, "");
  await page.reload();
  await page
    .locator("#requests")
    .getByRole("button", { name: "Start task" })
    .click();
  await page.waitForSelector("#list >> text=Fix only the README", {
    timeout: 3500,
  });
  assert.equal((await status()).machines[0].task, "Fix only the README");
  assert.equal((await request({ op: "accept", id: taskId })).status, 400);
  const agentToken = readFileSync(dir + "/key", "utf8");
  const direct = await fetch(origin + "/agent", {
    method: "POST",
    headers: {
      authorization: "Bearer " + agentToken,
      "content-type": "application/json",
    },
    body: JSON.stringify({ op: "stop", id: machine.id }),
  });
  assert.equal(direct.status, 400);
  for (const op of ["chats", "message", "chat", "phone"]) {
    const denied = await fetch(origin + "/agent", {
      method: "POST",
      headers: {
        authorization: "Bearer " + agentToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        op,
        id: machine.id,
        thread: "mcp:from-task",
        text: "no",
      }),
    });
    assert.equal(denied.status, 400);
  }
  for (const op of ["message", "chat", "phone"])
    assert.equal(
      (await request({ op, id: machine.id, thread: "unknown", text: "no" }))
        .status,
      400,
    );
  assert.equal((await status()).machines[0].state, "Ready");
  const decisions = JSON.parse(
    (await client.callTool({ name: "list_workspaces", arguments: {} }))
      .content[0].text,
  ).decisions;
  assert(decisions.find((d) => d.id === stopId && d.status === "declined"));
  assert(decisions.find((d) => d.id === taskId && d.status === "approved"));
  const expiring = JSON.parse(
    (await control("stop")).content[0].text,
  ).requestId;
  const now = Date.now;
  try {
    Date.now = () => now() + 16 * 60000;
    assert.equal((await request({ op: "accept", id: expiring })).status, 400);
  } finally {
    Date.now = now;
  }
  assert.equal((await status()).machines[0].state, "Ready");
  console.log("Agent approval, decline and replay protection passed");
  const specLocal = {
    ...swarm,
    model: "default",
    local: true,
    tasks: ["review"],
  };
  assert.equal((await request({ op: "create", ...specLocal })).status, 400);
  local = { codex: true, claudeAgent: true, preferred: "claudeAgent" };
  assert.equal(
    (await request({ op: "create", ...specLocal, managed: true })).status,
    400,
  );
  const localRequest = await client.callTool({
    name: "request_swarm",
    arguments: specLocal,
  });
  const localId = JSON.parse(localRequest.content[0].text).requestId;
  assert(localId);
  await page.evaluate(() => localStorage.removeItem("air"));
  await page.reload();
  await page.waitForSelector("#runtime[data-local=yes]", {
    state: "attached",
    timeout: 4000,
  });
  assert.equal(await page.inputValue("#auth"), "claudeAgent");
  await page.locator(".decision").waitFor();
  assert.match(await page.locator(".decision").innerText(), /Codex/);
  assert.deepEqual(launched, []);
  await click("Start computer");
  await page.waitForSelector(".reply", { timeout: 4000 });
  assert.deepEqual(launched, ["codex"]);
  assert.equal((await request({ op: "approve", id: localId })).status, 400);
  await page.locator(".reply summary").first().click();
  assert.match(await page.locator(".reply p").first().innerText(), /<script>/);
  assert(
    !JSON.stringify(
      await client.callTool({ name: "list_workspaces", arguments: {} }),
    ).includes("Private result"),
  );
  await click("New task");
  await page.fill("#repo", "acme/demo");
  await page.fill("#tasks", "wait");
  await click("Continue to setup →");
  await page.locator("label.choice").filter({ hasText: "Boat" }).click();
  await click("Review launch →");
  assert.match(
    await page.locator("#review").innerText(),
    /Claude Code on this Mac/,
  );
  await click("Launch 1 machine");
  await page.waitForSelector('[data-act="cancel"]', { timeout: 4000 });
  assert.deepEqual(launched, ["codex", "claudeAgent"]);
  assert.equal((await status()).machines[0].provider, "boat");
  assert.equal(
    (await request({ op: "phone", id: (await status()).machines[0].id }))
      .status,
    400,
  );
  await click("Stop agent");
  await page
    .locator("#detail button")
    .filter({ hasText: "Stop agent" })
    .click();
  await page.waitForSelector("text=Local agent stopped", { timeout: 4000 });
  assert.equal((await status()).machines[0].sent, undefined);
  await client.callTool({
    name: "request_swarm",
    arguments: { ...swarm, tasks: ["review"] },
  });
  await page.reload();
  await page.locator(".decision details summary").first().click();
  await click("Use Codex on this Mac");
  assert.deepEqual(launched, ["codex", "claudeAgent"]);
  await page.locator("#confirm").click();
  await page.waitForFunction(
    () => document.querySelectorAll(".reply").length === 2,
    null,
    { timeout: 4500 },
  );
  assert.deepEqual(launched, ["codex", "claudeAgent", "codex"]);
  await page.setViewportSize({ width: 390, height: 844 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await click("Chat");
  await page
    .locator("#chatLog")
    .getByText("Private result", { exact: false })
    .first()
    .waitFor();
  assert.equal(await page.locator("#chatLog script").count(), 0);
  assert(await page.locator("#onPhone").isHidden());
  await page.fill("#chatInput", "Check that again");
  await page.locator("#chatInput").press("Enter");
  await page.locator("#chatLog").getByText("Check that again").waitFor();
  assert.equal(await page.locator("#chatLog strong").count(), 2);
  assert.equal((await status()).machines[0].previous, undefined);
  await click("Back to workspaces");
  console.log(
    "Local sign-in selection, task consent, status privacy and cancellation passed",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await click("New task");
  await click("Add tests");
  await click("＋ Add another task");
  await page.getByLabel("Task 2", { exact: true }).fill("Line one\nLine two");
  await page.fill("#repo", "acme/demo");
  await click("Continue to setup →");
  await click("Review launch →");
  assert.equal(await page.locator("#reviewTasks li").count(), 2);
  assert.match(
    await page.locator("#reviewTasks li").last().innerText(),
    /Line one\nLine two/,
  );
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await click("← Edit setup");
  await click("← Back to tasks");
  await click("Remove task");
  assert.equal(await page.locator("#taskRows textarea").count(), 1);
  await page.setViewportSize({ width: 1280, height: 900 });
  console.log("Browser setup, review, mobile and multiline tasks passed");
  await page.goto(origin + "/welcome");
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      window.setupCopy = text;
    };
  });
  const setupLink = page.getByRole("link", {
    name: "Add into T3Code",
    exact: true,
  });
  assert.equal(await setupLink.count(), 3);
  await page.locator(".cta .btn").first().click();
  await click("Copy setup prompt");
  const prompt = await page.locator("#prompt").innerText();
  assert.equal(await page.evaluate(() => window.setupCopy), prompt);
  assert(prompt.includes(origin + "/t3-air-source.zip"));
  assert.match(prompt, /SETUP.md/);
  const zipDownload = page.waitForEvent("download");
  await page.locator("#download").click();
  const file = await zipDownload;
  assert.equal(file.suggestedFilename(), "t3-air-source.zip");
  assert.deepEqual(
    readFileSync(await file.path()),
    readFileSync("t3-air-source.zip"),
  );
  const contents = exec("unzip", ["-Z1", await file.path()], {
    encoding: "utf8",
  });
  assert.match(contents, /^t3-air\/SETUP.md$/m);
  assert.doesNotMatch(
    contents,
    /\.state|\.bin\/|node_modules|\.env|\.omc|\.a5c/,
  );
  await page.keyboard.press("Escape");
  await page.locator(".intro").waitFor();
  await page.setViewportSize({ width: 375, height: 720 });
  await setupLink.first().click();
  await page.locator(".setup").waitFor();
  await page.reload();
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw Error("Blocked");
    };
  });
  await click("Copy setup prompt");
  assert.equal(await page.evaluate(() => getSelection().toString()), prompt);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.locator("#open-air").click();
  await page.waitForURL(origin + "/");
  await page.setViewportSize({ width: 1280, height: 900 });
  console.log(
    "Landing CTA, download, mobile layout and clipboard fallback passed",
  );
  // Stub platform sharing and clipboard so this test never sends a real link.
  const site = "https://t3-air.pages.dev/";
  const phone = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  phone.setDefaultTimeout(4000);
  await phone.route(site, (route) =>
    route.fulfill({ path: "welcome.html", contentType: "text/html" }),
  );
  await phone.addInitScript(() => {
    Object.defineProperty(navigator, "share", {
      value: async ({ url }) => {
        window.shared = url;
      },
    });
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    });
  });
  await phone.goto(site);
  await phone.locator(".cta .btn").first().tap();
  await phone.locator("#share-link").tap();
  assert.equal(await phone.evaluate(() => window.shared), site + "#setup");
  assert(await phone.locator("#open-air").isHidden());
  await phone.locator("#copy-link").tap();
  assert.equal(await phone.evaluate(() => window.copied), site + "#setup");
  await phone.locator("#show-prompt").tap();
  await phone.locator("#copy-setup").tap();
  assert(
    (await phone.evaluate(() => window.copied)).includes(
      site + "t3-air-source.zip",
    ),
  );
  await phone.close();
  console.log("Touch setup handoff, share and prompt passed");
  await page.route(origin + "/fixture", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<style>
        body{margin:0} header,.flex-1,aside{display:flex;align-items:center}
        header{height:44px;padding:0 12px}
        .flex-1{flex:1;min-width:0;gap:8px;padding-right:96px}
        nav{flex:1;overflow:hidden;white-space:nowrap}
        aside{position:fixed;right:12px;top:8px}
        aside button{width:32px;height:28px}
        .open .flex-1{padding-right:40px}
        .open aside button:not(:last-child){display:none}
      </style>
      <header data-chat-header><div class="flex-1 min-w-0">
        <nav>${"Very long thread title ".repeat(20)}</nav>
      </div></header>
      <aside><button>List</button><button>Split</button><button>Side</button></aside>
      <div data-slot="composer-host"><button aria-label="Attach files or a folder">+</button><div contenteditable="true" role="textbox"></div></div>`,
    }),
  );
  await page.goto(origin + "/fixture");
  await page.addScriptTag({
    content: readFileSync("sidebar.js", "utf8").replace(
      "http://127.0.0.1:4317",
      origin,
    ),
  });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const open of [true, false]) {
      await page.evaluate(
        (open) => document.body.classList.toggle("open", open),
        open,
      );
      const airButton = page.getByRole("button", {
        name: "T3 Air",
        exact: true,
      });
      const airBox = await airButton.boundingBox();
      const panelBox = await page.locator("aside").boundingBox();
      const hand = page.getByRole("button", { name: "Hand off to cloud" });
      const handBox = await hand.boundingBox();
      assert(
        airBox.x + airBox.width <= handBox.x &&
          handBox.x + handBox.width <= panelBox.x,
        "Hand off overlaps another header control",
      );
      await hand.click({ trial: true, timeout: 1500 });
      assert(
        airBox.x + airBox.width <= panelBox.x,
        "Air overlaps T3 panel controls",
      );
      for (const button of await page.locator("aside button:visible").all())
        await button.click({ trial: true, timeout: 1500 });
      await airButton.click({ trial: true, timeout: 1500 });
    }
  }
  const editor = page.getByRole("textbox");
  await editor.fill("/air swarm Review checkout");
  await editor.press("Enter");
  const frame = page.frameLocator('iframe[title="T3 Air workspaces"]');
  await frame.locator("#tasks").waitFor({ state: "visible", timeout: 5000 });
  assert.equal(await frame.locator("#tasks").inputValue(), "Review checkout");
  assert.equal(await editor.innerText().then((s) => s.trim()), "");
  const fclick = (name) =>
    frame
      .getByRole("button", { name, exact: true })
      .first()
      .click({ timeout: 4000 });
  await fclick("Settings");
  await frame.locator("#accounts").waitFor({ state: "visible" });
  assert.equal(await frame.locator("dialog").count(), 0);
  await fclick("Back to task");
  assert.equal(await frame.locator("#tasks").inputValue(), "Review checkout");
  await fclick("Draft in T3 →");
  await page.waitForFunction(
    () =>
      document
        .querySelector("[role=textbox]")
        .innerText.includes("Review checkout"),
    null,
    { timeout: 3500 },
  );
  assert.match(await editor.innerText(), /T3 Air/);
  assert.equal((await status()).requests.length, 0);
  await editor.fill("Don’t send this draft");
  await click("Hand off to cloud");
  await frame
    .locator("#handBody")
    .getByText(/Open a saved chat/)
    .waitFor({ timeout: 4000 });
  await fclick("Close handoff");
  await page
    .locator('iframe[title="T3 Air workspaces"]')
    .waitFor({ state: "hidden" });
  assert.equal(await editor.innerText(), "Don’t send this draft");
  await click("Cloud actions");
  await fclick("Fix failing tests");
  await fclick("Draft in T3 →");
  await frame.locator("#copyDraft").waitFor({ timeout: 4000 });
  assert.match(await frame.locator("#copyDraft").inputValue(), /test suite/);
  await fclick("Close T3 Air");
  assert.equal(await editor.innerText(), "Don’t send this draft");
  await click("T3 Air");
  await fclick("Settings");
  await frame.locator("#accounts").waitFor({ state: "visible", timeout: 4000 });
  await fclick("Close T3 Air");
  const normalAccounts = backend.accounts;
  await page.evaluate(() => localStorage.removeItem("air"));
  backend.accounts = async () => ({ modal: false, boat: false, local: {} });
  await editor.fill("");
  await click("T3 Air");
  await fclick("Add tests");
  await fclick("Connect Modal →");
  await frame.locator("#connectBox").waitFor({ state: "visible" });
  assert(await frame.locator("#settingsNext").isDisabled());
  assert.equal(await frame.locator("#auth").inputValue(), "managed");
  backend.accounts = normalAccounts;
  await fclick("Settings");
  await fclick("Check again");
  await fclick("Back to setup");
  await fclick("Save settings");
  assert.match(
    await frame.locator("#tasks").inputValue(),
    /Find missing tests/,
  );
  await fclick("Close T3 Air");
  console.log("First-run setup and reconnect preserve the task");
  console.log("T3 header, quick commands and draft preservation passed");
  await page.locator("dialog").waitFor({ state: "hidden" });
  await editor.fill("/air about");
  await editor.press("Enter");
  await frame.locator(".cta .btn").first().click();
  await fclick("Draft in T3 →");
  await page.waitForFunction(() =>
    document.querySelector("[role=textbox]").innerText.includes("SETUP.md"),
  );
  assert.equal(await editor.innerText(), prompt);
  await page.locator("dialog").waitFor({ state: "hidden" });
  await editor.fill("/air about");
  await editor.press("Enter");
  await frame.locator(".intro").waitFor();
  await editor.evaluate((el, text) => {
    el.innerText = text;
  }, prompt);
  await frame.locator(".cta .btn").first().click();
  await fclick("Draft in T3 →");
  await frame.locator("#copy-setup").waitFor({ state: "visible" });
  assert.equal(await editor.innerText(), prompt);
  await frame.locator("#open-air").click();
  await frame.locator("#tasks").waitFor({ state: "visible" });
  await fclick("Close T3 Air");
  assert.equal((await status()).requests.length, 0);
  console.log("About can draft setup, preserve existing text and open Air");
  // Clearing while the dialog is still closing is sometimes ignored.
  await page.locator("dialog").waitFor({ state: "hidden" });
  await editor.fill("");
  assert.equal((await editor.innerText()).trim(), "");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const approval = page.frameLocator(".t3-air-approval");
  const card = approval.locator(".decision");
  const waitForCard = () => card.waitFor({ timeout: 7500 });
  const waitForClear = () =>
    page
      .locator(".t3-air-approval")
      .waitFor({ state: "detached", timeout: 7500 });
  await client.callTool({ name: "request_swarm", arguments: specLocal });
  await waitForCard();
  assert.match(await card.innerText(), /example\/project/);
  assert.match(await card.innerText(), /1 hour/);
  await click("T3 Air");
  await frame.locator("#approvals .decision").waitFor();
  await fclick("Settings");
  await fclick("Back to approvals");
  await fclick("Close T3 Air");
  await card.getByRole("button", { name: "Start computer" }).click();
  await waitForClear();
  assert.equal(launched.at(-1), "codex");
  await control("stop");
  await waitForCard();
  assert.match(await card.innerText(), /deletes/);
  await card.getByRole("button", { name: "Decline" }).click();
  await waitForClear();
  await control("patch");
  await waitForCard();
  assert.match(await card.innerText(), /Your project files/);
  const event = page.waitForEvent("download");
  await card.getByRole("button", { name: "Save a copy" }).click();
  assert.match(
    (await event).suggestedFilename(),
    new RegExp("^air-" + machine.id + "-[0-9]+\\.patch$"),
  );
  await approval.locator(".changedFiles").waitFor();
  assert.match(
    await approval.locator(".changedFiles").innerText(),
    /air-check.txt/,
  );
  assert.equal(await approval.locator("pre script").count(), 0);
  assert.doesNotMatch(
    await approval.locator("#detail").innerText(),
    /git apply/,
  );
  await approval.getByRole("button", { name: "Review with agent" }).click();
  await waitForClear();
  assert.match(await editor.innerText(), /ask before applying/i);
  assert.doesNotMatch(await editor.innerText(), /script>/);
  assert.equal((await status()).requests.length, 0);
  await page.setViewportSize({ width: 390, height: 780 });
  await client.callTool({
    name: "request_swarm",
    arguments: { ...specLocal, tasks: ["<i>Review</i> without edits"] },
  });
  await control("stop");
  await waitForCard();
  await approval.getByText("All requests (2)", { exact: false }).waitFor();
  assert.equal(await card.locator("i").count(), 0);
  assert.equal(await card.count(), 1);
  assert(
    await card.evaluate(
      (el) => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await card.getByRole("button", { name: "Decline" }).click();
  await card.getByText("Stop this cloud computer?").waitFor();
  await card.getByRole("button", { name: "Decline" }).click();
  await waitForClear();
  assert.match(await editor.innerText(), /ask before applying/i);
  assert.equal((await status()).requests.length, 0);
  console.log(
    "Narrow chat, queued requests, settings, decline, one-click download and review draft passed",
  );
  assert.deepEqual(errors, []);
  console.log("Desktop and mobile UI with simulated providers passed");
} finally {
  await browser?.close();
  await client?.close();
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
