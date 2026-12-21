import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { OutboundPolicy, OutboundRoute } from "modal";

const exec = promisify(execFile);
const pinned = "modal==1.7.1";
export const cliArgs = ["tool", "run", "--from", pinned, "modal"];
const modelRepo = "moonshotai/Kimi-K3";
const name = "t3-air-kimi-k3";
const secretName = "t3-air-inference";
const gateway = "inference.us-west.modal.direct";
async function cli(...args) {
  try {
    const { stdout } = await exec("uv", [...cliArgs, ...args], {
      timeout: 45000,
      env: { ...process.env, NO_COLOR: "1" },
    });
    return args.includes("--json") ? JSON.parse(stdout) : null;
  } catch (e) {
    if (e.code === "ENOENT") throw Error("Install uv to enable Modal sign-in.");
    throw Error(
      "Modal could not complete " +
        args.slice(0, 2).join(" ") +
        ". Check your account and Model API permissions in Connections.",
    );
  }
}
export async function verified() {
  try {
    await cli("token", "info");
    return true;
  } catch {
    return false;
  }
}

// Keep the proxy credential inside the Modal SDK process. Only the name of the
// resulting Secret crosses back to Air. Never put the key on a command line.
const provisionSecret = `
from modal import Secret
from modal.workspace import Workspace
import sys
name,env=sys.argv[1:]
if not any(s.name == name for s in Secret.objects.list(environment_name=env)):
    tokens=Workspace.from_context().proxy_tokens
    token=tokens.create(name=name)
    try:
        if env and not any(t.token_id == token.token_id for t in tokens.list(environment_name=env)):
            tokens.allow(token.token_id, env)
        Secret.objects.create(name,{"AIR_BEARER": token.token_id+"."+token.token_secret},environment_name=env)
    except Exception:
        tokens.delete(token.token_id)
        raise
`;
async function ensureSecret(env) {
  try {
    await exec(
      "uv",
      [
        "run",
        "--no-project",
        "--with",
        pinned,
        "python",
        "-c",
        provisionSecret,
        secretName,
        env || "",
      ],
      { timeout: 60000 },
    );
  } catch {
    throw Error(
      "Modal could not set up the t3-air-inference secret. Check workspace proxy-token and Secret permissions.",
    );
  }
}
export async function prepare(
  env,
  invoke = cli,
  secret = ensureSecret,
  pause = wait,
) {
  const list = await invoke("endpoint", "list", "--json");
  if (!Array.isArray(list) || list.some((e) => !e.name))
    throw Error("Could not read Modal endpoints.");
  if (!list.some((e) => e.name === name)) {
    await invoke(
      "endpoint",
      "create",
      "--shared",
      "--model",
      modelRepo,
      "--name",
      name,
    );
  }
  for (let i = 0; i < 30; i++) {
    const info = await invoke("endpoint", "info", name, "--json");
    if (
      info.serving_mode !== "shared" ||
      info.repo_id !== modelRepo ||
      !info.requires_proxy_auth
    )
      throw Error(
        "The existing t3-air-kimi-k3 endpoint does not match the requested shared model.",
      );
    if (info.status === "live" && info.service_url) {
      const url = new URL(info.service_url);
      if (
        url.protocol !== "https:" ||
        !/^[-a-z0-9]+\.us-west\.modal\.direct$/.test(url.hostname)
      )
        throw Error("Unsupported Modal inference URL.");
      await secret(env);
      return url.hostname;
    }
    if (info.status !== "provisioning") break;
    await pause(2500);
  }
  throw Error(
    "Modal has not finished starting Kimi K3. Check Model APIs and retry.",
  );
}
let initializing;
export async function modelAccess(api) {
  const env = api.environmentName();
  initializing ??= prepare(env).finally(() => {
    initializing = undefined;
  });
  const hostname = await initializing;
  const secret = await api.secrets.fromName(secretName, {
    requiredKeys: ["AIR_BEARER"],
  });
  const outboundPolicy = new OutboundPolicy({
    allowTlsDecryption: true,
    routes: [
      OutboundRoute.https({
        domains: [gateway],
        headerReplacements: [
          { secret, headers: { Authorization: "Bearer $AIR_BEARER" } },
        ],
      }),
      OutboundRoute.any(),
    ],
  });
  return { hostname, outboundPolicy };
}
export function configureCodex(hostname) {
  if (!/^[-a-z0-9]+\.us-west\.modal\.direct$/.test(hostname))
    throw Error("Invalid Modal model ID");
  return `set -eu
umask 077
mkdir -p "$HOME/.codex"
cat > "$HOME/.codex/config.toml" <<'AIR_CONFIG'
model_provider = "modal"
model = "${hostname}"
[model_providers.modal]
name = "Modal"
base_url = "https://${gateway}/v1"
env_key = "MODAL_PROXY_TOKEN"
wire_api = "responses"
AIR_CONFIG
node - "$(command -v codex)" <<'AIR_T3'
const fs = require("node:fs");
const dir = process.env.HOME + "/.t3/userdata";
const file = dir + "/settings.json";
fs.mkdirSync(dir,{recursive:true});
const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
settings.providerInstances ??= {};
const codex = settings.providerInstances.codex ??= {driver:"codex"};
codex.config ??= {};
codex.config.binaryPath = process.argv[2];
const models = codex.config.customModels ??= [];
if (!models.some(m => (m.slug || m) === "${hostname}")) {
  models.push({slug:"${hostname}",name:"Kimi K3 (Modal)"});
}
fs.writeFileSync(file + ".air", JSON.stringify(settings));
fs.renameSync(file + ".air", file);
AIR_T3
curl -fsS --max-time 25 -H 'Authorization: Bearer air-placeholder' https://${gateway}/v1/models | node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{if(!JSON.parse(s).data.some(m=>m.id==="${hostname}"))process.exit(1)})'`;
}
