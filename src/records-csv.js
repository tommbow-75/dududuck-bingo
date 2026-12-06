const directions = { row: "橫排", column: "直排", diagonal: "對角線" };
const dateFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function csvCell(value) {
  const text = String(value);
  const safe = /^[\s\uFEFF]*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function recordsCsv(records) {
  const rows = [["局次", "玩家暱稱", "叫號序號", "叫出的答案", "連線方向", "連線編號", "累計連線數", "時間（Asia/Taipei UTC+08:00）"]];
  for (const record of records) {
    rows.push([record.roundNumber, record.nickname, record.sequence, record.answer,
      directions[record.direction], record.lineNumber, record.totalLines,
      dateFormat.format(new Date(record.recordedAt))]);
  }
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
