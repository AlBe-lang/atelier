// 윈도우 자동 시험에서만: 키 저장(DPAPI) PowerShell이 왜 실패하는지 오류를 그대로 보여 준다. 시험 값만 쓴다
import { spawnSync } from "node:child_process";
const { PS_ENCRYPT, PS_DECRYPT } = await import("../../server/secrets.ts");
const env = { ...process.env }; for (const k of Object.keys(env)) if (k.toLowerCase() === "psmodulepath") delete env[k];   // 두레와 같은 조건
const PS = ["-NoProfile", "-NonInteractive", "-Command"];
const enc = spawnSync("powershell.exe", [...PS, PS_ENCRYPT], { input: Buffer.from("시험-값-123", "utf8").toString("base64"), encoding: "utf8", windowsHide: true, env });
console.log("encrypt code", enc.status, "out", (enc.stdout || "").length, "err", enc.stderr, enc.error);
const dec = spawnSync("powershell.exe", [...PS, PS_DECRYPT], { input: enc.stdout, encoding: "utf8", windowsHide: true, env });
console.log("decrypt code", dec.status, "value", Buffer.from((dec.stdout || "").trim(), "base64").toString("utf8"), "err", dec.stderr);
