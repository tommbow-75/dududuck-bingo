import { recordsCsv } from "./records-csv.js";

const directions = { row: "橫排", column: "直排", diagonal: "對角線" };

export function showLineRecords(panel, service, room, onError) {
  panel.hidden = !room.isHost;
  if (!room.isHost) return;
  panel.innerHTML = `
    <h2>跨局連線紀錄</h2>
    <p class="records-empty">尚無連線紀錄。</p>
    <button type="button" class="download-records" hidden>下載 CSV</button>
    <p class="download-feedback feedback" role="status"></p>
    <div class="records-table" style="overflow-x:auto">
      <table aria-label="跨局連線紀錄">
        <thead><tr><th>局次</th><th>玩家</th><th>叫號序號</th><th>答案</th><th>連線</th><th>累計連線</th><th>時間</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
  `;
  const rows = panel.querySelector("tbody");
  const empty = panel.querySelector(".records-empty");
  const download = panel.querySelector(".download-records");
  const feedback = panel.querySelector(".download-feedback");
  const storageKey = `dududuck-bingo:downloaded-records:${room.id}`;
  let downloadedCount = 0;
  let latestCount;
  let finished = false;
  let exporting = false;
  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (Number.isSafeInteger(saved) && saved >= 0) downloadedCount = saved;
  } catch {
    // 瀏覽器限制儲存時仍可下載，這個分頁會記住本次匯出。
  }

  function renderDownload() {
    download.hidden = !finished;
    download.disabled = exporting || !latestCount;
  }

  download.addEventListener("click", async () => {
    if (download.disabled || !finished) return;
    exporting = true;
    feedback.textContent = "正在準備 CSV…";
    renderDownload();
    try {
      const records = await service.getLineRecords(room.id);
      if (!panel.isConnected) return;
      if (records.length === 0) {
        feedback.textContent = "尚無連線紀錄。";
        return;
      }
      const url = URL.createObjectURL(new Blob([recordsCsv(records)], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `bingo-${room.id}-records.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      downloadedCount = records.length;
      try { localStorage.setItem(storageKey, String(downloadedCount)); } catch { /* 保留分頁內狀態。 */ }
      feedback.textContent = `已開始下載，共 ${records.length} 筆連線紀錄。`;
    } catch {
      if (panel.isConnected) feedback.textContent = "無法下載紀錄，請確認房間有效並重新連線後再試。";
    } finally {
      exporting = false;
      renderDownload();
    }
  });

  service.watchLineRecords(room.id, (records) => {
    latestCount = records.length;
    empty.hidden = records.length > 0;
    renderDownload();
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
  return {
    setFinished(value) { finished = value; renderDownload(); },
    hasUnexportedRecords() { return latestCount === undefined || latestCount > downloadedCount; },
  };
}
