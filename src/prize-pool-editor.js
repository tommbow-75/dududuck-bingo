import { lotteryOperators } from "./lottery.js";

// 獎池的框：標題列顯示序號，右側可由呼叫端放按鈕；底色依序號三色輪流。可重複呼叫以重新編號。
export function framePool(element, index) {
  let heading = element.querySelector(":scope > .pool-heading");
  if (!heading) {
    heading = document.createElement("div");
    heading.className = "pool-heading";
    heading.append(document.createElement("p"));
    element.prepend(heading);
  }
  element.classList.add("pool-frame");
  element.dataset.tone = String(index % 3);
  heading.firstElementChild.textContent = `第 ${index + 1} 獎池`;
  return heading;
}

export function bindPoolEditor(form, initial = {}) {
  const id = initial.id ?? crypto.randomUUID();
  let prizes = initial.prizes?.map((prize) => ({ ...prize })) ?? [newPrize()];
  form.innerHTML = `
    <label>獎池名稱<input name="poolName" required></label>
    <div class="prize-editors"></div>
    <button type="button" class="add-prize">新增獎項</button>
    <div class="setup-actions">
      <button type="submit">公布獎池</button>
      <button type="button" class="cancel-pool">取消編輯</button>
    </div>
    <p class="pool-editor-feedback feedback" role="status"></p>
  `;
  form.elements.poolName.value = initial.name ?? "";
  const list = form.querySelector(".prize-editors");

  function newPrize() {
    return { id: crypto.randomUUID(), name: "", quantity: 1, operator: ">=", value: 0 };
  }

  function readPrizes() {
    return [...list.children].map((fieldset, order) => ({
      id: prizes[order].id, order,
      name: fieldset.querySelector("[name=prizeName]").value.normalize("NFC").trim(),
      quantity: numberValue(fieldset.querySelector("[name=quantity]")),
      operator: fieldset.querySelector("[name=operator]").value,
      value: numberValue(fieldset.querySelector("[name=value]")),
    }));
  }

  function numberValue(input) {
    return input.value.trim() === "" ? NaN : Number(input.value);
  }

  function render() {
    list.replaceChildren(...prizes.map((prize, index) => {
      const fieldset = document.createElement("fieldset");
      fieldset.innerHTML = `
        <legend>第 ${index + 1} 獎項</legend>
        <label>獎項名稱<input name="prizeName" required></label>
        <label>中獎人數<input name="quantity" type="number" min="1" required></label>
        <label>比較符號<select name="operator"></select></label>
        <label>最終連線數<input name="value" type="number" min="0" required></label>
        <div class="setup-actions">
          <button type="button" class="up-prize">上移獎項</button>
          <button type="button" class="down-prize">下移獎項</button>
          <button type="button" class="remove-prize">刪除獎項</button>
        </div>
      `;
      fieldset.querySelector("[name=prizeName]").value = prize.name;
      fieldset.querySelector("[name=quantity]").value = prize.quantity;
      const operator = fieldset.querySelector("[name=operator]");
      operator.replaceChildren(...lotteryOperators.map((value) => new Option(value, value)));
      operator.value = prize.operator;
      fieldset.querySelector("[name=value]").value = prize.value;
      const up = fieldset.querySelector(".up-prize");
      const down = fieldset.querySelector(".down-prize");
      up.disabled = index === 0;
      down.disabled = index === prizes.length - 1;
      function change(action) {
        prizes = readPrizes();
        action();
        render();
      }
      up.addEventListener("click", () => change(() => { [prizes[index - 1], prizes[index]] = [prizes[index], prizes[index - 1]]; }));
      down.addEventListener("click", () => change(() => { [prizes[index + 1], prizes[index]] = [prizes[index], prizes[index + 1]]; }));
      fieldset.querySelector(".remove-prize").addEventListener("click", () => change(() => { prizes.splice(index, 1); }));
      return fieldset;
    }));
  }
  form.querySelector(".add-prize").addEventListener("click", () => {
    prizes = [...readPrizes(), newPrize()];
    render();
  });
  render();
  return () => {
    const current = readPrizes();
    return { id, name: form.elements.poolName.value.normalize("NFC").trim(), order: initial.order ?? 0,
      prizeCount: current.length, prizes: current };
  };
}
