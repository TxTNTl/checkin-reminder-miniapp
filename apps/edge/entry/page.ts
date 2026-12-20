import type { ContractVersion } from "@checkin/core";

const version: ContractVersion = "1.0.0";
const status = document.querySelector("#status");
if (!status) throw new Error("缺少工程状态栏");
status.textContent = `页面已加载 · 公共契约 v${version}`;
