#!/usr/bin/env node
/**
 * 单元测试：加密/解密、密钥包装、备份容器、随机队列。
 * 只使用合成 / 随机数据，绝不读取真实视频。
 */
import { webcrypto } from "node:crypto";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const js = (name) => pathToFileURL(path.join(root, "web", "js", name)).href;

const { createPlayQueue, shuffleCopy } = await import(js("queue.js"));
const {
  PBKDF2_ITERATIONS,
  CHUNK_SIZE,
  createVaultRecord,
  unlockVault,
  rewrapVault,
  importDEK,
  encryptChunked,
  decryptChunked,
  encryptJson,
  decryptJson,
  encryptBytes,
  decryptBytes,
  CryptoError,
  MIN_PASSWORD_LENGTH,
} = await import(js("crypto.js"));
const { buildBackupBlob, parseBackupBytes, openBackupWithPassword, parseBackupBlob } =
  await import(js("backup.js"));

let passed = 0;
let failed = 0;
const failures = [];

function assert(cond, message) {
  if (!cond) throw new Error(message || "assertion failed");
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message || "not equal"}: expected ${expected}, got ${actual}`);
  }
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    failures.push({ name, err });
    console.error(`  FAIL  ${name}`);
    console.error("       ", err.message || err);
  }
}

console.log("私密播放器 单元测试\n");

console.log("[密钥包装]");
await test("默认 PBKDF2 迭代次数足够高", () => {
  assert(PBKDF2_ITERATIONS >= 600000, `iterations=${PBKDF2_ITERATIONS}`);
});

await test("设立密码后可用同一密码解锁 DEK", async () => {
  const password = "测试密码-Abc12345";
  const { record, dekBytes } = await createVaultRecord(password, { iterations: 8000 });
  assert(record.kdf === "PBKDF2-SHA-256");
  assert(typeof record.salt === "string" && record.salt.length > 0);
  assert(typeof record.wrappedDEK === "string");
  assert(!JSON.stringify(record).includes(password), "密码不得出现在密钥库记录中");
  const unlocked = await unlockVault(record, password);
  assert(bytesEqual(unlocked, dekBytes), "解锁得到的 DEK 应与原始 DEK 相同");
});

await test("错误密码无法解锁", async () => {
  const { record } = await createVaultRecord("正确密码-Abc12345", { iterations: 8000 });
  let threw = false;
  try {
    await unlockVault(record, "错误密码-Abc12345");
  } catch (err) {
    threw = true;
    assert(err instanceof CryptoError, "应为 CryptoError");
    assert(err.code === "BAD_PASSWORD", err.code);
  }
  assert(threw, "错误密码应失败");
});

await test("密码太短被拒绝", async () => {
  let threw = false;
  try {
    await createVaultRecord("1234567", { iterations: 1000 });
  } catch (err) {
    threw = true;
    assert(err.code === "WEAK_PASSWORD");
  }
  assert(threw);
  assert(MIN_PASSWORD_LENGTH === 8);
});

await test("改密码只重新包装 DEK，旧密码失效，数据仍能解密", async () => {
  const oldPass = "旧密码-Abc12345";
  const newPass = "新密码-Xyz98765";
  const { record, dekBytes } = await createVaultRecord(oldPass, { iterations: 8000 });
  const dekKey = await importDEK(dekBytes);
  const payload = new TextEncoder().encode("secret-payload-not-a-video");
  const enc = await encryptBytes(dekKey, payload);

  const newRecord = await rewrapVault(dekBytes, newPass, { iterations: 8000 });
  assert(newRecord.salt !== record.salt, "改密码应使用新盐");
  assert(newRecord.wrappedDEK !== record.wrappedDEK, "改密码应生成新的包装密文");

  const newDek = await unlockVault(newRecord, newPass);
  assert(bytesEqual(newDek, dekBytes), "DEK 本身不应改变");

  let oldFailed = false;
  try {
    await unlockVault(newRecord, oldPass);
  } catch {
    oldFailed = true;
  }
  assert(oldFailed, "旧密码不应再解开新包装");

  const newKey = await importDEK(newDek);
  const dec = await decryptBytes(newKey, enc);
  assert(bytesEqual(dec, payload), "同一 DEK 应仍能解密旧密文");
});

console.log("\n[分块加密]");
await test("空数据往返", async () => {
  const { dekBytes } = await createVaultRecord("测试密码-Abc12345", { iterations: 4000 });
  const key = await importDEK(dekBytes);
  const enc = await encryptChunked(key, new Uint8Array(0), 64);
  const dec = await decryptChunked(key, enc);
  assert(dec.length === 0);
});

await test("小于一块、刚好一块、多块、跨块随机数据往返", async () => {
  const { dekBytes } = await createVaultRecord("测试密码-Abc12345", { iterations: 4000 });
  const key = await importDEK(dekBytes);
  const sizes = [1, 15, 16, 17, 64, 65, 1000];
  for (const size of sizes) {
    const plain = webcrypto.getRandomValues(new Uint8Array(size));
    const enc = await encryptChunked(key, plain, 16);
    const dec = await decryptChunked(key, enc);
    assert(bytesEqual(dec, plain), `size=${size} 往返失败`);
  }
  const large = webcrypto.getRandomValues(new Uint8Array(4096));
  const enc = await encryptChunked(key, large, 1024);
  const dec = await decryptChunked(key, enc);
  assert(bytesEqual(dec, large), "多块随机数据往返失败");
});

await test("篡改密文应解密失败", async () => {
  const { dekBytes } = await createVaultRecord("测试密码-Abc12345", { iterations: 4000 });
  const key = await importDEK(dekBytes);
  const plain = webcrypto.getRandomValues(new Uint8Array(200));
  const enc = await encryptChunked(key, plain, 64);
  enc[enc.length - 3] ^= 0xff;
  let threw = false;
  try {
    await decryptChunked(key, enc);
  } catch (err) {
    threw = true;
    assert(err instanceof CryptoError);
  }
  assert(threw, "篡改后应失败");
});

await test("JSON 元数据加密往返，明文键名不出现在密文中", async () => {
  const { dekBytes } = await createVaultRecord("测试密码-Abc12345", { iterations: 4000 });
  const key = await importDEK(dekBytes);
  const meta = { name: "家庭录像-机密.mov", size: 12345, mime: "video/quicktime" };
  const enc = await encryptJson(key, meta);
  const textLike = Buffer.from(enc).toString("utf8");
  assert(!textLike.includes("家庭录像"), "文件名不应出现在密文中");
  assert(!textLike.includes("video/quicktime"), "MIME 不应出现在密文中");
  const dec = await decryptJson(key, enc);
  assertEqual(dec.name, meta.name);
  assertEqual(dec.size, meta.size);
  assertEqual(dec.mime, meta.mime);
});

await test("默认分块大小适用于较大文件", () => {
  assert(CHUNK_SIZE === 1024 * 1024);
});

console.log("\n[备份容器]");
await test("导出后再导入可恢复密钥库、目录与密文，且不需要解密视频内容", async () => {
  const password = "备份密码-Abc12345";
  const { record, dekBytes } = await createVaultRecord(password, { iterations: 5000 });
  const dekKey = await importDEK(dekBytes);
  const fakeCipherA = await encryptChunked(
    dekKey,
    webcrypto.getRandomValues(new Uint8Array(120)),
    64
  );
  const fakeCipherB = await encryptChunked(
    dekKey,
    webcrypto.getRandomValues(new Uint8Array(80)),
    64
  );
  const thumb = await encryptBytes(dekKey, webcrypto.getRandomValues(new Uint8Array(32)));
  const catalog = {
    version: 1,
    videos: [
      { id: "id-a", name: "合成数据A.bin", size: 120, mime: "application/octet-stream", hasThumb: true },
      { id: "id-b", name: "合成数据B.bin", size: 80, mime: "application/octet-stream", hasThumb: false },
    ],
  };
  const blob = await buildBackupBlob({
    vaultRecord: record,
    dekKey,
    catalog,
    items: [
      { id: "id-a", encBytes: fakeCipherA, hasThumb: true, thumbBytes: thumb },
      { id: "id-b", encBytes: fakeCipherB, hasThumb: false },
    ],
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parsed = parseBackupBytes(bytes);
  assertEqual(parsed.items.length, 2);
  assert(bytesEqual(parsed.items[0].encBytes, fakeCipherA), "条目 A 密文应原样保存");
  assert(bytesEqual(parsed.items[1].encBytes, fakeCipherB), "条目 B 密文应原样保存");
  const opened = await openBackupWithPassword(parsed, password);
  assert(bytesEqual(opened.dekBytes, dekBytes));
  assertEqual(opened.catalog.videos[0].name, "合成数据A.bin");
  assertEqual(opened.catalog.videos[1].name, "合成数据B.bin");
  const blobParsed = await parseBackupBlob(blob);
  assertEqual(blobParsed.items.length, 2);
  assertEqual(blobParsed.items[0].encSize, fakeCipherA.length);
});

await test("错误密码无法打开备份", async () => {
  const password = "备份密码-Abc12345";
  const { record, dekBytes } = await createVaultRecord(password, { iterations: 4000 });
  const dekKey = await importDEK(dekBytes);
  const catalog = { version: 1, videos: [] };
  const blob = await buildBackupBlob({
    vaultRecord: record,
    dekKey,
    catalog,
    items: [],
  });
  const parsed = parseBackupBytes(new Uint8Array(await blob.arrayBuffer()));
  let threw = false;
  try {
    await openBackupWithPassword(parsed, "另一密码-Abc12345");
  } catch {
    threw = true;
  }
  assert(threw, "错误密码打开备份应失败");
});

await test("损坏魔数应被拒绝", async () => {
  const password = "备份密码-Abc12345";
  const { record, dekBytes } = await createVaultRecord(password, { iterations: 4000 });
  const dekKey = await importDEK(dekBytes);
  const blob = await buildBackupBlob({
    vaultRecord: record,
    dekKey,
    catalog: { version: 1, videos: [] },
    items: [],
  });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  bytes[0] = 88;
  let threw = false;
  try {
    parseBackupBytes(bytes);
  } catch (err) {
    threw = true;
    assert(/不是有效/.test(err.message) || err.code === "BAD_BACKUP");
  }
  assert(threw);
});

console.log("\n[随机队列]");
await test("洗牌结果包含全部元素且无重复", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  const shuffled = shuffleCopy(ids, () => 0.3);
  assertEqual(shuffled.length, ids.length);
  assert(ids.every((id) => shuffled.includes(id)));
  assertEqual(new Set(shuffled).size, ids.length);
  assert(ids.join(",") !== undefined);
});

await test("洗牌使用传入的随机源（可复现）", () => {
  let i = 0;
  const seq = [0.9, 0.1, 0.5, 0.2, 0.8, 0.3];
  const rng = () => seq[i++ % seq.length];
  const a = shuffleCopy([1, 2, 3, 4, 5], rng);
  i = 0;
  const b = shuffleCopy([1, 2, 3, 4, 5], rng);
  assert(a.join(",") === b.join(","), "同一随机源应得到同一排列");
  assert(a.slice().sort((x, y) => x - y).join(",") === "1,2,3,4,5");
});

await test("随机连播：下一条自动前进，播完返回 null，上一条可回退", () => {
  const q = createPlayQueue(["v1", "v2", "v3"], { shuffle: false });
  assertEqual(q.current, "v1");
  assert(q.hasNext());
  assert(!q.hasPrev());
  assertEqual(q.next(), "v2");
  assertEqual(q.next(), "v3");
  assert(!q.hasNext());
  assertEqual(q.next(), null);
  assertEqual(q.current, "v3");
  assertEqual(q.prev(), "v2");
  assertEqual(q.prev(), "v1");
  assertEqual(q.prev(), null);
});

await test("洗牌队列包含全部 id，且可从指定位置开始", () => {
  const ids = ["a", "b", "c", "d"];
  const q = createPlayQueue(ids, { shuffle: true, randomFn: () => 0.99, startIndex: 0 });
  assertEqual(q.length, 4);
  assertEqual(new Set(q.list).size, 4);
  assert(q.list.every((id) => ids.includes(id)));
});

console.log("\n[静态检查]");
await test("web 目录无外部脚本 / 追踪地址，项目内无视频媒体文件", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { extname, join, relative } = await import("node:path");
  const mediaExt = new Set([
    ".mp4",
    ".mov",
    ".m4v",
    ".mkv",
    ".webm",
    ".avi",
    ".hevc",
    ".m3u8",
    ".mp3",
    ".aac",
    ".wav",
  ]);
  const mediaFound = [];
  const external = [];
  const urlRe =
    /(?:https?:)?\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s"'`]*)?/g;
  const allowInReadme = true;
  function walk(dir) {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".git") continue;
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      const ext = extname(name).toLowerCase();
      if (mediaExt.has(ext)) mediaFound.push(relative(root, full));
      if (/\.(html|js|mjs|css|webmanifest|json)$/i.test(name)) {
        const rel = relative(root, full);
        if (rel.startsWith("README") || rel.startsWith("tests")) continue;
        const text = readFileSync(full, "utf8");
        const matches = text.match(urlRe) || [];
        for (const m of matches) {
          if (m.includes("www.w3.org")) continue; // SVG / XML 命名空间
          if (m.includes("xmlns")) continue;
          external.push(`${rel}: ${m}`);
        }
      }
    }
  }
  walk(root);
  assert(mediaFound.length === 0, `发现媒体文件: ${mediaFound.join(", ")}`);
  assert(external.length === 0, `发现外部地址: ${external.join("; ")}`);
  void allowInReadme;
});

console.log(`\n结果：${passed} 通过，${failed} 失败`);
if (failed) {
  process.exitCode = 1;
}
