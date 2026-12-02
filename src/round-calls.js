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
    const remaining = uncalledAnswers(answers, calls);
    const manualMode = config.callMode === "manual";
    next.hidden = !room.isHost || manualMode;
    next.disabled = remaining.length === 0;
    manual.hidden = !room.isHost || !manualMode;

    if (!manual.hidden) {
      const selected = manualAnswer.value;
      manualAnswer.replaceChildren(
        new Option("請選擇答案", ""),
        ...remaining.map(({ answer, answerId }) => new Option(answer, answerId)),
      );
      if (remaining.some(({ answerId }) => answerId === selected)) manualAnswer.value = selected;
      manualAnswer.disabled = remaining.length === 0;
      manualPublish.disabled = manualAnswer.value === "";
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

  async function announce(answerId) {
    if (!room.isHost || config?.phase !== "playing" || publishing || !answerId) return;
    publishing = true;
    next.disabled = true;
    manualAnswer.disabled = true;
    manualPublish.disabled = true;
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
  }

  next.addEventListener("click", () => {
    if (config?.callMode === "manual") return;
    const remaining = uncalledAnswers(answers ?? [], calls ?? []);
    const picked = remaining[Math.floor(Math.random() * remaining.length)];
    if (picked) void announce(picked.answerId);
  });

  manualAnswer.addEventListener("change", () => {
    manualPublish.disabled = manualAnswer.value === "";
  });

  manual.addEventListener("submit", (event) => {
    event.preventDefault();
    if (config?.callMode === "manual") void announce(manualAnswer.value);
  });

  return (nextConfig, nextAnswers) => {
    config = nextConfig;
    answers = nextAnswers;
    render();
  };
}
