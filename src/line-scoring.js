import { boardLines } from "./board-lines.js";
import { hasCompleteBoard } from "./player-board.js";

export function scoreCall(config, players, boards, calledAnswers, answerId) {
  const marked = new Set([...calledAnswers, answerId]);
  const lines = boardLines(config.boardSize);
  const totals = {};
  const playersWithNewLines = [];

  for (const { uid, nickname } of players) {
    const board = boards[uid];
    if (!hasCompleteBoard(config, board)) continue;

    let total = 0;
    let added = 0;
    for (const line of lines) {
      const answers = line.cells.map((position) => board.cells[position]);
      if (!answers.every((answer) => marked.has(answer))) continue;
      total += 1;
      if (answers.includes(answerId)) {
        added += 1;
      }
    }

    totals[uid] = total;
    if (added > 0) playersWithNewLines.push({ uid, nickname, added, total });
  }

  return { totals, playersWithNewLines };
}
