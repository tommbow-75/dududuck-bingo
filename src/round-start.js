import { hasCompleteBoard } from "./player-board.js";

export function showRoundStart(panel, service, room, messageFor) {
  panel.innerHTML = `
    <h2>準備開局</h2>
    <label class="host-participation">
      <input type="checkbox">房主也參賽
    </label>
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
  const participation = panel.querySelector(".host-participation input");
  const button = panel.querySelector(".round-start-button");
  const dialog = panel.querySelector("dialog");
  const incomplete = panel.querySelector(".round-incomplete");
  const status = panel.querySelector("[role='status']");
  let config;
  let ready = [];
  let waiting = 0;
  let starting = false;
  let changingParticipation = false;

  function render() {
    panel.hidden = config?.phase !== "arranging";
    button.disabled = starting || changingParticipation || ready.length === 0;
    participation.disabled = starting || changingParticipation;
    if (!changingParticipation) participation.checked = config?.hostParticipates === true;
    const waitingMessage = waiting > 0
      ? `尚有 ${waiting} 人未填滿。`
      : "所有玩家都已填滿棋盤。";
    readiness.textContent = ready.length === 0
      ? `${waiting > 0 ? waitingMessage : ""}至少需要一名填滿棋盤的玩家。`
      : waitingMessage;
    if (dialog.open) incomplete.textContent = waitingMessage;
    if (panel.hidden && dialog.open) {
      dialog.close("wait");
    }
  }

  async function begin() {
    if (config?.phase !== "arranging" || ready.length === 0 || starting) return;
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

  participation.addEventListener("change", async () => {
    if (config?.phase !== "arranging") return;
    changingParticipation = true;
    status.textContent = "";
    render();
    try {
      await service.setHostParticipation(room.id, config.boardRevision ?? 0, participation.checked);
    } catch (error) {
      status.textContent = messageFor(error);
    } finally {
      changingParticipation = false;
      render();
    }
  });

  return (nextConfig, members, boards) => {
    config = nextConfig;
    ready = config ? members.filter(({ uid }) => hasCompleteBoard(config, boards[uid])) : [];
    waiting = members.length - ready.length;
    render();
  };
}
