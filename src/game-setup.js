import { RoomError } from "./rooms.js";

const boardSizes = {
  4: { minAnswers: 16, maxLines: 10 },
  5: { minAnswers: 25, maxLines: 12 },
};

function readSettings(form) {
  const boardSize = Number(form.elements.boardSize.value);
  const winningLines = Number(form.elements.winningLines.value);
  const callMode = form.elements.callMode.value;
  const placementQuota = form.elements.enablePlacement.checked
    ? Number(form.elements.placementQuota.value) : 0;
  const { minAnswers, maxLines } = boardSizes[boardSize];

  if (!Number.isInteger(winningLines) || winningLines < 1 || winningLines > maxLines) {
    throw new RoomError(`勝利門檻請填 1 到 ${maxLines} 條的整數。`);
  }
  if (form.elements.enablePlacement.checked && (!Number.isSafeInteger(placementQuota) || placementQuota < 1)) {
    throw new RoomError("取名人數請填大於 0 的整數。");
  }

  const answers = form.elements.answers.value.split(/\r?\n/)
    .map((value) => value.normalize("NFC").trim())
    .filter(Boolean);
  const distinctAnswers = new Set(answers);
  if (distinctAnswers.size !== answers.length) {
    throw new RoomError("請移除重複的答案。");
  }
  if (answers.length < minAnswers) {
    throw new RoomError(`至少需要 ${minAnswers} 個不同答案。`);
  }

  return { boardSize, winningLines, answers, callMode, placementQuota };
}

export function showGameSetup(panel, service, room, messageFor, onSettings) {
  panel.innerHTML = `
    <h2>遊戲設定</h2>
    <p class="setup-size" hidden></p>
    <p class="setup-target" hidden></p>
    <p class="setup-mode" hidden></p>
    <p class="setup-placement" hidden></p>
    <p class="setup-wait" hidden>房主正在準備遊戲。</p>
    <div class="setup-answers" hidden>
      <h3 id="setup-answers-heading">已確定的答案清單</h3>
      <ul aria-labelledby="setup-answers-heading"></ul>
    </div>
    <form hidden novalidate>
      <label for="board-size">棋盤尺寸</label>
      <select id="board-size" name="boardSize">
        <option value="4">4×4</option>
        <option value="5">5×5</option>
      </select>
      <label for="winning-lines">勝利門檻</label>
      <input id="winning-lines" name="winningLines" type="number" min="1" value="1">
      <label for="setup-call-mode">叫號模式</label>
      <select id="setup-call-mode" name="callMode">
        <option value="random">隨機</option>
        <option value="manual">手選</option>
      </select>
      <label class="placement-toggle">
        <input type="checkbox" name="enablePlacement">啟用取名次
      </label>
      <div class="placement-controls" hidden>
        <label for="placement-quota">取名人數</label>
        <input id="placement-quota" name="placementQuota" type="number" min="1" value="1" disabled>
      </div>
      <label for="game-answers">答案清單</label>
      <textarea id="game-answers" name="answers" rows="6" placeholder="每行一個答案"></textarea>
      <div class="setup-actions">
        <button name="phase" value="draft" type="submit">儲存設定</button>
        <button name="phase" value="arranging" type="submit">開放填格</button>
      </div>
    </form>
    <button class="setup-resize" type="button" hidden>更換棋盤尺寸</button>
    <dialog aria-labelledby="resize-heading">
      <h3 id="resize-heading">清空所有棋盤？</h3>
      <p class="resize-description"></p>
      <form method="dialog" class="setup-actions">
        <button value="cancel">取消</button>
        <button value="confirm">確認更換</button>
      </form>
    </dialog>
    <p role="status" class="feedback"></p>
  `;

  const form = panel.querySelector("form");
  const status = panel.querySelector("[role='status']");
  const size = panel.querySelector(".setup-size");
  const target = panel.querySelector(".setup-target");
  const mode = panel.querySelector(".setup-mode");
  const placement = panel.querySelector(".setup-placement");
  const placementControls = panel.querySelector(".placement-controls");
  const wait = panel.querySelector(".setup-wait");
  const answerPanel = panel.querySelector(".setup-answers");
  const answerList = answerPanel.querySelector("ul");
  const resizeButton = panel.querySelector(".setup-resize");
  const resizeDialog = panel.querySelector("dialog");
  const resizeDescription = panel.querySelector(".resize-description");

  let config;
  let answers;
  let stopWatchingAnswers;
  let initializedRevision;
  let pendingResize;

  function updateLimits() {
    const boardSize = Number(form.elements.boardSize.value);
    form.elements.winningLines.max = boardSizes[boardSize].maxLines;
  }

  function showPlacementControls() {
    const enabled = form.elements.enablePlacement.checked;
    placementControls.hidden = !enabled;
    form.elements.placementQuota.disabled = !enabled;
  }

  function render() {
    if (config === undefined) return;

    const arranging = config?.phase === "arranging";
    const open = arranging || config?.phase === "playing";
    size.hidden = config === null;
    target.hidden = config === null;
    mode.hidden = config === null;
    placement.hidden = config === null;
    if (config) {
      size.textContent = `${config.boardSize}×${config.boardSize} 棋盤`;
      target.textContent = `勝利門檻 ${config.winningLines} 條`;
      mode.textContent = config.callMode === "manual" ? "叫號模式：手選" : "叫號模式：隨機";
      placement.textContent = config.placementQuota > 0 ? `取 ${config.placementQuota} 名` : "不取名次";
    }
    answerPanel.hidden = !open || answers === undefined;
    wait.hidden = room.isHost || open;
    form.hidden = !room.isHost || open || answers === undefined;
    resizeButton.hidden = !room.isHost || !arranging || answers === undefined;
    if (resizeButton.hidden && resizeDialog.open) resizeDialog.close("cancel");

    const revision = config?.boardRevision ?? 0;
    if (initializedRevision !== revision && !form.hidden) {
      form.elements.boardSize.value = config?.boardSize ?? 4;
      form.elements.winningLines.value = config?.winningLines ?? 1;
      form.elements.callMode.value = config?.callMode ?? "random";
      form.elements.enablePlacement.checked = config?.placementQuota > 0;
      form.elements.placementQuota.value = config?.placementQuota || 1;
      form.elements.answers.value = answers.join("\n");
      updateLimits();
      showPlacementControls();
      initializedRevision = revision;
    }
    onSettings(config, answers);
  }

  function onError(error) {
    status.textContent = messageFor(error);
  }

  function watchAnswers() {
    if (stopWatchingAnswers) return;
    stopWatchingAnswers = service.watchAnswers(room.id, (nextAnswers) => {
      answers = nextAnswers;
      answerList.replaceChildren(...answers.map((answer) => {
        const item = document.createElement("li");
        item.textContent = answer;
        return item;
      }));
      render();
    }, (error) => {
      stopWatchingAnswers = undefined;
      if (room.isHost || config?.phase !== "draft") onError(error);
    });
  }

  service.watchSetup(room.id, (value) => {
    const changedRound = value?.phase === "draft" && config?.phase === "playing";
    config = value;
    if (changedRound) status.textContent = "";
    if (room.isHost || config?.phase === "arranging" || config?.phase === "playing") {
      watchAnswers();
    } else {
      stopWatchingAnswers?.();
      stopWatchingAnswers = undefined;
      answers = undefined;
    }
    render();
  }, onError);

  form.elements.boardSize.addEventListener("change", updateLimits);
  form.elements.enablePlacement.addEventListener("change", showPlacementControls);
  resizeButton.addEventListener("click", () => {
    const boardSize = config.boardSize === 4 ? 5 : 4;
    const { minAnswers, maxLines } = boardSizes[boardSize];
    if (answers.length < minAnswers) {
      status.textContent = `更換為 ${boardSize}×${boardSize} 至少需要 ${minAnswers} 個不同答案。`;
      return;
    }
    const winningLines = Math.min(config.winningLines, maxLines);
    pendingResize = { from: config, boardSize, winningLines };
    let description = `更換為 ${boardSize}×${boardSize} 會清空所有玩家的棋盤。`;
    if (winningLines !== config.winningLines) {
      description += `勝利門檻將調整為 ${winningLines} 條。`;
    }
    resizeDescription.textContent = description;
    resizeDialog.returnValue = "";
    resizeDialog.showModal();
  });

  resizeDialog.addEventListener("close", async () => {
    const request = pendingResize;
    pendingResize = undefined;
    if (!request || resizeDialog.returnValue !== "confirm") return;

    resizeButton.disabled = true;
    try {
      await service.resizeBoard(room.id, request.from, request.boardSize, request.winningLines);
      status.textContent = "已更換棋盤尺寸，請玩家重新填格。";
    } catch (error) {
      onError(error);
    } finally {
      resizeButton.disabled = false;
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const phase = event.submitter?.value ?? "draft";
    try {
      const settings = readSettings(form);
      for (const button of form.querySelectorAll("button")) button.disabled = true;
      await service.saveSetup(room.id, settings, phase, config);
      status.textContent = phase === "draft" ? "設定已儲存。" : "已開放填格。";
    } catch (error) {
      onError(error);
    } finally {
      for (const button of form.querySelectorAll("button")) button.disabled = false;
    }
  });
}
