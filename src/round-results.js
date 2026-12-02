export function showRoundResults(panel) {
  panel.innerHTML = `
    <p class="first-winners" role="status" hidden></p>
    <table aria-label="最終成績" hidden>
      <caption>最終成績</caption>
      <thead>
        <tr>
          <th scope="col">名次</th>
          <th scope="col">玩家</th>
          <th scope="col">連線數</th>
          <th class="placement-rank" scope="col" hidden>達標名次</th>
          <th scope="col">結果</th>
        </tr>
      </thead>
      <tbody></tbody>
    </table>
  `;

  const winnerBanner = panel.querySelector(".first-winners");
  const table = panel.querySelector("table");
  const placementRank = panel.querySelector(".placement-rank");
  const body = table.querySelector("tbody");

  return (config, players, sequence, firstWinners, finish) => {
    const winnerIds = firstWinners?.revision === config?.boardRevision
      && firstWinners?.sequence <= sequence
      ? firstWinners.players : {};
    const winners = players.filter(({ uid }) => winnerIds?.[uid] === true);
    winnerBanner.hidden = winners.length === 0;
    if (winners.length > 0) {
      const names = winners.map(({ nickname }) => nickname).join("、");
      winnerBanner.textContent = `${names}${winners.length > 1 ? "並列" : ""}獲勝。`;
    }

    const totals = firstWinners !== undefined && finish?.sequence <= sequence ? finish.totals : null;
    table.hidden = !totals;
    if (!totals) return;
    const hasPlacements = config.placementQuota > 0;
    placementRank.hidden = !hasPlacements;

    // players already follows the order of arrival. Equal totals keep that order.
    const standings = players
      .filter(({ uid }) => Object.hasOwn(totals, uid))
      .map((player) => ({ ...player, total: totals[player.uid] }))
      .sort((left, right) => right.total - left.total);

    let rank = 0;
    let previousTotal;
    body.replaceChildren(...standings.map(({ uid, nickname, total }, index) => {
      if (total !== previousTotal) rank = index + 1;
      previousTotal = total;

      const row = document.createElement("tr");
      const cells = [rank, nickname, total];
      if (hasPlacements) cells.push(finish.placements?.[uid] ?? "");
      cells.push(winnerIds?.[uid] === true ? "獲勝" : "");
      for (const value of cells) {
        row.insertCell().textContent = value;
      }
      return row;
    }));
  };
}
