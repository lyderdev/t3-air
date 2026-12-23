---
name: t3-air
description: Run coding tasks on cloud computers (Modal or Boat) through T3 Air. Use when the user says "use Air", wants work split across cloud machines, or asks about the status, changes or shutdown of an Air workspace.
---

# T3 Air

Air's MCP tools **propose**; the user **approves** in the card above the T3 Code message box, or in Air → Approvals. Launches cost the user money, so approval belongs to them alone. Use the MCP tools as the only route to the helper on port 4317.

If the `t3-air` tools are missing, ask the user to register `mcp.mjs` in T3 Code's MCP settings and open a new chat.

## Launch

1. Call `list_workspaces`. Continue when you know what is running and pending. If a pending request already covers this goal, point the user to it.
2. Get `owner/repo` from the project's `origin` remote. Air clones the default branch of a **public** GitHub repo, so check that the repo is public and that the work the task needs is pushed there. If either fails, tell the user and stop.
3. Split the goal into independent tasks, one computer each, using as few as the goal needs (Air allows ten at once). Each computer starts from a fresh clone and sees neither this chat nor the others, so every task states its goal, the relevant files and how to verify the result. Leave secrets out: task text is stored on disk and sent to the machine.
4. Call `request_swarm` once, with `hours: 1` unless the user asked for longer, and one of these sign-ins:

   | Sign-in | Arguments |
   | --- | --- |
   | The user's own plan (default) | `local: true`, `model: "default"`, `agent: "claudeAgent"` or `"codex"` |
   | Kimi K3, billed to Modal with no spending cap | `managed: true`, `provider: "modal"`, `agent: "codex"`, `model: "kimi-k3"` |

   Use Kimi only when the user asks for it.
5. Tell the user what awaits approval: the repo, the tasks, the number of computers and the hours. Requests expire after 15 minutes. End your turn there.

## Follow up

Call `list_workspaces` when the user asks for progress. A decision of `approved` means the launch started; the machine's `state`, `sent` and `needsAttention` show how it went. The tools return status only, so send the user to Air → Workspaces to read results.

`request_workspace_action` proposes one change to one workspace, also subject to approval:

- `patch` downloads the changes to the user's Mac. Do this before `stop`.
- `stop` ends billing. On Modal it deletes the disk; on Boat, `resume` can bring the machine back.
- `task` sends new work, `send` starts the original task, `retry` repeats a failed setup, `link` connects the machine to local T3.

When the work is finished, remind the user of any computer still running, since it bills until it stops.
