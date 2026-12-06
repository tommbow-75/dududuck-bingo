const marqueeDuration = 9_000;

function prepareSound() {
  const AudioContext = window.AudioContext ?? window.webkitAudioContext;
  let context;
  let onStateChange = () => {};

  function isEnabled() {
    return context?.state === "running";
  }

  function unlock() {
    if (!AudioContext || isEnabled()) return;
    try {
      if (!context) {
        context = new AudioContext();
        context.addEventListener("statechange", () => onStateChange());
      }
      void context.resume().catch(() => {});
    } catch {
      // 瀏覽器無法播放聲音時仍保留跑馬燈。
    }
  }

  if (AudioContext) document.addEventListener("click", unlock, true);

  function play() {
    if (!isEnabled()) return;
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
  }

  return {
    supported: Boolean(AudioContext),
    isEnabled,
    unlock,
    play,
    onStateChange(callback) {
      onStateChange = callback;
    },
  };
}

const sound = prepareSound();

export function showLineAnnouncements(panel, service, room, onError, onPendingChange) {
  const enableSound = document.createElement("button");
  enableSound.type = "button";
  enableSound.textContent = "開啟音效";
  enableSound.hidden = true;
  enableSound.addEventListener("click", sound.unlock);
  panel.before(enableSound);
  panel.style.setProperty("--line-marquee-duration", `${marqueeDuration}ms`);

  let events;
  const historicalThrough = new Map();
  let config;
  let calls = [];
  let revision;
  let mostRecentQueued = 0;
  let displayed = false;
  let advanceTimer;
  let historyTimer;
  const queue = [];

  function renderSoundOption() {
    enableSound.hidden = config?.phase !== "playing" || !sound.supported || sound.isEnabled();
  }
  sound.onStateChange(renderSoundOption);

  function showEvent(event) {
    const text = document.createElement("span");
    text.textContent = event.players.map(({ nickname, added, total }) => (total === undefined
      ? `${nickname}新增 ${added} 條線`
      : `${nickname}完成第 ${total} 條連線（本次新增 ${added} 條）`)).join("、");
    panel.replaceChildren(text);
    panel.hidden = false;
    displayed = true;
  }

  function showHistory(event) {
    showEvent(event);
    historyTimer = setTimeout(() => {
      historyTimer = undefined;
      panel.hidden = true;
    }, marqueeDuration);
  }

  function advanceQueue() {
    if (advanceTimer === undefined && panel.isConnected && queue.length > 0) {
      clearTimeout(historyTimer);
      historyTimer = undefined;
      showEvent(queue.shift());
      sound.play();
      advanceTimer = setTimeout(() => {
        advanceTimer = undefined;
        if (queue.length === 0) panel.hidden = true;
        advanceQueue();
      }, marqueeDuration);
    }
    onPendingChange(advanceTimer !== undefined || queue.length > 0);
  }

  function render() {
    renderSoundOption();
    const nextRevision = config?.phase === "playing" ? config.boardRevision : undefined;
    if (revision !== nextRevision) {
      clearTimeout(advanceTimer);
      advanceTimer = undefined;
      clearTimeout(historyTimer);
      historyTimer = undefined;
      revision = nextRevision;
      mostRecentQueued = 0;
      displayed = false;
      queue.length = 0;
      panel.hidden = true;
    }
    if (revision === undefined || !events) {
      onPendingChange(false);
      return;
    }

    const answersBySequence = new Map(calls.map(({ answerId, sequence }) => [sequence, answerId]));
    const confirmed = events.filter((event) =>
      event.revision === revision && answersBySequence.get(event.sequence) === event.answerId);
    let latestHistory;
    for (const event of confirmed) {
      if (event.sequence <= mostRecentQueued) continue;
      if (event.sequence <= (historicalThrough.get(revision) ?? 0)) {
        latestHistory = event;
        continue;
      }
      queue.push(event);
    }
    const latest = confirmed.at(-1);
    if (latest) mostRecentQueued = Math.max(mostRecentQueued, latest.sequence);
    if (!displayed && latestHistory && queue.length === 0) {
      showHistory(latestHistory);
    }
    advanceQueue();
  }

  service.watchLineEvents(room.id, (value) => {
    if (!events) {
      for (const { revision, sequence } of value) historicalThrough.set(revision, sequence);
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
