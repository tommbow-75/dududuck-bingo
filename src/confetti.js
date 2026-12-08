const colors = ["#e63946", "#f4a261", "#e9c46a", "#2a9d8f", "#457b9d", "#9b5de5"];
const pieceCount = 80;
const lifetime = 4000;
const fadeOut = 600;

// 左右下角各一門彩炮往上噴再飄落。
function createPieces(width, height, scale) {
  return Array.from({ length: pieceCount }, (_, index) => {
    const fromLeft = index % 2 === 0;
    return {
      color: colors[index % colors.length],
      width: 7 + Math.random() * 5,
      height: 11 + Math.random() * 8,
      x: fromLeft ? 0 : width,
      y: height,
      vx: (fromLeft ? 1 : -1) * (40 + Math.random() * 250) * scale.x,
      vy: -(450 + Math.random() * 650) * scale.y,
      angle: Math.random() * 6,
      spin: Math.random() * 10 - 5,
      phase: Math.random() * 6,
      // 三分之一的碎片晚一拍發射，形成第二波。
      delay: Math.random() * 0.25 + (index % 3 === 0 ? 0.6 : 0),
    };
  });
}

function movePiece(piece, time, step, scaleY) {
  const fallSpeed = 130 * scaleY;
  piece.vy += 900 * scaleY * step;
  if (piece.vy > fallSpeed) piece.vy += (fallSpeed - piece.vy) * Math.min(1, 6 * step);
  piece.vx *= 0.35 ** step;
  piece.x += (piece.vx + Math.sin(time * 5 + piece.phase) * 30) * step;
  piece.y += piece.vy * step;
  piece.angle += piece.spin * step;
}

function drawPiece(context, piece, time) {
  context.save();
  context.translate(piece.x, piece.y);
  context.rotate(piece.angle);
  context.scale(1, Math.abs(Math.cos(time * 6 + piece.phase)) * 0.8 + 0.2);
  context.fillStyle = piece.color;
  context.fillRect(-piece.width / 2, -piece.height / 2, piece.width, piece.height);
  context.restore();
}

// 播放一次彩炮；減少動態效果偏好下不播放。彩炮不攔截操作、播完即移除。
export function playConfetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
  const canvas = document.createElement("canvas");
  canvas.className = "confetti-burst";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);

  const width = innerWidth;
  const height = innerHeight;
  canvas.width = width * devicePixelRatio;
  canvas.height = height * devicePixelRatio;
  const context = canvas.getContext("2d");
  context.scale(devicePixelRatio, devicePixelRatio);
  // 速度以 280×540 畫面為基準，依實際畫面放大。
  const scale = { x: width / 280, y: height / 540 };
  const pieces = createPieces(width, height, scale);
  let start;
  let previous;

  function frame(timestamp) {
    start ??= timestamp;
    const time = (timestamp - start) / 1000;
    const step = Math.min((timestamp - (previous ?? timestamp)) / 1000, 0.033);
    previous = timestamp;
    context.clearRect(0, 0, width, height);
    context.globalAlpha = Math.max(0, Math.min(1, (lifetime - time * 1000) / fadeOut));
    for (const piece of pieces) {
      if (time < piece.delay) continue;
      movePiece(piece, time, step, scale.y);
      drawPiece(context, piece, time);
    }
    if (canvas.isConnected) requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
  setTimeout(() => canvas.remove(), lifetime);
  return canvas;
}
