const colors = ["#e63946", "#f4a261", "#e9c46a", "#2a9d8f", "#457b9d", "#9b5de5"];
const pieceCount = 36;
const lifetime = 2600;

// 播放一次彩炮；減少動態效果偏好下不播放。彩炮不攔截操作、播完即移除。
export function playConfetti(root = document.body) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const burst = document.createElement("div");
  burst.className = "confetti-burst";
  burst.setAttribute("aria-hidden", "true");
  for (let index = 0; index < pieceCount; index += 1) {
    const piece = document.createElement("i");
    piece.style.setProperty("--x", `${(Math.random() * 2 - 1) * 45}vw`);
    piece.style.setProperty("--y", `${-20 - Math.random() * 40}vh`);
    piece.style.setProperty("--spin", `${Math.round(Math.random() * 720 - 360)}deg`);
    piece.style.setProperty("--delay", `${Math.round(Math.random() * 200)}ms`);
    piece.style.background = colors[index % colors.length];
    burst.append(piece);
  }
  root.append(burst);
  setTimeout(() => burst.remove(), lifetime);
  return burst;
}
