export function uncalledAnswers(answers, calls) {
  const called = new Set(calls.map(({ answerId }) => answerId));
  return answers.map((answer, index) => ({ answer, answerId: String(index) }))
    .filter(({ answerId }) => !called.has(answerId));
}

export function showRoundCalls(panel, service, room, messageFor, onCalls) {
  panel.innerHTML = `
    <p class="latest-call" aria-live="polite"></p>
    <button class="next-call" type="button" hidden>下一個</button>
    <form class="manual-call" hidden>
      <label for="manual-answer">選擇要叫出的答案</label>
      <select id="manual-answer" required></select>
      <button type="submit">公布答案</button>
    </form>
    <button class="finish-round" type="button" hidden>結束遊戲</button>
    <details>
      <summary>叫號紀錄</summary>
      <ol aria-label="叫號紀錄"></ol>
    </details>
    <p role="status" class="feedback"></p>
  `;

  const latest = panel.querySelector(".latest-call");
  const next = panel.querySelector(".next-call");
  const manual = panel.querySelector(".manual-call");
  const manualAnswer = manual.querySelector("select");
  const manualPublish = manual.querySelector("button");
  const finishButton = panel.querySelector(".finish-round");
  const history = panel.querySelector("ol");
  const status = panel.querySelector("[role='status']");
  let config;
  let answers;
  let calls;
  let finish;
  let connected = false;
  let publishing = false;

  function render() {
    panel.hidden = config?.phase !== "playing" || !answers || !calls;
    if (panel.hidden || publishing) return;

    const newest = calls.at(-1);
    latest.textContent = newest
      ? `目前叫號：${answers[newest.answerId]}`
      : "等候房主叫號。";
    const remaining = uncalledAnswers(answers, calls);
    const manualMode = config.callMode === "manual";
    next.hidden = !room.isHost || manualMode;
    next.disabled = !connected || finish !== null || remaining.length === 0;
    manual.hidden = !room.isHost || !manualMode;
    finishButton.hidden = !room.isHost || finish !== null;
    finishButton.disabled = !connected;

    if (!manual.hidden) {
      const selected = manualAnswer.value;
      manualAnswer.replaceChildren(
        new Option("請選擇答案", ""),
        ...remaining.map(({ answer, answerId }) => new Option(answer, answerId)),
      );
      if (remaining.some(({ answerId }) => answerId === selected)) manualAnswer.value = selected;
      manualAnswer.disabled = !connected || finish !== null || remaining.length === 0;
      manualPublish.disabled = !connected || finish !== null || manualAnswer.value === "";
    }

    history.replaceChildren(...calls.map(({ answerId }) => {
      const item = document.createElement("li");
      item.textContent = answers[answerId];
      return item;
    }));
  }

  function onError(error) {
    status.textContent = messageFor(error);
  }

  function syncCalls() {
    if (publishing) return;
    onCalls(calls);
    render();
  }

  service.watchCalls(room.id, (value) => {
    calls = value;
    syncCalls();
  }, onError);

  async function updateRound(operation) {
    if (!room.isHost || !connected || config?.phase !== "playing" || finish !== null || publishing) return;
    publishing = true;
    next.disabled = true;
    manualAnswer.disabled = true;
    manualPublish.disabled = true;
    finishButton.disabled = true;
    status.textContent = "";
    try {
      await operation();
    } catch (error) {
      onError(error);
    } finally {
      publishing = false;
      syncCalls();
    }
  }

  function announce(answerId) {
    if (!answerId) return;
    const sequence = (calls.at(-1)?.sequence ?? 0) + 1;
    void updateRound(() => service.publishCall(room.id, config.boardRevision, answerId, sequence));
  }

  next.addEventListener("click", () => {
    if (config?.callMode === "manual") return;
    const remaining = uncalledAnswers(answers ?? [], calls ?? []);
    const picked = remaining[Math.floor(Math.random() * remaining.length)];
    if (picked) void announce(picked.answerId);
  });

  manualAnswer.addEventListener("change", () => {
    manualPublish.disabled = !connected || finish !== null || manualAnswer.value === "";
  });

  manual.addEventListener("submit", (event) => {
    event.preventDefault();
    if (config?.callMode === "manual") void announce(manualAnswer.value);
  });

  finishButton.addEventListener("click", () => {
    const sequence = calls.at(-1)?.sequence ?? 0;
    void updateRound(() => service.finishRound(room.id, config.boardRevision, sequence));
  });

  return (nextConfig, nextAnswers, nextFinish, nextConnected) => {
    config = nextConfig;
    answers = nextAnswers;
    finish = nextFinish;
    connected = nextConnected;
    render();
  };
}
