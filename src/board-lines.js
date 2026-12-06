export function boardLines(size) {
  const positions = Array.from({ length: size }, (_, index) => index);
  const rows = positions.map((row) => ({ direction: "row", lineNumber: row + 1, cells: positions.map((column) => row * size + column) }));
  const columns = positions.map((column) => ({ direction: "column", lineNumber: column + 1, cells: positions.map((row) => row * size + column) }));
  const diagonals = [
    { direction: "diagonal", lineNumber: 1, cells: positions.map((index) => index * size + index) },
    { direction: "diagonal", lineNumber: 2, cells: positions.map((index) => index * size + size - 1 - index) },
  ];
  return [...rows, ...columns, ...diagonals];
}

export function completedLines(size, cells, calledAnswers) {
  return boardLines(size).filter((line) => line.cells.every((position) => (
    typeof cells[position] === "string" && calledAnswers.has(cells[position])
  )));
}
