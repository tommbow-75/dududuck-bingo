import { bindSettingsFields, settingsFields } from "./game-setup.js";
import { RoomError } from "./rooms.js";
import { bindPoolEditor } from "./prize-pool-editor.js";
import { poolProblems } from "./lottery.js";

const legacyKey = "dududuck-bingo:templates";
const templateKey = "dududuck-bingo:template:";

function readTemplates() {
  const templates = new Map();
  const previous = JSON.parse(localStorage.getItem(legacyKey) ?? "[]");
  if (Array.isArray(previous)) {
    for (const [index, template] of previous.entries()) {
      templates.set(`legacy:${index}`, template);
    }
  }

  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(templateKey)) {
      const template = JSON.parse(localStorage.getItem(key));
      if (template) templates.set(key, template);
    }
  }
  return templates;
}

export function showLocalTemplates(panel, messageFor) {
  panel.innerHTML = `
    <h2>答案模板</h2>
    <label for="opening-template">開房模板</label>
    <select id="opening-template"></select>
    <button type="button" class="add-template" aria-expanded="false" aria-controls="template-editor">新增模板</button>
    <form id="template-editor" aria-label="新增遊戲模板" hidden novalidate>
      <label for="template-name">模板名稱</label>
      <input id="template-name" name="templateName" required>
      ${settingsFields("template")}
      <button type="submit">儲存模板</button>
    </form>
    <p role="status" class="feedback"></p>
  `;

  const select = panel.querySelector("select");
  const add = panel.querySelector(".add-template");
  const form = panel.querySelector("form");
  const feedback = panel.querySelector("[role='status']");
  const settings = bindSettingsFields(form);
  let templates = new Map();

  function renderOptions(selected = "") {
    select.replaceChildren(
      new Option("不套用模板", ""),
      ...Array.from(templates, ([key, { name }]) => new Option(name, key)),
    );
    select.value = selected;
  }

  function showForm(open) {
    form.hidden = !open;
    add.setAttribute("aria-expanded", String(open));
  }

  try {
    templates = readTemplates();
  } catch {
    feedback.textContent = "無法讀取此瀏覽器中的模板。";
  }
  renderOptions();

  add.addEventListener("click", () => {
    showForm(form.hidden);
    if (!form.hidden) form.elements.templateName.focus();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      const name = form.elements.templateName.value.normalize("NFC").trim();
      if (!name) throw new RoomError("請輸入模板名稱。");
      templates = readTemplates();
      if (Array.from(templates.values()).some((template) => template.name === name)) {
        throw new RoomError("這個模板名稱已存在。");
      }
      const key = templateKey + crypto.randomUUID();
      const template = { name, settings: settings.read() };
      localStorage.setItem(key, JSON.stringify(template));
      templates.set(key, template);
      renderOptions(key);
      form.reset();
      settings.fill();
      showForm(false);
      feedback.textContent = "模板已儲存。";
    } catch (error) {
      feedback.textContent = error instanceof RoomError
        ? messageFor(error)
        : "無法在此瀏覽器儲存模板。";
    }
  });

  const selectedPools = showPrizePoolTemplates(panel, messageFor);
  return () => {
    const settings = templates.get(select.value)?.settings;
    const prizePools = selectedPools();
    return settings || prizePools ? { ...settings, ...(prizePools ? { prizePools } : {}) } : undefined;
  };
}

const prizeTemplatePrefix = "dududuck-bingo:prize-template:";

function readPrizeTemplates() {
  return new Map(Object.keys(localStorage).filter((key) => key.startsWith(prizeTemplatePrefix))
    .map((key) => [key, JSON.parse(localStorage.getItem(key))]));
}

function showPrizePoolTemplates(panel, messageFor) {
  const container = document.createElement("div");
  container.className = "prize-templates";
  container.innerHTML = `
    <h2>獎池模板</h2>
    <label for="opening-prize-template">開房獎池模板</label>
    <select id="opening-prize-template"></select>
    <button type="button" class="add-prize-template">新增獎池模板</button>
    <div class="prize-template-editor" hidden>
      <label>獎池模板名稱<input class="prize-template-name"></label>
      <div class="template-pool-editors"></div>
      <button type="button" class="add-template-pool">新增模板獎池</button>
      <button type="button" class="save-prize-template">儲存獎池模板</button>
    </div>
    <p class="prize-template-feedback feedback" role="status"></p>
  `;
  panel.append(container);
  const select = container.querySelector("select");
  const editor = container.querySelector(".prize-template-editor");
  const poolEditors = container.querySelector(".template-pool-editors");
  const feedback = container.querySelector(".prize-template-feedback");
  const nameInput = container.querySelector(".prize-template-name");
  let templates = new Map();
  let readers = [];
  function render(selected = "") {
    select.replaceChildren(new Option("不套用獎池模板", ""),
      ...[...templates].map(([key, { name }]) => new Option(name, key)));
    select.value = selected;
  }
  try { templates = readPrizeTemplates(); } catch { feedback.textContent = "無法讀取此瀏覽器中的獎池模板。"; }
  render();

  function addPool() {
    const form = document.createElement("form");
    form.setAttribute("aria-label", "模板獎池設定");
    form.noValidate = true;
    poolEditors.append(form);
    readers.push(bindPoolEditor(form, { order: readers.length }));
    form.querySelector(":scope > .setup-actions").hidden = true;
    form.addEventListener("submit", (event) => event.preventDefault());
  }
  container.querySelector(".add-prize-template").addEventListener("click", () => {
    editor.hidden = !editor.hidden;
    if (!readers.length) addPool();
  });
  container.querySelector(".add-template-pool").addEventListener("click", addPool);
  container.querySelector(".save-prize-template").addEventListener("click", () => {
    try {
      const name = nameInput.value.normalize("NFC").trim();
      if (!name) throw new RoomError("請輸入獎池模板名稱。");
      templates = readPrizeTemplates();
      if ([...templates.values()].some((template) => template.name === name)) throw new RoomError("這個獎池模板名稱已存在。");
      const pools = readers.map((read) => read());
      const problems = pools.flatMap((pool) => poolProblems(pool, 5));
      if (problems.length) throw new RoomError(problems.join(" "));
      const key = prizeTemplatePrefix + crypto.randomUUID();
      const template = { name, prizePools: Object.fromEntries(pools.map((pool) => [pool.id, pool])) };
      localStorage.setItem(key, JSON.stringify(template));
      templates.set(key, template);
      render(key);
      editor.hidden = true;
      readers = [];
      poolEditors.replaceChildren();
      nameInput.value = "";
      feedback.textContent = "獎池模板已儲存。";
    } catch (error) {
      feedback.textContent = error instanceof RoomError ? messageFor(error) : "無法在此瀏覽器儲存獎池模板。";
    }
  });
  return () => templates.get(select.value)?.prizePools;
}
