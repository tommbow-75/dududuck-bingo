import { hasCompleteBoard } from "./player-board.js";

function boardLines(size) {
  const positions = Array.from({ length: size }, (_, index) => index);
  const rows = positions.map((row) => ({ direction: "row", lineNumber: row + 1, cells: positions.map((column) => row * size + column) }));
  const columns = positions.map((column) => ({ direction: "column", lineNumber: column + 1, cells: positions.map((row) => row * size + column) }));
  const diagonals = [
    { direction: "diagonal", lineNumber: 1, cells: positions.map((index) => index * size + index) },
    { direction: "diagonal", lineNumber: 2, cells: positions.map((index) => index * size + size - 1 - index) },
  ];
  return [...rows, ...columns, ...diagonals];
}

export function scoreCall(config, players, boards, calledAnswers, answerId) {
  const marked = new Set([...calledAnswers, answerId]);
  const lines = boardLines(config.boardSize);
  const totals = {};
  const playersWithNewLines = [];
  const newLines = [];

  for (const { uid, nickname } of players) {
    const board = boards[uid];
    if (!hasCompleteBoard(config, board)) continue;

    let total = 0;
    let added = 0;
    const completed = [];
    for (const line of lines) {
      const answers = line.cells.map((position) => board.cells[position]);
      if (!answers.every((answer) => marked.has(answer))) continue;
      total += 1;
      if (answers.includes(answerId)) {
        added += 1;
        completed.push({ direction: line.direction, lineNumber: line.lineNumber });
      }
    }

    totals[uid] = total;
    if (added > 0) playersWithNewLines.push({ uid, nickname, added });
    for (const line of completed) newLines.push({ playerUid: uid, nickname, ...line, totalLines: total });
  }

  return { totals, playersWithNewLines, newLines };
}
