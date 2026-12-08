// 房主模板保存在 hostTemplates/<uid>，跟著房主帳號走；answers 為答案模板，prizes 為獎池模板。
import { child, get, onValue, ref, remove, set, update } from "firebase/database";

const migratedKey = "dududuck-bingo:templates-migrated";
const legacyKey = "dududuck-bingo:templates";
const localPrefixes = {
  answers: "dududuck-bingo:template:",
  prizes: "dududuck-bingo:prize-template:",
};

// 舊版只存在瀏覽器的模板，回傳 [種類, 固定 ID, 內容]；固定 ID 讓中斷後重搬不會多出一份。
function readLocalTemplates() {
  const found = [];
  const legacy = JSON.parse(localStorage.getItem(legacyKey) ?? "[]");
  for (const template of Array.isArray(legacy) ? legacy : []) {
    const id = Array.from(template?.name ?? "", (character) => character.codePointAt(0).toString(16)).join("-");
    found.push(["answers", `legacy-${id}`, template]);
  }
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

  return {
    watch(kind, onTemplates, onError) {
      return onValue(child(root, kind), (snapshot) => {
        const entries = Object.entries(snapshot.val() ?? {});
        entries.sort(([, left], [, right]) => left.name.localeCompare(right.name, "zh-Hant"));
        onTemplates(new Map(entries));
      }, onError);
    },

    save(kind, id, template) {
      return set(child(root, `${kind}/${id}`), template);
    },

    delete(kind, id) {
      return remove(child(root, `${kind}/${id}`));
    },

    // 每個瀏覽器只搬一次，原本的本機資料保留不刪。
    async importLocal() {
      if (localStorage.getItem(migratedKey)) return;
      const local = readLocalTemplates();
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
