const directions = { row: "橫排", column: "直排", diagonal: "對角線" };

export function showLineRecords(panel, service, room, onError) {
  panel.hidden = !room.isHost;
  if (!room.isHost) return;
  panel.innerHTML = `
    <h2>跨局連線紀錄</h2>
    <p class="records-empty">尚無連線紀錄。</p>
    <div class="records-table" style="overflow-x:auto">
      <table aria-label="跨局連線紀錄">
        <thead><tr><th>局次</th><th>玩家</th><th>叫號序號</th><th>答案</th><th>連線</th><th>累計連線</th><th>時間</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
  `;
  const rows = panel.querySelector("tbody");
  const empty = panel.querySelector(".records-empty");
  service.watchLineRecords(room.id, (records) => {
    empty.hidden = records.length > 0;
    rows.replaceChildren(...records.map((record) => {
      const row = document.createElement("tr");
      const values = [record.roundNumber, record.nickname, record.sequence, record.answer,
        `${directions[record.direction]} ${record.lineNumber}`, record.totalLines,
        new Date(record.recordedAt).toISOString()];
      for (const value of values) {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      }
      return row;
    }));
  }, onError);
}
