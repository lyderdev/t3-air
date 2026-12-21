(() => {
  if (window.__t3air) return;
  window.__t3air = true;
  const base = "http://127.0.0.1:4317";
  const root = document.createElement("div");
  root.id = "t3-air-control";
  document.body.append(root);
  const shadow = root.attachShadow({ mode: "open" });
  const plane =
    '<svg width="16" height="16" viewBox="0 0 40 40" aria-hidden="true"><path fill="#4384ff" d="M1 17 39 3 26 38 16 24Z"/><path fill="#a2c9ff" d="M16 24 39 3 12 22 11 33Z"/><path fill="#184bbf" d="M16 24 11 33 20 29Z"/></svg>';
  const cloud =
    '<svg width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18H6a4.5 4.5 0 0 1-.2-9A6.5 6.5 0 0 1 18 8a5 5 0 0 1 0 10h-1M12 21V11m-4 4 4-4 4 4"/></svg>';
  const style = document.createElement("style");
  style.textContent = `
 .t3-air-entry{border:0;box-shadow:none;background:transparent;color:var(--muted-foreground,inherit);cursor:pointer;font:500 13px var(--font-sans,system-ui);height:28px;display:inline-flex;align-items:center;justify-content:center;gap:5px;-webkit-app-region:no-drag;flex:none;position:relative;z-index:3;pointer-events:auto;border-radius:8px;padding:0 6px}
 .t3-air-entry:hover,.t3-air-entry[aria-expanded=true]{background:var(--accent,#638ee326);color:var(--foreground,inherit)}
 .t3-air-entry[data-placement=header]{gap:4px;padding:0 7px;white-space:nowrap;z-index:auto}
 .t3-air-entry[data-placement=header] svg{flex:none}
 .t3-air-entry[data-placement=compose]{width:28px;padding:0}
 .t3-air-entry b{border-radius:8px;background:#245fe8;color:white;font:600 10px system-ui;min-width:16px;padding:1px 3px}
 .t3-air-entry[data-placement=compose] b{position:absolute;right:-4px;top:-3px}
 .t3-air-entry:has(b:not(:empty)){background:#5487ef22}
 .t3-air-approval{display:block;box-sizing:border-box;width:100%;height:220px;max-height:min(42vh,380px);border:1px solid var(--border,#8194af55);border-radius:14px;margin:0 0 10px;flex:none;-webkit-app-region:no-drag}
 .t3-air-approval:not([data-ready]){height:0!important;border:0;margin:0;visibility:hidden}
 .t3-air-entry[data-placement=handoff]{white-space:nowrap;gap:5px;padding:0 8px;color:var(--foreground,inherit);background:#5487ef15;border:1px solid #5487ef36;font-size:12px}
 .t3-air-entry[data-placement=handoff] svg{color:#5288fa;flex:none}
 .t3-air-entry[data-placement=handoff]:hover{background:#5487ef2b}
 @media(max-width:820px){.t3-air-entry[data-placement=handoff] span{display:none}.t3-air-entry[data-placement=handoff]{padding:0 5px}}
 .t3-air-entry b:empty{display:none}
 @media(max-width:820px){.t3-air-entry[data-placement=header] span{display:none}.t3-air-entry[data-placement=header]{padding:0 5px}}
 `;
  document.head.append(style);
  shadow.innerHTML = `<style>
 *{box-sizing:border-box}button{cursor:pointer;background:transparent;color:inherit;font:inherit;border:0;-webkit-app-region:no-drag;display:flex;align-items:center;gap:9px;padding:8px 11px;border-radius:8px}
 button:hover,#quick button.on{background:color-mix(in srgb,#578eed 14%,transparent)}
 #quick{position:fixed;z-index:2147483640;padding:6px;border-radius:15px;box-shadow:0 14px 50px #06183230,0 1px 5px #0618321c;border:1px solid var(--border,#d5deed);background:var(--popover,#fff);color:var(--popover-foreground,#172e4f);font:500 13px var(--font-sans,system-ui);width:min(336px,96vw);max-height:80vh;overflow:auto;-webkit-app-region:no-drag}
 #quick button{width:100%;text-align:left}#quick small{display:block;color:var(--muted-foreground,#657890);margin:2px 0;font-weight:400;font-size:12px}
 #quick .meta{display:flex;align-items:center;gap:6px;padding:7px 10px 9px;border-bottom:1px solid var(--border,#dde6f3);margin-bottom:4px}
 #quick .meta small{margin-left:auto}kbd{margin-left:auto;white-space:nowrap;opacity:.67;font:11px ui-monospace,monospace}
 dialog{background:var(--background,#fff);color:var(--foreground,#172e4f);border:1px solid var(--border,#d9e2f2);box-shadow:0 24px 96px #0005;border-radius:17px;padding:0;width:min(714px,96vw);max-width:96vw;height:min(675px,92vh);max-height:92vh;overflow:hidden;margin:auto}
 dialog[data-compact]{width:min(490px,94vw);height:min(465px,86vh)}
 .air-move-notice{position:fixed;right:20px;top:56px;padding:14px 18px;font:14px/1.5 system-ui;max-width:min(400px,90vw);border:1px solid var(--border,#d6dfef);border-radius:12px;box-shadow:0 9px 36px #00154225;background:var(--popover,#fff);color:var(--foreground,#172e4f);z-index:2147483640}
 dialog::backdrop{background:#060d2073;backdrop-filter:blur(3px)}
 iframe{display:block;border:0;width:100%;height:100%}iframe[hidden]{display:none}
 p{font:14px system-ui;padding:20px;line-height:1.55}
 #close{position:absolute;top:8px;right:10px;font-size:19px}
 #close[hidden]{display:none}
 </style><div id="quick" hidden role="menu" aria-label="Air commands"></div>
 <dialog aria-label="T3 Air"><button hidden id="close" aria-label="Close T3 Air">×</button>
 <p hidden>Air is offline. Restart the helper and open Air again.</p><iframe title="T3 Air workspaces" allow="clipboard-write" referrerpolicy="no-referrer"></iframe></dialog>`;
  const get = (s) => shadow.querySelector(s),
    dialog = get("dialog"),
    frame = get("iframe"),
    quick = get("#quick");
  let health = {},
    anchor,
    editor,
    selected = 0,
    mode = "launch",
    generation = 0,
    loaded = false;
  const items = [
    ["launch", "New cloud task", "Draft a request or set up a machine"],
    ["swarm", "Run tasks in parallel", "Give each task its own machine"],
    ["chat", "Cloud chat", "Read replies and message a cloud agent"],
    ["board", "Workspaces", "See progress, save changes or stop work"],
    ["handoff", "Hand off to cloud", "Move this chat and its changes to Air"],
    ["settings", "Settings", "Manage accounts and task settings"],
    ["about", "About Air", "Explore the interactive demo"],
  ];
  function options() {
    return health.pending
      ? [
          [
            "requests",
            "Review requests",
            health.pending + " awaiting approval",
          ],
          ...items,
        ]
      : items;
  }
  function context() {
    const parts = (
      location.hash.startsWith("#/")
        ? location.hash.slice(1)
        : location.pathname
    ).match(/^\/([\w-]+)\/((?:[\w:-]|%3[aA])+)\/?$/);
    return parts
      ? { environment: parts[1], thread: decodeURIComponent(parts[2]) }
      : {};
  }
  function hide() {
    quick.hidden = true;
    anchor?.setAttribute("aria-expanded", "false");
    editor = anchor = null;
  }
  // Drive T3's own move flow so T3 checks thread eligibility and transfers edits.
  // Never pick the first available destination, or click through a project choice.
  let moving = false,
    openedAt = "";
  const visible = (el) => !!el?.getClientRects().length;
  async function moveThread(target, source) {
    if (moving || source !== location.href) return;
    moving = true;
    const timeout = performance.now() + 5200;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const active = () =>
      !controller.signal.aborted &&
      source === location.href &&
      performance.now() < timeout;
    const waitFor = async (fn) => {
      while (active()) {
        const result = fn();
        if (result) return result;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    const exact = (selector, pattern, scope = document) =>
      Array.from(scope.querySelectorAll(selector)).find(
        (el) => visible(el) && pattern.test(el.textContent.trim()),
      );
    const fail = (msg) => {
      const el = document.createElement("div");
      el.className = "air-move-notice";
      el.setAttribute("role", "status");
      el.textContent = msg;
      shadow.append(el);
      setTimeout(() => el.remove(), 5200);
    };
    try {
      const triggers = [
        ...document.querySelectorAll(
          '[data-chat-header] button[aria-label^="Thread actions for"]',
        ),
      ].filter(visible);
      if (triggers.length !== 1)
        return fail("Open one saved chat and wait for the agent to finish.");
      for (const type of ["pointerdown", "keydown"])
        window.addEventListener(type, cancel, {
          capture: true,
          signal: controller.signal,
        });
      triggers[0].click();
      const menu = await waitFor(() =>
        [...document.querySelectorAll("[role=menu]")].find(visible),
      );
      if (!active()) return;
      const item =
        menu &&
        exact(
          "[role=menuitem]",
          /^Continue on another machine(?:…|\.\.\.)?$/,
          menu,
        );
      if (
        !item ||
        item.matches("[disabled],[data-disabled],[aria-disabled=true]")
      ) {
        if (menu)
          menu.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
          );
        return fail(
          "T3 can’t move this chat yet. Wait for work to finish and check your linked machines.",
        );
      }
      item.click();
      if (!target) return;
      const picker = await waitFor(() =>
        [...document.querySelectorAll("[role=dialog]")].find(
          (d) =>
            visible(d) &&
            d.textContent.includes("Continue on another machine") &&
            d.querySelector("input[type=radio]"),
        ),
      );
      if (!picker || !active()) return;
      const options = [...picker.querySelectorAll("input[type=radio]")].filter(
        (r) => r.value === target.environmentId,
      );
      const radio = options[0],
        label = radio?.closest("label");
      if (
        options.length !== 1 ||
        !label ||
        radio.disabled ||
        label.textContent.trim() !== "Air " + target.id
      )
        return;
      if (!radio.checked) label.querySelector("[role=radio]")?.click();
      const button = await waitFor(
        () =>
          radio.checked &&
          exact(
            "button",
            new RegExp("^Move to Air " + target.id + "$"),
            picker,
          ),
      );
      if (
        active() &&
        radio.isConnected &&
        radio.checked &&
        !radio.disabled &&
        button &&
        !button.disabled &&
        !picker.querySelector("[role=combobox]")
      )
        button.click();
    } finally {
      cancel();
      moving = false;
    }
  }
  function deliver(task, dest = frame) {
    dest.contentWindow?.postMessage(
      {
        type: "t3-air-view",
        canDraft: true,
        mode: dest === frame ? mode : "requests",
        ...(dest === frame ? context() : {}),
        task,
        dark:
          document.documentElement.classList.contains("dark") ||
          getComputedStyle(document.documentElement).colorScheme === "dark",
      },
      base,
    );
  }
  let draft = "",
    destination;
  function activeComposer() {
    return [
      ...document.querySelectorAll(
        '[data-slot="composer-host"] :is([contenteditable=true],textarea)',
      ),
    ].find((el) => el.getClientRects().length && !el.closest("[inert]"));
  }
  // The helper owns every approval. Chat only hosts the same permission view.
  let inline,
    inlineReady,
    inlineTimer,
    inlineSeen = 0,
    pingedAt = 0,
    failures = 0;
  // Remove the card without assuming anything about the helper's queue.
  function dropInline() {
    clearTimeout(inlineTimer);
    inline?.remove();
    inline = null;
    inlineReady = false;
    pingedAt = 0;
  }
  function clearInline() {
    dropInline();
    health.pending = 0;
    check();
  }
  function showInline() {
    if (!health.pending || inline?.isConnected || dialog.open) return;
    const host = activeComposer()?.closest('[data-slot="composer-host"]');
    if (!host) return;
    dropInline();
    inline = document.createElement("iframe");
    // A card whose page never loads (helper restarting, network error) would
    // otherwise sit above the composer as an empty box forever.
    const card = inline;
    inlineTimer = setTimeout(() => {
      if (inline === card && !inlineReady) dropInline();
    }, 10000);
    inline.className = "t3-air-approval";
    inline.title = "T3 Air approval";
    inline.referrerPolicy = "no-referrer";
    inline.allow = "clipboard-write";
    inline.src = base + "/#inline";
    host.prepend(inline);
  }
  function placeDraft(text, source = frame) {
    const target = source === frame ? destination : activeComposer();
    if (source !== frame && !source.parentElement?.contains(target)) return;
    const fallback = () =>
      source.contentWindow?.postMessage({ type: "air-copy", text }, base);
    if (
      !target?.isConnected ||
      !target.getClientRects().length ||
      value(target) ||
      target.querySelector("[contenteditable=false],img") ||
      target.disabled ||
      target.readOnly
    )
      return fallback();
    // Return focus to the native editor before sending the edit. Never press Send.
    if (source === frame) dialog.close();
    target.focus();
    if (target.isContentEditable) {
      const selection = getSelection();
      selection.selectAllChildren(target);
      selection.collapseToStart();
    }
    const inserted = document.execCommand("insertText", false, text);
    if (!inserted || !value(target)) {
      if (source === frame) dialog.showModal();
      fallback();
    } else if (source !== frame) clearInline();
  }
  window.addEventListener("message", (e) => {
    if (e.origin !== base) return;
    if (inline?.isConnected && e.source === inline.contentWindow) {
      inlineSeen = Date.now();
      if (e.data === "air-ready") {
        inlineReady = true;
        // Only show the card once its page has loaded, so a page that fails
        // to load never appears as an empty box above the composer.
        inline.dataset.ready = "";
        clearTimeout(inlineTimer);
        deliver("", inline);
      }
      if (e.data === "air-inline-empty") clearInline();
      if (e.data === "air-expand") open("requests");
      if (e.data === "air-settings") open("settings");
      if (e.data?.type === "air-size" && Number.isFinite(e.data.height))
        inline.style.height =
          Math.min(600, Math.max(50, e.data.height + 2)) + "px";
      if (
        !dialog.open &&
        e.data?.type === "air-draft" &&
        typeof e.data.text === "string" &&
        e.data.text.length <= 50000
      )
        placeDraft(e.data.text, inline);
      return;
    }
    if (e.source !== frame.contentWindow || !dialog.open) return;
    if (e.data === "air-ready") {
      get("#close").hidden = true;
      loaded = true;
      deliver(draft);
      draft = "";
    }
    if (e.data === "air-close") dialog.close();
    if (
      e.data?.type === "air-draft" &&
      typeof e.data.text === "string" &&
      e.data.text.length <= 50000
    )
      placeDraft(e.data.text);
    if (e.data === "air-move" || e.data?.type === "air-handoff") {
      const target = e.data === "air-move" ? null : e.data;
      if (
        target &&
        (!["handoff", "handoffSettings"].includes(mode) ||
          !/^[a-f0-9]{8}$/.test(target.id) ||
          !/^[a-zA-Z0-9_-]{1,140}$/.test(target.environmentId))
      )
        return;
      dialog.close();
      void moveThread(target, openedAt);
    }
    if (e.data === "air-manage") open("handoffSettings");
    if (e.data === "air-full") dialog.removeAttribute("data-compact");
  });
  async function open(next, task = "") {
    hide();
    if (moving) return;
    mode = next;
    openedAt = location.href;
    dialog.toggleAttribute("data-compact", next.startsWith("handoff"));
    destination = activeComposer();
    get("#close").hidden = mode !== "about";
    if (!dialog.open) dialog.showModal();
    const request = ++generation;
    if (loaded && mode !== "about") {
      deliver(task);
      return;
    }
    try {
      const r = await fetch(base + "/health", {
        signal: AbortSignal.timeout(3000),
      });
      if (request !== generation || !dialog.open) return;
      if (!r.ok) throw Error();
      frame.hidden = false;
      get("p").hidden = true;
      draft = task;
      loaded = false;
      frame.src =
        base +
        (mode === "about"
          ? "/welcome"
          : mode.startsWith("handoff")
            ? "/#handoff"
            : "/");
    } catch {
      frame.hidden = true;
      get("p").hidden = false;
      get("#close").hidden = false;
    }
  }
  get("#close").onclick = () => dialog.close();
  dialog.onclose = () => {
    if (dialog.open) return;
    generation++;
    loaded = false;
    frame.removeAttribute("src");
    check();
  };
  function menu(target, input = null, filter = "") {
    hide();
    anchor = target;
    editor = input;
    selected = 0;
    const list = options().filter(([key]) => key.startsWith(filter));
    if (!list.length) {
      hide();
      return;
    }
    quick.innerHTML =
      '<div class="meta">' +
      plane +
      " T3 Air<small>" +
      (health.pending
        ? health.pending + " requests"
        : health.running
          ? health.running + " ready"
          : "⌥ ⌘ A") +
      "</small></div>" +
      list
        .map(
          ([key, title, desc]) =>
            '<button role="menuitem" data-key="' +
            key +
            '"><span>' +
            title +
            "<small>" +
            desc +
            "</small></span><kbd>/air " +
            key +
            "</kbd></button>",
        )
        .join("");
    quick.hidden = false;
    if (!input) target.setAttribute("aria-expanded", "true");
    const box = target.getBoundingClientRect();
    quick.style.left =
      Math.max(6, Math.min(innerWidth - quick.offsetWidth - 7, box.left)) +
      "px";
    quick.style.top =
      Math.max(
        6,
        Math.min(
          innerHeight - quick.offsetHeight - 8,
          box.top > quick.offsetHeight + 12
            ? box.top - 7 - quick.offsetHeight
            : box.bottom + 7,
        ),
      ) + "px";
    highlight();
  }
  function highlight() {
    const buttons = quick.querySelectorAll("button");
    selected = (selected + buttons.length) % buttons.length;
    buttons.forEach((b, i) => b.classList.toggle("on", i === selected));
  }
  function value(el) {
    return (el.value ?? el.innerText ?? "").replaceAll("\u200b", "").trim();
  }
  function command(el) {
    const match = value(el).match(/^\/air(?:\s+(\w*))?(?:\s+([\s\S]*))?$/i);
    if (!match) return null;
    return {
      filter:
        match[1]?.toLowerCase() === "accounts"
          ? "settings"
          : match[1]?.toLowerCase() || "",
      task: match[2] || "",
    };
  }
  function choose(key) {
    let text = "";
    if (editor) {
      const match = command(editor);
      if (match || value(editor) === "/") {
        if (match && ["swarm", "launch"].includes(key)) text = match.task;
        // Leave drafts containing rich content untouched.
        if (
          !editor.querySelector("[contenteditable=false],img") &&
          editor.isContentEditable
        ) {
          editor.focus();
          const range = document.createRange();
          range.selectNodeContents(editor);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.execCommand("delete");
        }
      }
    }
    open(key, text);
  }
  quick.onmousedown = (e) => e.preventDefault();
  quick.onclick = (e) => {
    const b = e.target.closest("button");
    if (b) choose(b.dataset.key);
  };
  function composer(el) {
    return (
      el instanceof Element &&
      el.closest('[data-slot="composer-host"]') &&
      el.closest("[contenteditable=true],textarea")
    );
  }
  document.addEventListener(
    "input",
    (e) => {
      const el = composer(e.target);
      if (!el) return;
      requestAnimationFrame(() => {
        if (!el.isConnected || dialog.open) return;
        const cmd = command(el);
        if (!cmd) {
          hide();
          return;
        }
        menu(el, el, cmd.filter);
      });
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (dialog.open || e.isComposing) return;
      if (e.altKey && e.metaKey && e.code === "KeyA") {
        e.preventDefault();
        e.stopImmediatePropagation();
        open(health.pending ? "requests" : "launch");
        return;
      }
      const el = composer(e.target);
      if (el && e.key === "Enter" && !e.shiftKey && command(el)) {
        const cmd = command(el);
        e.preventDefault();
        e.stopImmediatePropagation();
        const key = options().find(([k]) => k === cmd.filter)?.[0];
        if (
          !key &&
          cmd.filter &&
          !options().some(([k]) => k.startsWith(cmd.filter))
        ) {
          menu(el, el);
          return;
        }
        editor = el;
        choose(
          key || (!quick.hidden && get("#quick .on")?.dataset.key) || "launch",
        );
        return;
      }
      if (quick.hidden) return;
      if (["ArrowDown", "ArrowUp", "Escape", "Enter"].includes(e.key)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === "Escape") hide();
        else if (e.key === "Enter") choose(get("#quick .on").dataset.key);
        else {
          selected += e.key === "ArrowDown" ? 1 : -1;
          highlight();
        }
      } else if (e.key === "Tab") hide();
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (
        !e.composedPath().includes(quick) &&
        !e.target.closest?.(".t3-air-entry")
      )
        hide();
    },
    true,
  );
  window.addEventListener("resize", hide);
  window.addEventListener("hashchange", () => {
    hide();
    if (dialog.open) dialog.close();
  });
  function button(where) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "t3-air-entry";
    b.dataset.placement = where;
    if (where === "handoff") {
      b.title =
        "Hand off to cloud · Move this chat and local changes to your chosen Air computer";
      b.setAttribute("aria-label", "Hand off to cloud");
      b.innerHTML = cloud + "<span>Hand off</span>";
      b.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.isTrusted) open(e.altKey ? "handoffSettings" : "handoff");
      };
      return b;
    }
    b.title = "T3 Air · /air · ⌥⌘A";
    b.setAttribute(
      "aria-label",
      where === "header" ? "T3 Air" : "Cloud actions",
    );
    b.setAttribute("aria-haspopup", "dialog");
    b.innerHTML =
      (where === "header" ? plane + "<span>Air</span>" : cloud) + "<b></b>";
    b.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      open(health.pending ? "requests" : "launch");
    };
    return b;
  }
  function update() {
    showInline();
    for (const b of document.querySelectorAll(".t3-air-entry b")) {
      const text = health.pending ? String(health.pending) : "";
      if (b.textContent !== text) {
        b.textContent = text;
        b.parentElement.title = text
          ? "T3 Air · " + text + " awaiting approval"
          : "T3 Air · /air · ⌥⌘A";
      }
    }
  }
  function attach() {
    const headers = document.querySelectorAll("[data-chat-header]");
    // T3 reserves the panel controls' width in the breadcrumb row's right
    // padding. Siblings of that row would sit underneath the fixed controls.
    for (const header of headers) {
      const row = header.querySelector(":scope > div.flex-1.min-w-0");
      if (row && !row.querySelector('[data-placement="header"]'))
        row.append(button("header"));
      if (row && !row.querySelector('[data-placement="handoff"]'))
        row.append(button("handoff"));
    }
    for (const host of document.querySelectorAll(
      '[data-slot="composer-host"]',
    )) {
      const attach = host.querySelector('button[aria-label^="Attach files"]');
      if (attach && !host.querySelector(".t3-air-entry"))
        attach.after(button("compose"));
    }
    const drawer = document.querySelector("[data-composer-command-drawer]");
    const focused = composer(document.activeElement);
    if (
      drawer &&
      focused &&
      value(focused) === "/" &&
      !drawer.querySelector(".air-hint")
    ) {
      const hint = document.createElement("button");
      hint.type = "button";
      hint.className = "air-hint t3-air-entry";
      hint.innerHTML = plane + " /air &nbsp; Cloud workspaces";
      hint.onmousedown = (e) => e.preventDefault();
      hint.onclick = () => {
        editor = focused;
        choose("launch");
      };
      drawer.prepend(hint);
    } else if (drawer && (!focused || value(focused) !== "/"))
      drawer.querySelector(".air-hint")?.remove();
    const fallback = document.querySelector('[data-slot="sidebar-header"]');
    if (fallback && !headers.length && !fallback.querySelector(".t3-air-entry"))
      fallback.append(button("header"));
    if (headers.length) fallback?.querySelector(".t3-air-entry")?.remove();
    update();
  }
  let scheduled = false;
  new MutationObserver(() => {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        attach();
      });
    }
  }).observe(document.body, { subtree: true, childList: true });
  attach();
  async function check() {
    try {
      health = await (
        await fetch(base + "/health", { signal: AbortSignal.timeout(2000) })
      ).json();
      failures = 0;
      // Nothing pending: a live card may still be showing a result (such as
      // "Review with agent" after a download) and closes itself when done.
      // Ping it each poll; it answers with its size. A card that never loaded
      // or stopped answering (an error page after a helper restart) is dead.
      if (inline && !health.pending) {
        if (!inlineReady || (pingedAt && inlineSeen < pingedAt)) dropInline();
        else {
          pingedAt = Date.now();
          deliver("", inline);
        }
      } else pingedAt = 0;
      update();
    } catch {
      // Helper unreachable twice in a row: the card's page can't work. A
      // fresh one is added once the helper is back with something pending.
      // Forget the last pending count so no new card is added until then.
      if (++failures >= 2) {
        health.pending = 0;
        if (inline) dropInline();
      }
    }
  }
  check();
  setInterval(check, 2500);
})();
