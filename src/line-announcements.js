function prepareSound() {
  const AudioContext = window.AudioContext ?? window.webkitAudioContext;
  let context;

  function unlock() {
    try {
      context ??= new AudioContext();
      void context.resume().then(() => {
        if (context.state === "running") document.removeEventListener("click", unlock, true);
      }).catch(() => {});
    } catch {
      // 瀏覽器無法播放聲音時仍保留跑馬燈。
    }
  }

  if (AudioContext) document.addEventListener("click", unlock, true);

  return () => {
    if (context?.state !== "running") return;
    const now = context.currentTime;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.value = 660;
    volume.gain.setValueAtTime(0.12, now);
    volume.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    tone.connect(volume).connect(context.destination);
    tone.start(now);
    tone.stop(now + 0.25);
    tone.addEventListener("ended", () => {
      tone.disconnect();
      volume.disconnect();
    }, { once: true });
  };
}

const playLineSound = prepareSound();

export function showLineAnnouncements(panel, service, room, onError) {
  let events;
  let config;
  let calls = [];
  let displayed;
  const heardByRevision = new Map();

  function render() {
    const revision = config?.boardRevision;
    const answersBySequence = new Map(calls.map(({ answerId, sequence }) => [sequence, answerId]));
    const confirmed = config?.phase === "playing"
      ? events?.filter((event) => event.revision === revision && answersBySequence.get(event.sequence) === event.answerId)
      : [];
    const latest = confirmed?.at(-1);
    panel.hidden = !latest;
    if (!latest) return;

    const key = `${latest.revision}:${latest.sequence}`;
    if (displayed !== key) {
      displayed = key;
      const text = document.createElement("span");
      text.textContent = latest.players.map(({ nickname, added }) => `${nickname}新增 ${added} 條線`).join("、");
      panel.replaceChildren(text);
    }

    const heard = heardByRevision.get(revision) ?? 0;
    for (const { sequence } of confirmed) {
      if (sequence > heard) playLineSound();
    }
    heardByRevision.set(revision, Math.max(heard, latest.sequence));
  }

  service.watchLineEvents(room.id, (value) => {
    if (!events) {
      for (const { revision, sequence } of value) heardByRevision.set(revision, sequence);
    }
    events = value;
    render();
  }, onError);

  return (nextConfig, nextCalls) => {
    config = nextConfig;
    calls = nextCalls;
    render();
  };
}
