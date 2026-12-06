import { completedLines } from "./board-lines.js";

export function filledCells(config, board) {
  if (board?.revision !== (config.boardRevision ?? 0)) return 0;
  return Object.values(board.cells ?? {}).filter((answer) => typeof answer === "string").length;
}

export function hasCompleteBoard(config, board) {
  return filledCells(config, board) === config.boardSize ** 2;
}

export function showPlayerBoard(panel, service, room, messageFor, onRole) {
  panel.innerHTML = `
    <h2>我的棋盤</h2>
    <p class="board-progress"></p>
    <button class="fill-board" type="button">一鍵填格</button>
    <div class="board-wrap">
      <div class="board-grid"></div>
      <svg class="board-lines" aria-hidden="true"></svg>
    </div>
    <div class="board-choice" hidden>
      <label for="board-answer">選擇答案</label>
      <select id="board-answer"></select>
    </div>
    <p role="status" class="feedback"></p>
  `;

  const progress = panel.querySelector(".board-progress");
  const fill = panel.querySelector(".fill-board");
  const grid = panel.querySelector(".board-grid");
  const linesLayer = panel.querySelector(".board-lines");
  const choice = panel.querySelector(".board-choice");
  const answerSelect = choice.querySelector("select");
  const feedback = panel.querySelector("[role='status']");
  let config;
  let answers;
  let board;
  let calledAnswers = new Set();
  let cellButtons = [];
  let selectedCell = null;
  let saving = false;

  function cellsForRevision() {
    return board?.revision === (config.boardRevision ?? 0) ? board.cells ?? {} : {};
  }

  function drawLines() {
    const svgNs = "http://www.w3.org/2000/svg";
    const done = config?.phase === "playing" && cellButtons.length > 0 && hasCompleteBoard(config, board)
      ? completedLines(config.boardSize, cellsForRevision(), calledAnswers)
      : [];
    linesLayer.setAttribute("viewBox", `0 0 ${grid.offsetWidth} ${grid.offsetHeight}`);
    linesLayer.replaceChildren(...done.map((line) => {
      const first = cellButtons[line.cells[0]];
      const last = cellButtons[line.cells.at(-1)];
      const element = document.createElementNS(svgNs, "line");
      element.dataset.line = `${line.direction}-${line.lineNumber}`;
      element.setAttribute("x1", first.offsetLeft + first.offsetWidth / 2);
      element.setAttribute("y1", first.offsetTop + first.offsetHeight / 2);
      element.setAttribute("x2", last.offsetLeft + last.offsetWidth / 2);
      element.setAttribute("y2", last.offsetTop + last.offsetHeight / 2);
      return element;
    }));
  }

  function render() {
    renderBoard();
    drawLines();
  }

  function renderBoard() {
    const locked = config?.phase === "playing";
    const eligible = !room.isHost || config?.hostParticipates === true;
    const participates = locked && eligible && board !== undefined && hasCompleteBoard(config, board);
    onRole(locked && eligible && board !== undefined ? participates : null);
    panel.hidden = !eligible || (config?.phase !== "arranging" && !participates)
      || !answers || board === undefined;
    if (panel.hidden) return;

    const cellCount = config.boardSize ** 2;
    if (cellButtons.length !== cellCount) {
      grid.style.setProperty("--board-size", config.boardSize);
      cellButtons = Array.from({ length: cellCount }, (_, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.addEventListener("click", () => {
          selectedCell = index;
          feedback.textContent = "";
          render();
          answerSelect.focus();
        });
        return button;
      });
      grid.replaceChildren(...cellButtons);
    }

    const cells = cellsForRevision();
    fill.hidden = locked;
    fill.disabled = saving || hasCompleteBoard(config, board);
    progress.textContent = locked
      ? "棋盤已鎖定。"
      : `已填 ${filledCells(config, board)} / ${cellCount} 格`;
    for (const [index, button] of cellButtons.entries()) {
      const answer = answers[cells[index]];
      const marked = locked && calledAnswers.has(cells[index]);
      button.textContent = marked ? `${answer} ✓` : answer ?? String(index + 1);
      button.classList.toggle("is-called", marked);
      button.setAttribute(
        "aria-label",
        `第 ${index + 1} 格：${answer ?? "空白"}${marked ? "（已標記）" : ""}`,
      );
      button.setAttribute("aria-pressed", String(!locked && index === selectedCell));
      button.disabled = saving || locked;
    }

    choice.hidden = selectedCell === null || locked;
    if (choice.hidden) return;

    const currentAnswer = cells[selectedCell] ?? "";
    const usedAnswers = new Set(Object.values(cells));
    const options = answers.map((answer, index) => {
      const value = String(index);
      const option = new Option(answer, value);
      option.disabled = usedAnswers.has(value) && value !== currentAnswer;
      return option;
    });

    answerSelect.replaceChildren(new Option("清除這格", ""), ...options);
    answerSelect.value = currentAnswer;
    answerSelect.disabled = saving;
  }

  fill.addEventListener("click", async () => {
    if (saving) return;
    if (config?.phase !== "arranging") {
      feedback.textContent = "目前不是填格階段，無法使用一鍵填格。";
      return;
    }
    if (hasCompleteBoard(config, board)) return;
    saving = true;
    feedback.textContent = "";
    render();
    try {
      await service.fillBoard(room.id, config, answers.length);
      selectedCell = null;
    } catch (error) {
      feedback.textContent = messageFor(error);
    } finally {
      saving = false;
      render();
    }
  });

  answerSelect.addEventListener("change", async () => {
    if (config?.phase !== "arranging" || selectedCell === null) return;
    const cell = selectedCell;
    const answer = answerSelect.value;

    saving = true;
    feedback.textContent = "";
    render();
    try {
      await service.saveBoardCell(room.id, config.boardRevision ?? 0, cell, answer);
    } catch (error) {
      feedback.textContent = messageFor(error);
    } finally {
      saving = false;
      render();
    }
  });

  if (typeof ResizeObserver === "function") new ResizeObserver(drawLines).observe(grid);

  service.watchOwnBoard(room.id, (value) => {
    board = value;
    render();
  }, (error) => {
    feedback.textContent = messageFor(error);
  });

  return (nextConfig, nextAnswers, calls) => {
    if ((config?.boardRevision ?? 0) !== (nextConfig?.boardRevision ?? 0)) {
      selectedCell = null;
    }
    config = nextConfig;
    answers = nextAnswers;
    calledAnswers = new Set(calls.map(({ answerId }) => answerId));
    render();
  };
}
