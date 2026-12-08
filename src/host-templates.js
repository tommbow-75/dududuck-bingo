import { bindSettingsFields, settingsFields } from "./game-setup.js";
import { RoomError } from "./rooms.js";
import { bindPoolEditor, framePool } from "./prize-pool-editor.js";
import { poolProblems } from "./lottery.js";

// 模板下拉選單、旁邊的刪除操作與刪除前的確認。
function templatePicker(selectId) {
  return `
    <div class="template-picker">
      <select id="${selectId}"></select>
      <button type="button" class="delete-template">刪除模板</button>
    </div>
    <dialog aria-label="刪除模板">
      <p class="delete-template-description"></p>
      <form method="dialog" class="setup-actions">
        <button value="cancel">取消</button>
        <button value="confirm">確認刪除</button>
      </form>
    </dialog>
  `;
}

// term 是刪除確認使用的正式名稱；save 在清單載入完成前停用，否則同名檢查沒有依據。
function bindTemplatePicker(container, { store, kind, noun, term = noun, save, feedback }) {
  const select = container.querySelector(".template-picker select");
  const remove = container.querySelector(".delete-template");
  const dialog = container.querySelector("dialog");
  let templates = new Map();
  let pending;

  function render(selected = select.value) {
    select.replaceChildren(
      new Option(`不套用${noun}`, ""),
      ...Array.from(templates, ([key, { name }]) => new Option(name, key)),
    );
    // 選中的模板可能已在別處刪除。
    select.value = templates.has(selected) ? selected : "";
    remove.disabled = !select.value;
  }

  render();
  save.disabled = true;
  let loaded = false;
  const stop = store.watch(kind, (value) => {
    templates = value;
    render();
    // 只在首次載入時啟用，之後清單變動不可解除儲存中的停用。
    if (!loaded) save.disabled = false;
    loaded = true;
  }, () => { feedback.textContent = `無法讀取房主帳號中的${noun}。`; });

  select.addEventListener("change", () => { remove.disabled = !select.value; });
  remove.addEventListener("click", () => {
    pending = select.value;
    dialog.querySelector(".delete-template-description").textContent =
      `確定要刪除${term}「${templates.get(pending).name}」嗎？刪除後無法復原。`;
    dialog.returnValue = "";
    dialog.showModal();
  });
  dialog.addEventListener("close", async () => {
    if (dialog.returnValue !== "confirm") return;
    const key = pending;
    feedback.textContent = `正在刪除${noun}…`;
    try {
      await store.delete(kind, key);
      feedback.textContent = `${noun}已刪除。`;
    } catch (error) {
      // 伺服器拒絕時模板會回到清單，重新選回以便再試。
      if (!select.value) render(key);
      feedback.textContent = error instanceof RoomError ? error.message : `無法刪除${noun}，請確認連線後再試。`;
    }
  });

  return {
    render,
    stop,
    names: () => Array.from(templates.values(), ({ name }) => name),
    selected: () => templates.get(select.value),
  };
}

export function showHostTemplates(panel, store, messageFor) {
  panel.innerHTML = `
    <div class="answer-templates" role="group" aria-labelledby="answer-templates-heading">
      <h2 id="answer-templates-heading">答案模板</h2>
      <label for="opening-template">開房模板</label>
      ${templatePicker("opening-template")}
      <button type="button" class="add-template" aria-expanded="false" aria-controls="template-editor">新增模板</button>
      <form id="template-editor" aria-label="新增遊戲模板" hidden novalidate>
        <label for="template-name">模板名稱</label>
        <input id="template-name" name="templateName" required>
        ${settingsFields("template")}
        <button type="submit">儲存模板</button>
      </form>
      <p role="status" class="feedback"></p>
    </div>
  `;

  const add = panel.querySelector(".add-template");
  const form = panel.querySelector("#template-editor");
  const feedback = panel.querySelector("[role='status']");
  const settings = bindSettingsFields(form);
  const picker = bindTemplatePicker(panel.querySelector(".answer-templates"),
    { store, kind: "answers", noun: "模板", term: "答案模板", save: form.querySelector("[type='submit']"), feedback });

  function showForm(open) {
    form.hidden = !open;
    add.setAttribute("aria-expanded", String(open));
  }

  add.addEventListener("click", () => {
    showForm(form.hidden);
    if (!form.hidden) form.elements.templateName.focus();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector("[type='submit']");
    try {
      const name = form.elements.templateName.value.normalize("NFC").trim();
      if (!name) throw new RoomError("請輸入模板名稱。");
      if (picker.names().includes(name)) {
        throw new RoomError("這個模板名稱已存在。");
      }
      const key = crypto.randomUUID();
      const template = { name, settings: settings.read() };
      submit.disabled = true;
      feedback.textContent = "正在儲存模板…";
      await store.save("answers", key, template);
      picker.render(key);
      form.reset();
      settings.fill();
      showForm(false);
      feedback.textContent = "模板已儲存。";
    } catch (error) {
      feedback.textContent = error instanceof RoomError
        ? messageFor(error)
        : "無法儲存模板，請確認連線後再試。";
    } finally {
      submit.disabled = false;
    }
  });

  const pools = showPrizePoolTemplates(panel, store, messageFor);
  store.importLocal().catch(() => {
    feedback.textContent = "此瀏覽器原有的模板尚未搬到房主帳號，請重新整理後再試。";
  });
  return {
    selected() {
      const settings = picker.selected()?.settings;
      const prizePools = pools.selected();
      return settings || prizePools ? { ...settings, ...(prizePools ? { prizePools } : {}) } : undefined;
    },
    stop() {
      picker.stop();
      pools.stop();
      store.close();
    },
  };
}

function showPrizePoolTemplates(panel, store, messageFor) {
  const container = document.createElement("div");
  container.className = "prize-templates";
  container.setAttribute("role", "group");
  container.setAttribute("aria-labelledby", "prize-templates-heading");
  container.innerHTML = `
    <h2 id="prize-templates-heading">獎池模板</h2>
    <label for="opening-prize-template">開房獎池模板</label>
    ${templatePicker("opening-prize-template")}
    <button type="button" class="add-prize-template">新增獎池模板</button>
    <fieldset class="prize-template-editor" hidden>
      <label>獎池模板名稱<input class="prize-template-name"></label>
      <div class="template-pool-editors"></div>
      <div class="setup-actions">
        <button type="button" class="add-template-pool">再加一個獎池</button>
        <button type="button" class="save-prize-template">儲存獎池模板</button>
        <button type="button" class="cancel-prize-template">取消編輯</button>
      </div>
    </fieldset>
    <p class="prize-template-feedback feedback" role="status"></p>
  `;
  panel.append(container);
  const editor = container.querySelector(".prize-template-editor");
  const poolEditors = container.querySelector(".template-pool-editors");
  const feedback = container.querySelector(".prize-template-feedback");
  const nameInput = container.querySelector(".prize-template-name");
  const save = container.querySelector(".save-prize-template");
  const picker = bindTemplatePicker(container, { store, kind: "prizes", noun: "獎池模板", save, feedback });
  // 依畫面順序保存各獎池表單的讀取函式。
  const readers = new Map();

  function addPool() {
    const form = document.createElement("form");
    form.setAttribute("aria-label", "模板獎池設定");
    form.noValidate = true;
    poolEditors.append(form);
    readers.set(form, bindPoolEditor(form));
    form.querySelector(":scope > .setup-actions").hidden = true;
    form.addEventListener("submit", (event) => event.preventDefault());
    arrangePools();
  }
  function removeButton(form) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "remove-template-pool";
    button.textContent = "刪除獎池";
    button.addEventListener("click", () => {
      readers.delete(form);
      form.remove();
      arrangePools();
    });
    return button;
  }
  // 依畫面順序框選、編號、上色，新獎池在此補上刪除鈕；草稿至少保留一個獎池。
  function arrangePools() {
    [...readers.keys()].forEach((form, index) => {
      const heading = framePool(form, index);
      const remove = heading.querySelector(".remove-template-pool") ?? heading.appendChild(removeButton(form));
      remove.hidden = readers.size === 1;
    });
  }
  container.querySelector(".add-prize-template").addEventListener("click", () => {
    editor.hidden = !editor.hidden;
    if (!readers.size) addPool();
  });
  container.querySelector(".add-template-pool").addEventListener("click", addPool);
  function discardDraft() {
    editor.hidden = true;
    readers.clear();
    poolEditors.replaceChildren();
    nameInput.value = "";
  }
  const cancel = container.querySelector(".cancel-prize-template");
  cancel.addEventListener("click", () => {
    discardDraft();
    feedback.textContent = "";
  });
  save.addEventListener("click", async () => {
    try {
      const name = nameInput.value.normalize("NFC").trim();
      if (!name) throw new RoomError("請輸入獎池模板名稱。");
      if (picker.names().includes(name)) throw new RoomError("這個獎池模板名稱已存在。");
      const pools = [...readers.values()].map((read, order) => ({ ...read(), order }));
      const problems = pools.flatMap((pool, index) =>
        poolProblems(pool, 5).map((message) => `第 ${index + 1} 獎池：${message}`));
      if (problems.length) throw new RoomError(problems.join(" "));
      const key = crypto.randomUUID();
      const template = { name, prizePools: Object.fromEntries(pools.map((pool) => [pool.id, pool])) };
      // 儲存中鎖住整個草稿，否則完成時清掉草稿會連同期間的修改一起丟失。
      editor.disabled = true;
      feedback.textContent = "正在儲存獎池模板…";
      await store.save("prizes", key, template);
      picker.render(key);
      discardDraft();
      feedback.textContent = "獎池模板已儲存。";
    } catch (error) {
      feedback.textContent = error instanceof RoomError ? messageFor(error) : "無法儲存獎池模板，請確認連線後再試。";
    } finally {
      editor.disabled = false;
    }
  });
  return { selected: () => picker.selected()?.prizePools, stop: picker.stop };
}
