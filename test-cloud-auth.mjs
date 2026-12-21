// Cloud sign-in tests with stand-in Codex and Claude CLIs. No real accounts.
import { strict as assert } from "node:assert";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  statSync,
  chmodSync,
  mkdirSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const dir = mkdtempSync(tmpdir() + "/air-cloud-");
const bin = dir + "/bin";
mkdirSync(bin);
const exe = (name, body) => {
  writeFileSync(bin + "/" + name, body);
  chmodSync(bin + "/" + name, 0o755);
  return bin + "/" + name;
};
const token = "sk-ant-oat01-" + "Ab3_-".repeat(18) + "xyz";
// Codex app-server stand-in: JSON lines over stdio, writes auth.json on login.
exe(
  "codex",
  `#!/usr/bin/env node
const fs=require("fs"),path=require("path");
const home=process.env.CODEX_HOME;
if(process.argv[2]==="login"){console.log(fs.existsSync(process.env.HOME+"/.codex/auth.json")?"Logged in using ChatGPT":"Not logged in");process.exit(0)}
const out=(o)=>process.stdout.write(JSON.stringify(o)+"\\n");
const auth=(t)=>fs.writeFileSync(path.join(home,"auth.json"),JSON.stringify({last_refresh:new Date(t).toISOString(),tokens:{access_token:"a",refresh_token:"r",id_token:"i",account_id:"x"}}));
let buf="";process.stdin.on("data",c=>{buf+=c;let i;while((i=buf.indexOf("\\n"))>=0){const m=JSON.parse(buf.slice(0,i));buf=buf.slice(i+1);
if(m.method==="initialize")out({id:m.id,result:{}});
if(m.method==="account/login/start"){out({id:m.id,result:{type:"chatgpt",loginId:"L",authUrl:"https://auth.openai.com/oauth/authorize?x=1"}});setTimeout(()=>{auth(Date.now());out({method:"account/login/completed",params:{loginId:"L",success:true}})},300)}
if(m.method==="account/read"){if(m.params.refreshToken){if(process.env.FAIL_REFRESH){out({id:m.id,error:{message:"refresh_token_reused"}});continue}auth(Date.now())}out({id:m.id,result:{account:{type:"chatgpt"}}})}
}});`,
);
// Claude setup-token stand-in: a terminal UI with colors, optional code prompt.
exe(
  "claude",
  `#!/bin/bash
if [ "$1" = "auth" ]; then [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ] && echo '{"loggedIn": true}' || echo '{"loggedIn": false}'; exit 0; fi
[ -t 0 ] || { echo "not a terminal"; exit 3; }
[ -n "$CLAUDECODE$ANTHROPIC_API_KEY" ] && { echo "leaked env"; exit 4; }
printf '\\033[1mBrowser didn\\x27t open? Use the url below to sign in:\\033[0m\\r\\n\\r\\nhttps://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz\\r\\n\\r\\n'
if [ -n "$ASK_CODE" ]; then printf 'Paste code here > '; read -r code; [ "$code" = "good-code#1" ] || exit 5; fi
sleep 0.3
printf '\\033[32m✓ Long-lived authentication token created successfully!\\033[0m\\r\\n\\r\\nYour OAuth token (valid for 1 year):\\r\\n\\r\\n\\033[33m${token}\\033[0m\\r\\n\\r\\nStore this token securely.\\r\\n'
sleep 5`,
);

process.env.AIR_CLOUD_AUTH = dir + "/cloud";
process.env.AIR_CODEX_BIN = bin + "/codex";
process.env.AIR_CLAUDE_BIN = bin + "/claude";
process.env.AIR_NO_BROWSER = "1";
process.env.CLAUDECODE = "1";
process.env.ANTHROPIC_API_KEY = "should-not-leak";
const auth = await import("./cloud-auth.mjs");
const until = async (fn, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await delay(50))
    if (fn()) return;
  throw Error("Timed out waiting");
};

assert.deepEqual(auth.status(), { codex: false, claudeAgent: false });
await assert.rejects(auth.cloudEnv("codex"), /Connect Codex/);

// Codex: separate home, official login API, URL shown, never the Mac's ~/.codex.
let done;
await auth.connect("codex", (e) => (done = e ?? "ok"));
assert.equal(
  auth.flow("codex").url,
  "https://auth.openai.com/oauth/authorize?x=1",
);
await until(() => done);
assert.equal(done, "ok");
assert.equal(auth.status().codex, true);
assert.equal(auth.flow("codex"), null);
const file = dir + "/cloud/codex/auth.json";
assert.equal(statSync(file).mode & 0o777, 0o600);
assert.match(readFileSync(dir + "/cloud/codex/config.toml", "utf8"), /"file"/);

// Refresh happens on the Mac before a copy leaves, so the cloud never rotates it.
const old = JSON.parse(readFileSync(file));
old.last_refresh = new Date(Date.now() - 5 * 86400000).toISOString();
writeFileSync(file, JSON.stringify(old));
const env = await auth.cloudEnv("codex");
const sent = JSON.parse(Buffer.from(env.AIR_CODEX_AUTH, "base64"));
assert(Date.now() - Date.parse(sent.last_refresh) < 60000, "refreshed");
old.last_refresh = new Date(Date.now() - 5 * 86400000).toISOString();
writeFileSync(file, JSON.stringify(old));
process.env.FAIL_REFRESH = "1";
await assert.rejects(auth.cloudEnv("codex"), /Reconnect it in Air/);
delete process.env.FAIL_REFRESH;
await auth.freshCodex();

// The install script writes the sign-in privately on the cloud computer.
const cloudHome = dir + "/cloudhome";
mkdirSync(cloudHome);
execFileSync("bash", ["-c", auth.installScript("codex")], {
  env: {
    PATH: bin + ":" + process.env.PATH,
    HOME: cloudHome,
    ...(await auth.cloudEnv("codex")),
  },
});
assert.equal(statSync(cloudHome + "/.codex/auth.json").mode & 0o777, 0o600);
assert.equal(
  JSON.parse(readFileSync(cloudHome + "/.codex/auth.json")).tokens
    .refresh_token,
  "r",
);
assert.throws(() =>
  execFileSync("bash", ["-c", auth.installScript("codex")], {
    env: { PATH: bin + ":" + process.env.PATH, HOME: dir + "/empty" },
    stdio: "ignore",
  }),
);

// Claude: setup-token in a pseudo-terminal, token captured exactly.
done = undefined;
await auth.connect("claudeAgent", (e) => (done = e ?? "ok"));
await until(() => done);
assert.equal(done, "ok");
assert.equal(readFileSync(dir + "/cloud/claude-token", "utf8"), token);
assert.equal(statSync(dir + "/cloud/claude-token").mode & 0o777, 0o600);
assert.deepEqual(await auth.cloudEnv("claudeAgent"), {
  CLAUDE_CODE_OAUTH_TOKEN: token,
});
execFileSync("bash", ["-c", auth.installScript("claudeAgent")], {
  env: {
    PATH: bin + ":" + process.env.PATH,
    HOME: cloudHome,
    CLAUDE_CODE_OAUTH_TOKEN: token,
  },
});
assert(existsSync(cloudHome + "/.claude.json"));

// Code-paste fallback.
auth.disconnect("claudeAgent");
assert.equal(auth.status().claudeAgent, false);
process.env.ASK_CODE = "1";
done = undefined;
await auth.connect("claudeAgent", (e) => (done = e ?? "ok"));
await until(() => auth.flow("claudeAgent")?.needsCode);
assert.match(auth.flow("claudeAgent").url, /^https:\/\/claude\.ai\/oauth/);
assert.throws(() => auth.submitCode("claudeAgent", "bad code with spaces"));
auth.submitCode("claudeAgent", "good-code#1");
await until(() => done);
assert.equal(done, "ok");
assert.equal(auth.status().claudeAgent, true);
delete process.env.ASK_CODE;

// Cancel leaves nothing behind.
auth.disconnect("codex");
await auth.connect("codex", () => {});
auth.cancel("codex");
await delay(500);
assert.equal(auth.status().codex, false);
assert.equal(auth.flow("codex"), null);

// Server: a "your plan" request runs entirely in the cloud when connected.
const { air } = await import("./server.mjs");
await auth.connect("codex", () => {});
await until(() => auth.status().codex);
const created = [];
const backend = {
  accounts: async () => ({
    modal: true,
    boat: true,
    local: { codex: false, claudeAgent: false },
    cloud: auth.status(),
  }),
  defaultModel: (agent, model) => (model === "default" ? "gpt-test" : model),
  provision: async (m) => {
    created.push({ ...m });
    m.remote = "mock-" + m.id;
    m.until = Date.now() + 3600000;
  },
  setup: async () => {},
  launch: async (m) => {
    assert(!m.local, "cloud task must not run on the Mac");
    return "thread-1";
  },
  stop: async () => {},
};
const port = 44987;
const state = dir + "/state";
const server = air({ port, dir: state, backend });
const key = readFileSync(state + "/key", "utf8");
const call = (path, body, headers) =>
  fetch("http://127.0.0.1:" + port + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  }).then(async (r) => ({ ok: r.ok, data: await r.json() }));
const agent = (b) => call("/agent", b, { authorization: "Bearer " + key });
const ui = (b) => call("/api", b, { origin: "http://127.0.0.1:" + port });
try {
  const ask = (extra) =>
    agent({
      op: "request",
      provider: "modal",
      repo: "octocat/Hello-World",
      hours: 1,
      tasks: ["Add a test"],
      agent: "codex",
      model: "default",
      local: true,
      ...extra,
    });
  let r = await ask();
  assert(r.ok, JSON.stringify(r.data));
  r = await ui({ op: "approve", id: r.data.requestId });
  assert(r.ok, JSON.stringify(r.data));
  await until(() => created.length === 1);
  assert.equal(created[0].carry, true);
  assert.equal(created[0].local, false);
  assert.equal(created[0].auto, true);
  assert.equal(created[0].model, "gpt-test");
  const list = await agent({ op: "list" });
  assert.equal(list.data.machines[0].cloudSignIn, true);
  const status = await ui({ op: "status" });
  await until(() => true);
  assert.equal(status.data.machines[0].carry, true);

  // Boat keeps the Mac path, which needs a Mac sign-in.
  r = await ask({ provider: "boat" });
  r = await ui({ op: "approve", id: r.data.requestId });
  assert(!r.ok);
  assert.match(r.data.error, /Sign in to the selected provider/);

  // Claude without a cloud sign-in also falls back to the Mac path.
  auth.disconnect("claudeAgent");
  r = await ask({ agent: "claudeAgent" });
  r = await ui({ op: "approve", id: r.data.requestId });
  assert(!r.ok);

  // UI connect / disconnect endpoints.
  r = await ui({ op: "cloudConnect", agent: "nope" });
  assert(!r.ok);
  r = await ui({ op: "cloudDisconnect", agent: "codex" });
  assert(r.ok);
  assert.equal(auth.status().codex, false);
  r = await agent({ op: "cloudConnect", agent: "codex" });
  assert(!r.ok, "agents cannot start sign-in");
} finally {
  server.close();
}
console.log("Cloud sign-in tests passed");
process.exit(0);
