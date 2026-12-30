import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { receiveUpload, withAttachment } from "../backend/uploads.js";
import { createClient } from "../frontend/src/api/client.js";
import { userMessage } from "../frontend/src/features/conversation/timeline.js";
import { createMock } from "../backend/mock/backend.js";
import uploads from "../shared/uploads.cjs";

test("Windows attachment paths become local download links without exposing arbitrary paths", () => {
  const name = "簡報 & notes.PPTX";
  const uuid = "ef51c5ab-6fdd-416a-9e10-f21245ee5aa7";
  const render = (path) =>
    userMessage({
      content: [
        { type: "text", text: withAttachment({ path, name }, "整理簡報") },
      ],
    });
  const prefix =
    "C:\\Users\\Demo\\.codex-parallel\\attachments\\" + uuid + "\\";
  const html = render(prefix + name);
  assert.equal(
    render(prefix.replace(".codex-parallel", ".codex-manystride") + name),
    html,
  );
  assert.match(html, /整理簡報/);
  assert.ok(
    html.includes("/attachments/" + uuid + "/" + encodeURIComponent(name)),
  );
  assert.doesNotMatch(html, /Users|Files mentioned|\.codex-parallel/);
  assert.doesNotMatch(render("C:\\Documents\\" + name), /href=/);
  assert.doesNotMatch(render(prefix + "other.pptx"), /href=/);
});

test("upload limits are enforced before creating files even across split headers", async () => {
  const header = Buffer.from(
    JSON.stringify({ op: "send", filename: "影片.mp4" }) + "\n",
  );
  const req = Readable.from([
    header.subarray(0, header.length - 8),
    header.subarray(header.length - 8),
  ]);
  req.headers = {
    "content-length": String(header.length + uploads.maxBytes + 1),
  };
  await assert.rejects(receiveUpload(req, assert.fail), /250 MB/);
  assert.equal(uploads.validName("NUL.pdf"), false);
  assert.equal(uploads.validName("file.docx:stream.txt"), false);
  assert.equal(uploads.validName("實驗數據.csv"), true);
});

test("mock sessions send only the file name and never the attachment bytes", async () => {
  const mock = createMock({ delay: 0 });
  const api = createClient({
    mockMode: true,
    request: async (url, options) => {
      assert.equal(url, "/api");
      const body = JSON.parse(options.body);
      assert.deepEqual(body, {
        op: "send",
        mock: true,
        cwd: "/demo",
        text: "",
        filename: "notes.txt",
      });
      return Response.json(mock(body));
    },
  });
  const { id, turn } = await api("send", {
    cwd: "/demo",
    text: "",
    upload: new File(["private"], "notes.txt"),
  });
  assert.deepEqual(mock({ op: "live", id }).items[0].content, [
    { type: "attachment", name: "notes.txt" },
  ]);
  mock({ op: "stop", id, turnId: turn });
});

test("long paste thresholds count Unicode characters and explicit lines", () => {
  assert.equal(uploads.isLongPaste("🌱".repeat(2000)), false);
  assert.equal(uploads.isLongPaste("🌱".repeat(2001)), true);
  assert.equal(uploads.isLongPaste("line\r\n".repeat(15)), false);
  assert.equal(uploads.isLongPaste("line\r\n".repeat(16)), true);
  assert.equal(uploads.isLongPaste("\n".repeat(3000)), false);
});

test("long messages count code points and preserve original text without injected rules", () => {
  const limit = "🌱".repeat(2000);
  assert.deepEqual(uploads.messageFields(limit), { text: limit });
  const source = limit + "！";
  const long = uploads.messageFields(source, (text) => text + "agent rules");
  assert.deepEqual(long, { longInput: source, text: "agent rules" });
  assert.equal(uploads.inputPreview(source), "…" + "🌱".repeat(299) + "！");
  assert.equal(
    uploads.inputPreview("first\r\nsecond\nthird\nfourth\n\n"),
    "second\nthird\nfourth",
  );
  assert.deepEqual(
    uploads.messageFields("hi", (text) => text + source),
    { text: "hi" + source },
  );
});

test("mock long messages keep expandable originals in the sending tab only", async () => {
  const mock = createMock({ delay: 0 });
  const mockInputs = new Map();
  const original = "private".repeat(400) + "\na\nb\nc";
  const api = createClient({
    mockMode: true,
    mockInputs,
    request: async (url, options) => {
      assert.equal(url, "/api");
      assert.doesNotMatch(options.body, /private/);
      return Response.json(mock(JSON.parse(options.body)));
    },
  });
  const { id, turn } = await api("send", {
    cwd: "/demo",
    ...uploads.messageFields(original),
  });
  const message = mock({ op: "live", id }).items[0];
  const html = userMessage(message);
  const key = message.content[0].inputId;
  assert.equal(mockInputs.get(key).text, original);
  assert.ok(html.includes('data-input-key="' + key + '"'));
  assert.match(html, /input\.txt/);
  assert.match(html, /a\nb\nc/);
  assert.doesNotMatch(html, /href=|private/);
  mock({ op: "stop", id, turnId: turn });
});
