import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Only ship reviewed source. The helper keeps credentials and user work next to it.
const files = [
  "README.md",
  "SETUP.md",
  "LICENSE",
  ".gitignore",
  "package.json",
  "package-lock.json",
  "bundle.mjs",
  "install.mjs",
  "server.mjs",
  "mcp.mjs",
  "local-agent.mjs",
  "cloud-auth.mjs",
  "task-tool.mjs",
  "providers.mjs",
  "modal-model.mjs",
  "sidebar.js",
  "index.html",
  "welcome.html",
  "t3-air-card.png",
  "test.mjs",
  "test-handoff.mjs",
  "test-local.mjs",
  "test-inference.mjs",
  "test-cloud-auth.mjs",
];
const temp = mkdtempSync(join(tmpdir(), "air-release-"));
const root = import.meta.dirname;
const archive = "t3-air-source.zip";
try {
  mkdirSync(join(temp, "t3-air"));
  for (const file of files)
    copyFileSync(join(root, file), join(temp, "t3-air", file));
  execFileSync("zip", ["-qX", archive, ...files.map((f) => "t3-air/" + f)], {
    cwd: temp,
  });
  mkdirSync(join(root, "dist"), { recursive: true });
  copyFileSync(
    join(root, "t3-air-card.png"),
    join(root, "dist/t3-air-card.png"),
  );
  copyFileSync(join(root, "welcome.html"), join(root, "dist/index.html"));
  copyFileSync(join(temp, archive), join(root, "dist", archive));
  copyFileSync(join(temp, archive), join(root, archive));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
