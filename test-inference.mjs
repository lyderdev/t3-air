import { air } from "./server.mjs";
import { threadAccess } from "./providers.mjs";
import { chromium } from "playwright-core";
import jsQR from "jsqr";
import path from "node:path";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import http from "node:http";
import { configureCodex } from "./modal-model.mjs";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import os from "node:os";
import { once } from "node:events";
import assert from "node:assert/strict";
import { createServer } from "node:net";
const home = mkdtempSync(os.tmpdir() + "/air-smoke-");
const binary = os.homedir() + "/.t3/runtime/versions/0.1.17/t3";
const env = {
  HOME: home,
  PATH: process.env.PATH,
  T3CODE_HOME: home + "/.t3",
  CODEX_HOME: home + "/.codex",
  MODAL_PROXY_TOKEN: "air-placeholder",
  LANG: "en_US.UTF-8",
};
const model = "sample.us-west.modal.direct";
const project = home + "/project";
mkdirSync(project);
const options = { env, cwd: project, timeout: 14000 };
let calls = 0;
const server = http.createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (req.url === "/v1/models")
    return res.end(JSON.stringify({ data: [{ id: model }] }));
  if (req.url !== "/v1/responses") {
    res.writeHead(404);
    res.end();
    return;
  }
  const input = JSON.parse(raw);

  if (
    input.model === model &&
    req.headers.authorization === "Bearer air-placeholder"
  )
    calls++;
  const output = {
    id: "msg_dummy" + calls,
    type: "message",
    role: "assistant",
    content: [
      { type: "output_text", text: "Local test passed", annotations: [] },
    ],
    status: "completed",
  };
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const obj of [
    {
      type: "response.created",
      response: { id: "resp_dummy" + calls, status: "in_progress" },
    },
    { type: "response.output_item.done", output_index: 0, item: output },
    {
      type: "response.completed",
      response: {
        id: "resp_dummy" + calls,
        status: "completed",
        output: [output],
        usage: { input_tokens: 4, output_tokens: 4, total_tokens: 8 },
      },
    },
  ])
    res.write("event: " + obj.type + "\ndata: " + JSON.stringify(obj) + "\n\n");
  res.end();
});
const exec = promisify(execFile);
const t3 = async (...args) => (await exec(binary, args, options)).stdout;
let child, helper, browser;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = String(probe.address().port);
  probe.close();
  await exec("git", ["init", "-q"], options);
  await exec(
    "bash",
    [
      "-c",
      configureCodex(model).replaceAll(
        "https://inference.us-west.modal.direct",
        "http://127.0.0.1:" + server.address().port,
      ),
    ],
    options,
  );
  child = spawn(binary, ["serve", "--host", "127.0.0.1", "--port", port], {
    env,
    cwd: home,
    stdio: "ignore",
  });
  await once(child, "spawn");
  for (let i = 0; i < 30; i++) {
    await delay(400);
    assert.equal(child.exitCode, null, "T3 server exited");
    if (
      await fetch("http://127.0.0.1:" + port)
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
  }
  await t3("project", "add", project);
  const result = JSON.parse(
    await t3(
      "thread",
      "start",
      ".",
      "Say hello",
      "--provider",
      "codex",
      "--model",
      model,
      "--json",
    ),
  );
  let reply;
  for (let attempt = 0; attempt < 24; attempt++) {
    await delay(500);
    const status = JSON.parse(
      await t3("thread", "show", result.threadId, "--json"),
    );
    if (status.error) throw Error(status.error);
    if (status.thread.status === "completed") {
      reply = status.messages.find((m) => m.role === "assistant")?.text;
      break;
    }
  }
  assert(
    calls > 0,
    "Missing local model request with expected model and placeholder",
  );
  assert.equal(reply, "Local test passed");
  console.log("T3 and Codex completed a thread with the local Modal stand-in.");
  // Drive the same T3 thread through Air, then through a clean phone-sized T3 session.
  const slot = createServer().listen(0, "127.0.0.1");
  await once(slot, "listening");
  const helperPort = slot.address().port;
  slot.close();
  const base = "http://127.0.0.1:" + port,
    origin = "http://127.0.0.1:" + helperPort;
  const dir = home + "/helper";
  mkdirSync(dir);
  const mid = "abcddcba";
  writeFileSync(
    dir + "/machines.json",
    JSON.stringify([
      {
        id: mid,
        provider: "modal",
        remote: "fixture",
        state: "Ready",
        repo: "demo/shop",
        agent: "codex",
        auto: true,
        model,
        sent: true,
        task: "Say hello",
        threadId: result.threadId,
        until: Date.now() + 3600000,
      },
    ]),
  );
  const backend = {
    ...threadAccess(
      async (_, script) =>
        (
          await exec("bash", ["-c", script], {
            ...options,
            env: { ...env, PATH: path.dirname(binary) + ":" + env.PATH },
          })
        ).stdout,
    ),
    accounts: async () => ({ local: {}, modal: true }),
    environmentId: async () =>
      readFileSync(home + "/.t3/userdata/environment-id", "utf8").trim(),
    pair: async () => {
      const pair = JSON.parse(
        await t3(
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
      return {
        url:
          "https://127.0.0.1:" +
          port +
          "/pair#token=" +
          encodeURIComponent(pair.credential),
      };
    },
  };
  helper = air({ port: helperPort, dir, backend });
  await once(helper, "listening");
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 720, height: 700 } });
  page.setDefaultTimeout(18000);
  await page.goto(origin);
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  const log = page.locator("#chatLog");
  await log.getByText("Local test passed").waitFor();
  assert.equal(await page.inputValue("#conversation"), result.threadId);
  await page.fill("#chatInput", "Can you check this again?");
  await page.locator("#chatSend").click();
  await log.getByText("Can you check this again?").waitFor();
  await log.getByText("Local test passed").nth(1).waitFor();
  console.log(
    "Air sent a follow-up to the original T3 thread and displayed its reply.",
  );
  await page.locator("#onPhone").click();
  await page.locator("#makeCode").click();
  await page.locator("#phoneCode").waitFor({ state: "visible" });
  const { pixels, width } = await page.locator("#phoneCode").evaluate((c) => ({
    width: c.width,
    pixels: Array.from(
      c.getContext("2d").getImageData(0, 0, c.width, c.height).data,
    ),
  }));
  const decoded = jsQR(new Uint8ClampedArray(pixels), width, width);
  assert(decoded, "Could not read QR code");
  const link = new URL(decoded.data);
  assert.equal(link.protocol, "https:");
  assert.equal(link.host, "127.0.0.1:" + port);
  assert.equal(
    link.pathname,
    "/" +
      (await backend.environmentId()) +
      "/" +
      encodeURIComponent(result.threadId),
  );
  assert(link.hash.startsWith("#token="));
  await page.locator("#closePhone").click();
  assert.equal(await page.locator("#phoneCode").evaluate((el) => el.width), 0);
  // Only the loopback test server needs HTTP. Production QR links require HTTPS.
  link.protocol = "http:";
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  phone.setDefaultTimeout(18000);
  await phone.goto(link.href);
  await phone
    .getByText("Can you check this again?", { exact: true })
    .first()
    .waitFor();
  await phone.getByRole("button", { name: "Expand composer" }).tap();
  const editor = phone
    .locator("textarea:visible,[contenteditable=true]:visible")
    .first();
  await editor.waitFor();
  await editor.fill("Sent from the phone");
  await phone
    .getByRole("button", { name: /^(Send message|Submit message)$/ })
    .tap();
  await page.bringToFront();
  await log.getByText("Sent from the phone").waitFor();
  await log.getByText("Local test passed").nth(2).waitFor();
  console.log(
    "QR paired a fresh mobile browser, sent a message and synced back to Air.",
  );
  await page.locator("#conversation").selectOption("new");
  await page.fill("#chatInput", "Start another conversation");
  await page.locator("#chatSend").click();
  await log.getByText("Start another conversation").waitFor();
  const separate = await page.inputValue("#conversation");
  assert.notEqual(separate, result.threadId);
  await page.locator("#conversation").selectOption(result.threadId);
  await log.getByText("Sent from the phone").waitFor();
  assert(!(await log.innerText()).includes("Start another conversation"));
  console.log("New chat kept its own history.");
} finally {
  await browser?.close();
  helper?.close();
  if (child?.pid && child.exitCode === null) {
    const stopped = once(child, "exit");
    child.kill();
    await stopped;
  }
  server.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
