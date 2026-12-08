import { bindPoolEditor, framePool } from "./prize-pool-editor.js";
import { orderedPools, poolProblems, previewPool } from "./lottery.js";
import { RoomError } from "./rooms.js";
import { playConfetti } from "./confetti.js";

const allocationRule = "整池先讓發獎總數最多，總數相同時優先填滿排列較前的獎項，再隨機決定人選。同池每人最多一獎，不同池可再次中獎。為保留窄條件資格，不保證每個合格者或完整分配方案等機率。每池只抽一次，不能撤銷、重抽或補抽。";

export function showLottery(panel, service, room, messageFor, onChange) {
  panel.innerHTML = `
    <h2>獎池與抽獎</h2>
    <p class="allocation-rule"></p>
    <div class="prize-pool-list"></div>
    <button type="button" class="add-pool">新增獎池</button>
    <form aria-label="獎池設定" novalidate hidden></form>
    <p class="lottery-feedback feedback" role="status"></p>
    <dialog class="lottery-leave" aria-labelledby="lottery-leave-heading">
      <h3 id="lottery-leave-heading"></h3>
      <p class="lottery-leave-description"></p>
      <form method="dialog" class="setup-actions">
        <button value="cancel">取消</button><button value="confirm">繼續</button>
      </form>
    </dialog>
  `;
  panel.querySelector(".allocation-rule").textContent = allocationRule;
  const list = panel.querySelector(".prize-pool-list");
  const add = panel.querySelector(".add-pool");
  const editor = panel.querySelector("form[aria-label='獎池設定']");
  const feedback = panel.querySelector(".lottery-feedback");
  const leave = panel.querySelector(".lottery-leave");
  const leaveHeading = leave.querySelector("h3");
  const leaveDescription = leave.querySelector("p");
  let pools = {};
  let results = {};
  let config;
  let finish;
  let connected = false;
  let busy = false;
  let editingId;
  let resultsLoaded = false;
  const announced = new Set();
  let readEditor;

  function editable() { return room.isHost && config?.phase !== "playing"; }
  function completed() { return Boolean(finish && config && finish.revision === config.boardRevision); }
  function currentResult(pool) {
    const result = results[pool.id];
    return result && config && result.revision === config.boardRevision ? result : null;
  }
  // 彩炮只以「本畫面開啟後新收到、且屬本局的已保存結果」為依據；首次資料視為舊名單。
  function announceResults() {
    for (const [poolId, result] of Object.entries(results)) {
      const key = `${poolId}:${result.revision}`;
      if (announced.has(key)) continue;
      if (config && result.revision !== config.boardRevision) continue;
      announced.add(key);
      if (resultsLoaded && (result.prizes ?? []).some((prize) => prize.winnerCount > 0)) playConfetti();
    }
  }
  function report(error) { feedback.textContent = messageFor(error); }
  function problemList() {
    return orderedPools(pools).flatMap((pool) => poolProblems(pool, config?.boardSize).map((message) => `${pool.name}：${message}`));
  }

  async function perform(operation) {
    if (busy) return;
    busy = true;
    feedback.textContent = "";
    render();
    try { await operation(); } catch (error) { report(error); }
    finally { busy = false; render(); }
  }

  function render() {
    const playing = config?.phase === "playing";
    add.hidden = !room.isHost || (playing && !completed());
    add.disabled = busy || !connected;
    add.textContent = playing ? "新增加碼獎池" : "新增獎池";
    if (playing && !completed()) editor.hidden = true;
    list.replaceChildren(...orderedPools(pools).map((pool, order) => {
      const article = document.createElement("article");
      article.setAttribute("aria-label", pool.name);
      article.className = "prize-pool";
      const title = document.createElement("h3");
      title.textContent = pool.name;
      article.append(title);
      const heading = framePool(article, order);
      const saved = currentResult(pool);
      const preview = completed() && !saved && !poolProblems(pool, config.boardSize).length ? previewPool(pool, finish.totals) : null;
      const state = document.createElement("p");
      state.textContent = saved ? "已抽獎，結果已保存。" : playing ? "規則已鎖定，尚未抽獎。" : "開局時鎖定本池規則。";
      article.append(state);
      const prizes = document.createElement("ol");
      for (const [index, prize] of pool.prizes.entries()) {
        const item = document.createElement("li");
        item.textContent = `${prize.name}：${prize.quantity} 人，最終連線數 ${prize.operator} ${prize.value}`;
        const result = saved?.prizes?.[index];
        if (result) {
          const names = (result.winners ?? []).map(({ nickname }) => nickname).join("、");
          const winners = document.createElement("p");
          winners.className = "lottery-winners";
          winners.textContent = `中獎 ${result.winnerCount} 人：${names || "無"}；缺額 ${result.shortage} 人。`;
          item.append(winners);
        }
        prizes.append(item);
      }
      article.append(prizes);
      const problems = poolProblems(pool, config?.boardSize);
      if (problems.length) {
        const warning = document.createElement("p");
        warning.className = "pool-problems";
        warning.textContent = problems.join(" ");
        article.append(warning);
      }
      if (preview?.shortage > 0) {
        const shortage = document.createElement("p");
        shortage.className = "pool-shortage";
        shortage.textContent = `合格人數不足：考量同池去重及資格重疊，整池將缺額 ${preview.shortage} 人。`;
        article.append(shortage);
      }
      function action(name, handler) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = name;
        button.disabled = busy || !connected;
        button.addEventListener("click", handler);
        article.append(button);
        return button;
      }
      if (editable()) {
        action("編輯獎池", () => openEditor(pool));
        heading.append(action("刪除獎池", () => { void perform(() => service.deletePrizePool(room.id, config?.boardRevision ?? 0, pool.id)); }));
      }
      if (room.isHost && completed() && !saved) {
        const draw = action("抽出整池", () => { void perform(() => service.drawPrizePool(room.id, config.boardRevision, pool.id)); });
        draw.disabled ||= problems.length > 0;
      }
      return article;
    }));
    if (!editor.hidden) frameEditor();
    onChange(problemList());
  }

  // 編輯中的獎池沿用它在清單中的序號；新增的獎池排在最後。
  function frameEditor() {
    const ordered = orderedPools(pools);
    const position = ordered.findIndex((pool) => pool.id === editingId);
    framePool(editor, position < 0 ? ordered.length : position);
  }

  function openEditor(pool) {
    editingId = pool?.id;
    readEditor = bindPoolEditor(editor, pool ?? { order: Math.max(-1, ...orderedPools(pools).map((value) => value.order)) + 1 });
    editor.querySelector(".cancel-pool").addEventListener("click", () => { editor.hidden = true; });
    frameEditor();
    editor.hidden = false;
    editor.elements.poolName.focus();
  }
  add.addEventListener("click", () => openEditor());
  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    if (busy) return;
    const pool = readEditor();
    const problems = poolProblems(pool, config?.boardSize);
    if (problems.length) {
      editor.querySelector(".pool-editor-feedback").textContent = problems.join(" ");
      return;
    }
    void perform(async () => {
      if (config?.phase === "playing" && (editingId || !completed())) throw new RoomError("既有獎池規則已鎖定。");
      await service.savePrizePool(room.id, config?.boardRevision ?? 0, pool);
      editor.hidden = true;
    });
  });
  service.watchPrizePools(room.id, (value) => { pools = value; render(); }, report);
  service.watchLotteryResults(room.id, (value) => {
    results = value;
    if (!resultsLoaded) for (const [poolId, result] of Object.entries(value)) announced.add(`${poolId}:${result.revision}`);
    announceResults();
    resultsLoaded = true;
    render();
  }, report);

  function leaveSummary() {
    const drawn = orderedPools(pools).filter((pool) => currentResult(pool));
    const pending = orderedPools(pools).filter((pool) => !currentResult(pool));
    if (!drawn.length && !pending.length) return "";
    const names = drawn.map((pool) => `${pool.name}（${results[pool.id].prizes.map((prize, index) =>
      `${pool.prizes[index].name}：${(prize.winners ?? []).map(({ nickname }) => nickname).join("、") || "無中獎者"}`).join("；")}）`);
    return `請確認發獎完成。將清除中獎結果：${names.join("、") || "無"}。將跳過未抽獎池：${pending.map(({ name }) => name).join("、") || "無"}。`;
  }

  function ask(heading, description, confirmText) {
    leaveHeading.textContent = heading;
    leaveDescription.textContent = description;
    leave.querySelector("button[value='confirm']").textContent = confirmText;
    leave.returnValue = "cancel";
    leave.showModal();
    return new Promise((resolve) => leave.addEventListener("close", () => resolve(leave.returnValue === "confirm"), { once: true }));
  }

  return {
    update(nextConfig, nextFinish, hostConnected) {
      if (config?.boardRevision !== nextConfig?.boardRevision) editor.hidden = true;
      config = nextConfig;
      finish = nextFinish;
      connected = hostConnected;
      announceResults();
      render();
    },
    hasLeaveWarning: () => Boolean(leaveSummary()),
    async confirmLeave(action) {
      const summary = leaveSummary();
      if (!summary) return true;
      const snapshot = () => JSON.stringify(orderedPools(pools).map((pool) => [pool, currentResult(pool)]));
      const initial = snapshot();
      function unchanged() {
        if (snapshot() === initial) return true;
        feedback.textContent = "獎池或中獎結果已變更，請重新確認發獎與未抽獎池後再操作。";
        return false;
      }
      const firstConfirmed = await ask("確認發獎與未抽獎池", summary, "已確認，繼續");
      if (!unchanged() || !firstConfirmed) return false;
      const lastConfirmed = await ask("最後確認", `${action}後本局中獎結果將清除，未抽獎池將跳過，無法恢復。`, `確認${action}`);
      return unchanged() && lastConfirmed;
    },
  };
}
