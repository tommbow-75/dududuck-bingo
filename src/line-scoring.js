import { hasCompleteBoard } from "./player-board.js";

function boardLines(size) {
  const positions = Array.from({ length: size }, (_, index) => index);
  const rows = positions.map((row) => positions.map((column) => row * size + column));
  const columns = positions.map((column) => positions.map((row) => row * size + column));
  const diagonals = [
    positions.map((index) => index * size + index),
    positions.map((index) => index * size + size - 1 - index),
  ];
  return [...rows, ...columns, ...diagonals];
}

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
      const answers = line.map((position) => board.cells[position]);
      if (!answers.every((answer) => marked.has(answer))) continue;
      total += 1;
      if (answers.includes(answerId)) added += 1;
    }

    totals[uid] = total;
    if (added > 0) playersWithNewLines.push({ uid, nickname, added });
  }

  return { totals, playersWithNewLines };
}
