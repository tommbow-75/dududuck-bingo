import { hasCompleteBoard } from "./player-board.js";

export function showRoundStart(panel, service, room, messageFor) {
  panel.innerHTML = `
    <h2>準備開局</h2>
    <label for="round-call-mode">叫號模式</label>
    <select id="round-call-mode">
      <option value="random">隨機</option>
      <option value="manual">手選</option>
    </select>
    <label class="host-participation">
      <input type="checkbox">房主也參賽
    </label>
    <form class="round-placement">
      <label for="round-placement-quota">取名人數（0 表示不取名次）</label>
      <input id="round-placement-quota" type="number" min="0" required>
      <button type="submit">儲存取名次設定</button>
    </form>
    <p class="round-readiness"></p>
    <button class="round-start-button" type="button">開始遊戲</button>
    <dialog aria-labelledby="round-incomplete-title">
      <h3 id="round-incomplete-title">仍有人未填滿棋盤</h3>
      <p class="round-incomplete"></p>
      <form method="dialog" class="setup-actions">
        <button value="wait">繼續等候</button>
        <button value="start">只讓已填完的人參賽</button>
      </form>
    </dialog>
    <p role="status" class="feedback"></p>
  `;

  const readiness = panel.querySelector(".round-readiness");
  const mode = panel.querySelector("#round-call-mode");
  const participation = panel.querySelector(".host-participation input");
  const participationLabel = panel.querySelector(".host-participation");
  const placementForm = panel.querySelector(".round-placement");
  const placementQuota = placementForm.querySelector("input");
  const placementSave = placementForm.querySelector("button");
  const button = panel.querySelector(".round-start-button");
  const dialog = panel.querySelector("dialog");
  const incomplete = panel.querySelector(".round-incomplete");
  const status = panel.querySelector("[role='status']");
  let config;
  let ready = [];
  let waiting = 0;
  let starting = false;
  let changingSettings = false;
  let shownQuota;
  let poolProblems = [];

  function render() {
    panel.hidden = config?.phase !== "arranging";
    const busy = starting || changingSettings;
    const manualMode = config?.callMode === "manual";
    button.disabled = busy || ready.length === 0 || poolProblems.length > 0;
    mode.disabled = busy;
    placementQuota.disabled = busy;
    placementSave.disabled = busy;
    participationLabel.hidden = manualMode;
    participation.disabled = busy || manualMode;
    if (!changingSettings) {
      mode.value = config?.callMode ?? "random";
      participation.checked = config?.hostParticipates === true;
      const quota = config?.placementQuota ?? 0;
      if (shownQuota !== quota) {
        placementQuota.value = quota;
        shownQuota = quota;
      }
    }
    const waitingMessage = waiting > 0
      ? `尚有 ${waiting} 人未填滿。`
      : "所有玩家都已填滿棋盤。";
    readiness.textContent = ready.length === 0
      ? `${waiting > 0 ? waitingMessage : ""}至少需要一名填滿棋盤的玩家。`
      : waitingMessage;
    if (poolProblems.length) readiness.textContent += ` 請先修正獎池設定：${poolProblems.join(" ")}`;
    if (dialog.open) incomplete.textContent = waitingMessage;
    if (panel.hidden && dialog.open) {
      dialog.close("wait");
    }
  }

  async function begin() {
    if (config?.phase !== "arranging" || ready.length === 0 || starting || changingSettings) return;
    starting = true;
    status.textContent = "";
    render();
    try {
      await service.startRound(room.id, config.boardRevision ?? 0, ready[0].uid);
    } catch (error) {
      status.textContent = messageFor(error);
    } finally {
      starting = false;
      render();
    }
  }

  button.addEventListener("click", () => {
    if (waiting === 0) {
      void begin();
      return;
    }
    dialog.returnValue = "wait";
    dialog.showModal();
    render();
  });

  dialog.addEventListener("close", () => {
    if (dialog.returnValue === "start") void begin();
  });

  async function updateSettings(operation) {
    if (config?.phase !== "arranging" || starting || changingSettings) return;
    changingSettings = true;
    status.textContent = "";
    render();
    try {
      await operation(config.boardRevision ?? 0);
    } catch (error) {
      status.textContent = messageFor(error);
    } finally {
      changingSettings = false;
      render();
    }
  }

  mode.addEventListener("change", () => {
    const selected = mode.value;
    void updateSettings((revision) => service.setCallMode(room.id, revision, selected));
  });

  participation.addEventListener("change", () => {
    const selected = participation.checked;
    void updateSettings((revision) => service.setHostParticipation(room.id, revision, selected));
  });

  placementForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const quota = Number(placementQuota.value);
    if (!Number.isSafeInteger(quota) || quota < 0) {
      status.textContent = "取名人數請填 0 或正整數。";
      return;
    }
    if ((config?.placementQuota ?? 0) === quota) return;
    void updateSettings((revision) => service.setPlacementQuota(room.id, revision, quota));
  });

  return (nextConfig, members, boards, problems = []) => {
    config = nextConfig;
    poolProblems = problems;
    ready = config ? members.filter(({ uid }) => hasCompleteBoard(config, boards[uid])) : [];
    waiting = members.length - ready.length;
    render();
  };
}
