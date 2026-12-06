import { MAX_ROOM_NAME_LENGTH } from "./rooms.js";

export function showRoomName(header, service, room, messageFor) {
  const heading = header.querySelector("h1");
  const feedback = document.createElement("p");
  feedback.className = "room-name-feedback feedback";
  feedback.setAttribute("role", "status");
  let input;
  let button;
  let connected = false;
  let saving = false;

  function renderButton() {
    if (button) button.disabled = !connected || saving;
  }

  if (room.isHost) {
    const form = document.createElement("form");
    form.setAttribute("aria-label", "房間名稱設定");
    form.innerHTML = `
      <label for="room-name">房間名稱</label>
      <input id="room-name" name="roomName">
      <button type="submit" disabled>儲存房間名稱</button>
    `;
    input = form.elements.roomName;
    input.maxLength = MAX_ROOM_NAME_LENGTH;
    button = form.querySelector("button");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!connected || saving) return;
      saving = true;
      feedback.textContent = "";
      renderButton();
      try {
        await service.saveRoomName(room.id, input.value);
        feedback.textContent = "房間名稱已儲存。";
      } catch (error) {
        feedback.textContent = messageFor(error);
      } finally {
        saving = false;
        renderButton();
      }
    });
    header.append(form);
  }
  header.append(feedback);

  service.watchRoomName(room.id, (name) => {
    heading.textContent = name;
    if (input) input.value = name;
  }, (error) => { feedback.textContent = messageFor(error); });

  return {
    setConnected(value) {
      connected = value;
      renderButton();
    },
  };
}
