# T3 Air

Run cloud tasks from T3 Code on macOS. Air is free. Your cloud provider bills for compute. Local agents use your existing plan limits.

## Use Air

In a public GitHub project, tell your T3 agent what you want. Try “Use Air to get my store ready to launch.” Your agent can look up the project and split the work into tasks. When it requests a launch, Air shows the tasks, computer count and time limit above the message box. Review the project, then approve or decline. Find pending requests from all chats in **Air → Approvals**.

For more control, choose **Air** in the header or type `/air`. You can draft a request in chat, choose individual tasks, or select **Set up myself**. If the chat already contains a draft, Air offers to copy the new text.

**In the browser**, enter the public GitHub URL or owner/repository, then write one task per box. Use **Workspace only** to start without a task. Choose **Continue to setup**, select the provider, agent and time limit, then review the launch before confirming.

Connect one cloud provider when prompted. Modal opens a browser sign-in and Air shows a verification code if needed. Air clones the default branch. Each task gets a machine, up to ten at a time. A new task starts with a fresh copy. Use **Hand off** to move an existing conversation and its edits.

Open **Workspaces** to check progress. For local runs, expand **Task result** when finished. **Ready** means T3 is running. **Sent to T3** means the task was submitted. Choose **Chat** to read the reply. Save your changes before the timer or optional idle timeout runs out. Stopping a Modal machine deletes its disk. Boat can resume while the disk is retained.

| Composer command | Action |
| --- | --- |
| `/air launch` | Choose a repository and provider |
| `/air swarm Review the checkout flow` | Prefill a task and add more |
| `/air requests` | Review pending agent requests when present |
| `/air chat` | Open chat or choose a computer if several are running |
| `/air board` | Open, link, export changes or stop a workspace |
| `/air settings` or `/air accounts` | Connect accounts or change task settings |
| `/air handoff` | Move this chat to a linked computer or set one up |
| `/air about` | Try the interactive demo |

## Choose how the agent signs in

**Use your T3 sign-in.** Try `/air swarm Review the checkout flow`. Air checks the standard Codex and Claude Code providers using their local CLI status commands. It uses T3’s configured executable and provider home where available. Your last choice takes priority, followed by the current local thread’s provider and T3’s default. Custom provider instances and launch arguments are unsupported. For a missing sign-in, sign in through T3 and use **Settings → Check again** in Air, or **Connections** in the browser.

After approval, the signed-in CLI runs on this Mac with the provider's default model unless the request names a model. Each task gets a private command tool tied to one cloud checkout. It can run shell commands in that machine, edit files and send command output to the model. Air never copies your Mac's login to the machine. Keep your Mac awake and connected while it works. Stopping the agent closes its tool access. Pending remote commands may finish, and compute billing continues until you stop the machine. Local tasks return their results to Air. To continue a conversation in remote T3, sign in there separately.

**Keep working when your Mac is off.** In Air → Settings, connect Codex or Claude Code once for the cloud. Codex uses its official ChatGPT sign-in in a separate folder that Air owns. Claude Code uses a one-year token from `claude setup-token`. Neither touches your Mac's own sign-in. Air stores them in its private state folder and passes them to each Modal computer as a temporary secret. With a cloud sign-in, tasks that use your plan run the agent on the cloud computer, so they keep going while your Mac sleeps or goes offline, and phone chat works. Air renews the Codex sign-in on your Mac before each launch, so cloud computers never renew it themselves. Disconnect removes the stored sign-in. Running computers keep theirs until they stop. Boat still runs the agent from your Mac.

**One Modal account.** Air runs Kimi K3 through [Codex with a custom provider](https://modal.com/docs/guide/endpoint-integrations). Your Modal workspace needs access to [shared Model APIs](https://modal.com/docs/guide/model-apis), proxy tokens, Secrets and Sandboxes. On approval, Air creates or reuses the shared endpoint `t3-air-kimi-k3` and the Secret `t3-air-inference`. If the Secret is missing, Air creates a workspace proxy token and stores it in the Secret. A [Modal outbound policy](https://modal.com/docs/guide/outbound-policies) adds authorization at the inference gateway. Code in the sandbox can make billable requests through this gateway. Modal charges for compute and tokens. A time limit does not cap inference spending.

**Work with the Mac asleep.** To run Codex or Claude Code directly in the cloud on your subscription, choose Sign in on machine and open T3 on each machine. Run `codex login --device-auth` or `claude` in its terminal. Use a model ID the remote provider supports, then choose **Start task**. Local session credentials stay on this Mac. Boat requires a separate Boat login.

**Your API key.** For automatic tasks with your own API account, create a Modal Secret named `air-codex` containing `OPENAI_API_KEY` or `air-claude` containing `ANTHROPIC_API_KEY`. Software on the machine can read that key. Use trusted code, dedicated credentials and provider spending limits.

## Let a local agent request work

Ask your local agent to request two one-hour Modal workspaces for a public repository, one to review navigation and one to write tests. Air shows the request above the message box in T3. Check the repository, tasks, machine count and lifetime, then approve or decline.

- `list_workspaces` reads workspace status and recent decisions.
- `request_swarm` proposes a launch. For local sign-in use `local=true`, `model=default` and either `agent=codex` or `agent=claudeAgent`. For Kimi K3 on Modal use `provider=modal`, `managed=true`, `agent=codex` and `model=kimi-k3`.
- `request_workspace_action` proposes a new task, starting the assigned task, linking, downloading a patch, retrying setup, resuming Boat or stopping a machine.

Requests expire after 15 minutes. A decision applies once. Approving a local or managed launch includes starting the listed tasks. Remote threads can execute commands on their machines. Air’s approval gate covers its MCP tools. A process with unrestricted access to your shell can act outside that gate. Use T3’s approval-required mode for local agents that need supervision. Keep prompts free of secrets. Air saves machine metadata, task text and local task results locally in `.state`. Pending requests and recent decisions stay in memory and clear when the helper restarts.

## Chat from T3 Code or your phone

Choose **Air → Workspaces → Chat**. Cloud tasks open their own T3 thread. Use the menu above the messages to switch conversations, find a chat you handed off or start a **New cloud chat**. Conversations on one computer share its files. Air refreshes the latest 50 messages while the chat is open. If the agent needs approval, choose **Open T3** to review it.

For a Modal cloud chat, choose **On phone → Show QR code**. Scan with your phone camera to open the same thread in T3's mobile web interface. Tap the message box to reply. The code works once within five minutes and grants access to the entire workspace. Keep it private. The phone stays paired after the code expires. Stopping the computer ends access.

**This Mac** uses your local sign-in for follow-ups. Air keeps up to 12 previous messages locally and sends the most recent six with your next request. Keep the Mac awake. To use your phone, select a separate cloud chat on Modal. With a cloud sign-in, that chat already uses your plan. Boat uses a tunnel available only on your Mac.

## Handoff and bring back

Choose **Hand off** at the top right of a saved chat when the agent has finished. Pick a ready computer for the same project, or start a new one for up to an hour. Starting a computer may cost money. Link it to T3 and pair it with the desktop app. You may need to sign in to your agent on the other computer.

Choose **Move this chat** to transfer the chat and saved edits, including uncommitted changes. Your local chat becomes read-only. Check **Use this computer for one-click handoff** first if you want future clicks to move chats in this project straight to that computer. Option-click **Hand off** or open **Air → Settings → Cloud handoff** to change the destination. Air asks again if the computer is unavailable or has five minutes or less left. If T3 needs a project choice, select it in T3.

To move back, link your Mac from the other computer in T3's Linked environments. It needs a route to your Mac. Choose **Continue on another machine** and select your Mac before the timer ends. **Link locally** uses T3's approval-required access. Boat uses a local SSH tunnel. Modal exposes a TLS endpoint protected by T3 authentication. Keep pairing links private.

**Save changes to Mac** downloads a copy of the changes and lists the affected files. Your project stays untouched. **Review with agent** drafts a message in T3 Code for you to send. Ask your agent to explain the changes before applying them.

The downloaded file is a Git patch relative to the original clone, up to 10 MB. It excludes .env, .env.* and untracked ignored files. Inspect for sensitive content, then run `git apply --check` before applying in the matching checkout. The conversation remains in T3.

## Install on another Mac

On the landing page, choose **Add into T3Code**. Copy the prompt into a local T3 Code thread on the Mac and send it. Air's About page can draft it directly. Review installation before approving. See [SETUP.md](SETUP.md) for the full agent instructions.

To package the landing page, run `npm run bundle` with zip installed. Keep the three files in `dist/` together on the same HTTPS site. The prompt links to the ZIP beside the page. Local links only work on the Mac running Air. The ZIP contains the allowlisted source files in `bundle.mjs`.

Use Node.js 24 or later, npm and an existing trusted T3 Code custom frontend build. Install [uv](https://docs.astral.sh/uv/) for Modal or the [Boat CLI](https://docs.boat.dev/cli-reference) for Boat. Select the build in T3 Code under View → Use Custom Frontend. The installer uses the active build unless you set AIR_FRONTEND to an absolute path.

```sh
npm ci
npm run desktop
```

The installer backs up the frontend HTML under ~/.t3/backups/t3-air, adds t3-air.js and starts the login helper local.t3-air.helper. The helper lives in ~/Library/Application Support/T3 Air and binds to 127.0.0.1:4317. Reinstall after replacing your frontend build.

For agent control on a new installation, register an MCP server named t3-air in T3 Code with Node as the command and the absolute path to the installed mcp.mjs as the argument. Open a fresh agent session to discover the three tools.

For standalone development, run npm start with the installed helper stopped. The [workspace manager](http://127.0.0.1:4317/) and [landing page](http://127.0.0.1:4317/welcome) share its port. Run npm test with Chrome installed. Run npm run test:inference with the T3 0.1.17 runtime under ~/.t3/runtime/versions and Codex 0.179.0 on PATH. It uses a temporary home and a local model stand-in to test replies, a separate thread and QR pairing in a phone-sized Chrome session. Run npm run test:local with both CLIs installed to test the private command tool through local model fixtures. Run `npm run test:handoff` with that runtime and Chrome to check the approval card and one-click move between two temporary T3 servers. Set `FIRST=1` to test the initial move. These tests use no cloud machines.

## Remove

Stop unwanted machines and check the provider dashboard for unfinished launches. Remove the t3-air server from T3’s MCP settings. Run npm run remove from this directory. Local data and backups remain. The Modal endpoint, Secret and workspace proxy token persist separately. Delete or revoke them in Modal when no longer needed.

Independent project. No affiliation with T3 Tools, Modal or Boat.
