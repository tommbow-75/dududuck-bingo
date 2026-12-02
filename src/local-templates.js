import { bindSettingsFields, settingsFields } from "./game-setup.js";
import { RoomError } from "./rooms.js";

const storageKey = "dududuck-bingo:templates";

function readTemplates() {
  const stored = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  return Array.isArray(stored) ? stored : [];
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
  let templates = [];

  function renderOptions(selected = "") {
    select.replaceChildren(
      new Option("不套用模板", ""),
      ...templates.map(({ name }, index) => new Option(name, String(index))),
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
      if (templates.some((template) => template.name === name)) {
        throw new RoomError("這個模板名稱已存在。");
      }
      const saved = [...templates, { name, settings: settings.read() }];
      localStorage.setItem(storageKey, JSON.stringify(saved));
      templates = saved;
      renderOptions(String(templates.length - 1));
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

  return () => templates[select.value]?.settings;
}
