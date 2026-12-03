import { bindSettingsFields, settingsFields } from "./game-setup.js";
import { RoomError } from "./rooms.js";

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
    <h2>本機模板</h2>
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

  return () => templates.get(select.value)?.settings;
}
