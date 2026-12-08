Status: ready-for-agent

# 獎池與模板操作改善

## 問題

房主在獎池模板編輯區多按一次「新增模板獎池」，多出的獎池無法刪除；空白獎池又使整份獎池模板無法儲存。多個獎池排在一起時也看不出邊界。已儲存的模板無法移除。

## 解法

依 `docs/decision-tree.md` 的 D64（框與底色）、D65（模板草稿的刪除與取消）、D66（刪除已儲存模板）。用詞依 `GLOSSARY.md`。

## 驗收方式

沿用既有做法：以手機尺寸的公開操作流程寫 Playwright 測試（`tests/`），搭配 Firebase 模擬器。不為此新增單元測試層。

## 不在範圍

- 編輯已儲存的模板。
- 資料庫規則變更（現行規則已允許房主本人刪除自己的模板）。
- 抽獎分配邏輯。

## 工單

- [01：獎池模板草稿可刪除獎池與取消編輯](issues/01-template-draft-pool-removal.md)
- [02：每個獎池有框與底色](issues/02-pool-frame-and-color.md)
- [03：刪除已儲存的模板](issues/03-delete-saved-templates.md)
