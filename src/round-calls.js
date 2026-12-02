export function uncalledAnswers(answers, calls) {
  const called = new Set(calls.map(({ answerId }) => answerId));
  return answers.map((answer, index) => ({ answer, answerId: String(index) }))
    .filter(({ answerId }) => !called.has(answerId));
}

export function showRoundCalls(panel, service, room, messageFor, onCalls) {
  panel.innerHTML = `
    <p class="latest-call" aria-live="polite"></p>
    <button class="next-call" type="button" hidden>下一個</button>
    <details>
      <summary>叫號紀錄</summary>
      <ol aria-label="叫號紀錄"></ol>
    </details>
    <p role="status" class="feedback"></p>
  `;

  const latest = panel.querySelector(".latest-call");
  const next = panel.querySelector(".next-call");
  const history = panel.querySelector("ol");
  const status = panel.querySelector("[role='status']");
  let config;
  let answers;
  let calls;
  let publishing = false;

  function render() {
    panel.hidden = config?.phase !== "playing" || !answers || !calls;
    if (panel.hidden || publishing) return;

    const newest = calls.at(-1);
    latest.textContent = newest
      ? `目前叫號：${answers[newest.answerId]}`
      : "等候房主叫號。";
    next.hidden = !room.isHost;
    next.disabled = uncalledAnswers(answers, calls).length === 0;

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

  next.addEventListener("click", async () => {
    if (!room.isHost || config?.phase !== "playing" || publishing) return;
    const remaining = uncalledAnswers(answers, calls);
    if (remaining.length === 0) return;

    const { answerId } = remaining[Math.floor(Math.random() * remaining.length)];
    publishing = true;
    next.disabled = true;
    status.textContent = "";
    try {
      const sequence = (calls.at(-1)?.sequence ?? 0) + 1;
      await service.publishCall(room.id, config.boardRevision, answerId, sequence);
    } catch (error) {
      onError(error);
    } finally {
      publishing = false;
      syncCalls();
    }
  });

  return (nextConfig, nextAnswers) => {
    config = nextConfig;
    answers = nextAnswers;
    render();
  };
}
