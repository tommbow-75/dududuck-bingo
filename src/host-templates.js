import { bindSettingsFields, settingsFields } from "./game-setup.js";
import { RoomError } from "./rooms.js";
import { bindPoolEditor, framePool } from "./prize-pool-editor.js";
import { poolProblems } from "./lottery.js";

export function showHostTemplates(panel, store, messageFor) {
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

  function renderOptions(selected = select.value) {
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

  renderOptions();
  const stopAnswers = store.watch("answers", (value) => {
    templates = value;
    renderOptions();
  }, () => { feedback.textContent = "無法讀取房主帳號中的模板。"; });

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
      if (Array.from(templates.values()).some((template) => template.name === name)) {
        throw new RoomError("這個模板名稱已存在。");
      }
      const key = crypto.randomUUID();
      const template = { name, settings: settings.read() };
      submit.disabled = true;
      feedback.textContent = "正在儲存模板…";
      await store.save("answers", key, template);
      renderOptions(key);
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
      const settings = templates.get(select.value)?.settings;
      const prizePools = pools.selected();
      return settings || prizePools ? { ...settings, ...(prizePools ? { prizePools } : {}) } : undefined;
    },
    stop() {
      stopAnswers();
      pools.stop();
    },
  };
}

function showPrizePoolTemplates(panel, store, messageFor) {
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
      <div class="setup-actions">
        <button type="button" class="add-template-pool">再加一個獎池</button>
        <button type="button" class="save-prize-template">儲存獎池模板</button>
        <button type="button" class="cancel-prize-template">取消編輯</button>
      </div>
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
  // 依畫面順序保存各獎池表單的讀取函式。
  const readers = new Map();
  function render(selected = select.value) {
    select.replaceChildren(new Option("不套用獎池模板", ""),
      ...[...templates].map(([key, { name }]) => new Option(name, key)));
    select.value = selected;
  }
  render();
  const stop = store.watch("prizes", (value) => {
    templates = value;
    render();
  }, () => { feedback.textContent = "無法讀取房主帳號中的獎池模板。"; });

  function addPool() {
    const form = document.createElement("form");
    form.setAttribute("aria-label", "模板獎池設定");
    form.noValidate = true;
    poolEditors.append(form);
    readers.set(form, bindPoolEditor(form));
    form.querySelector(":scope > .setup-actions").hidden = true;
    form.addEventListener("submit", (event) => event.preventDefault());
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-template-pool";
    remove.textContent = "刪除獎池";
    remove.addEventListener("click", () => {
      readers.delete(form);
      form.remove();
      arrangePools();
    });
    framePool(form, readers.size - 1).append(remove);
    arrangePools();
  }
  // 依畫面順序重新編號上色；草稿至少保留一個獎池。
  function arrangePools() {
    [...readers.keys()].forEach((form, index) => {
      framePool(form, index);
      form.querySelector(".remove-template-pool").hidden = readers.size === 1;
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
  const save = container.querySelector(".save-prize-template");
  save.addEventListener("click", async () => {
    try {
      const name = nameInput.value.normalize("NFC").trim();
      if (!name) throw new RoomError("請輸入獎池模板名稱。");
      if ([...templates.values()].some((template) => template.name === name)) throw new RoomError("這個獎池模板名稱已存在。");
      const pools = [...readers.values()].map((read, order) => ({ ...read(), order }));
      const problems = pools.flatMap((pool, index) =>
        poolProblems(pool, 5).map((message) => `第 ${index + 1} 獎池：${message}`));
      if (problems.length) throw new RoomError(problems.join(" "));
      const key = crypto.randomUUID();
      const template = { name, prizePools: Object.fromEntries(pools.map((pool) => [pool.id, pool])) };
      // 儲存中不可取消，否則完成時會清掉之後新開的草稿。
      save.disabled = cancel.disabled = true;
      feedback.textContent = "正在儲存獎池模板…";
      await store.save("prizes", key, template);
      render(key);
      discardDraft();
      feedback.textContent = "獎池模板已儲存。";
    } catch (error) {
      feedback.textContent = error instanceof RoomError ? messageFor(error) : "無法儲存獎池模板，請確認連線後再試。";
    } finally {
      save.disabled = cancel.disabled = false;
    }
  });
  return { selected: () => templates.get(select.value)?.prizePools, stop };
}
