// 房主模板保存在 hostTemplates/<uid>，跟著房主帳號走；answers 為答案模板，prizes 為獎池模板。
import { child, get, onValue, ref, remove, set, update } from "firebase/database";
import { RoomError } from "./rooms.js";

const migratedKey = "dududuck-bingo:templates-migrated";
const legacyKey = "dududuck-bingo:templates";
const localPrefixes = {
  answers: "dududuck-bingo:template:",
  prizes: "dududuck-bingo:prize-template:",
};

const maxPathBytes = 768; // Realtime Database 的路徑長度上限。
const byteLength = (text) => new TextEncoder().encode(text).length;

// value 底下最長子路徑的位元組數，含斜線。
function deepestPathBytes(value) {
  if (!value || typeof value !== "object") return 0;
  return Math.max(0, ...Object.entries(value).map(([key, next]) => 1 + byteLength(key) + deepestPathBytes(next)));
}

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// 最早的陣列格式沒有 ID，以名稱的字碼產生。同名時最後一筆沿用原 ID（先前版本實際寫入的就是它），
// 其餘加序號；超過路徑上限而寫不進去的才改用名稱雜湊。
async function readLegacyTemplates(uid) {
  const legacy = JSON.parse(localStorage.getItem(legacyKey) ?? "[]");
  const templates = (Array.isArray(legacy) ? legacy : []).filter((template) => template?.name && template.settings);
  const copies = new Map();
  const found = [];
  for (const template of templates.reverse()) {
    const copy = (copies.get(template.name) ?? 0) + 1;
    copies.set(template.name, copy);
    const suffix = copy > 1 ? `_${copy}` : "";
    const codes = Array.from(template.name, (character) => character.codePointAt(0).toString(16)).join("-");
    let id = `legacy-${codes}${suffix}`;
    if (byteLength(`/hostTemplates/${uid}/answers/${id}`) + deepestPathBytes(template) > maxPathBytes) {
      id = `legacy-sha256-${await sha256(template.name)}${suffix}`;
    }
    found.unshift(["answers", id, template]);
  }
  return found;
}

// 舊版只存在瀏覽器的模板，回傳 [種類, 固定 ID, 內容]；固定 ID 讓中斷後重搬不會多出一份。
async function readLocalTemplates(uid) {
  const found = await readLegacyTemplates(uid);
  for (const [kind, prefix] of Object.entries(localPrefixes)) {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix)) found.push([kind, key.slice(prefix.length), JSON.parse(localStorage.getItem(key))]);
    }
  }
  return found.filter(([kind, , template]) =>
    template?.name && (kind === "answers" ? template.settings : template.prizePools));
}

export function createTemplateStore(database, uid) {
  const root = ref(database, `hostTemplates/${uid}`);
  let connected = false;
  const stopConnectionWatch = onValue(ref(database, ".info/connected"), (snapshot) => {
    connected = snapshot.val() === true;
  });
  // 離線時 SDK 會先改本地畫面並把寫入排入佇列，所以未連線就不送出。
  function requireConnection() {
    if (!connected) throw new RoomError("目前未連線，請恢復連線後再試。");
  }

  return {
    close: stopConnectionWatch,

    watch(kind, onTemplates, onError) {
      return onValue(child(root, kind), (snapshot) => {
        const entries = Object.entries(snapshot.val() ?? {});
        entries.sort(([, left], [, right]) => left.name.localeCompare(right.name, "zh-Hant"));
        onTemplates(new Map(entries));
      }, onError);
    },

    async save(kind, id, template) {
      requireConnection();
      await set(child(root, `${kind}/${id}`), template);
    },

    async delete(kind, id) {
      requireConnection();
      await remove(child(root, `${kind}/${id}`));
    },

    // 每個瀏覽器只搬一次，原本的本機資料保留不刪。
    async importLocal() {
      if (localStorage.getItem(migratedKey)) return;
      const local = await readLocalTemplates(uid);
      if (!local.length) return;
      const saved = (await get(root)).val() ?? {};
      const names = {};
      const writes = {};
      for (const [kind, id, template] of local) {
        if (saved[kind]?.[id]) continue;
        names[kind] ??= new Set(Object.values(saved[kind] ?? {}).map(({ name }) => name));
        let { name } = template;
        for (let copy = 2; names[kind].has(name); copy += 1) name = `${template.name}（${copy}）`;
        names[kind].add(name);
        writes[`${kind}/${id}`] = { ...template, name };
      }
      if (Object.keys(writes).length) await update(root, writes);
      localStorage.setItem(migratedKey, uid);
    },
  };
}
