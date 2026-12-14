import { test, expect } from "bun:test";
import { buildPingMessage } from "./ping";

const bodyOf = (p: { blocks: unknown[] }) =>
  (p.blocks[0] as { text: { text: string } }).text.text;

test("initial post carries the mention only inside an attachment", () => {
  const { initial } = buildPingMessage("channel", "hello world");
  expect(initial.text).toBe("@channel hello world");
  expect(initial.attachments[0]?.blocks[0]?.text?.text).toBe("<!channel> hello world");
  expect(JSON.stringify(initial).indexOf("<!")).toBe(JSON.stringify(initial).indexOf("<!channel>"));
});

test("final update has the token in a block, plain text, and clears the attachment", () => {
  const { final } = buildPingMessage("channel", "hello world");
  expect(final.text).toBe("@channel hello world");
  expect(final.blocks).toEqual([{ type: "section", text: { type: "mrkdwn", text: "<!channel> hello world", verbatim: true } }]);
  expect(final.attachments).toEqual([]);
});

test("keeps an inline mention in place, in either spelling", () => {
  expect(bodyOf(buildPingMessage("here", "hey @here folks").final)).toBe("hey <!here> folks");
  expect(bodyOf(buildPingMessage("here", "hey <!here> folks").final)).toBe("hey <!here> folks");
});

test("rich text body replaces the section in the final payload only", () => {
  const rt = { type: "rich_text" as const, elements: [] };
  const { initial, final } = buildPingMessage("channel", "hi @channel", rt);
  expect(final.blocks[0]).toBe(rt);
  expect(initial.attachments[0]?.blocks[0]?.text?.text).toBe("hi <!channel>");
});

test("richTextWithBroadcast swaps the bot mention in place and keeps other elements", () => {
  const { richTextWithBroadcast } = require("./ping");
  const link = { type: "link", url: "https://x.y/", text: "x.y", truncated: true };
  const block = { type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "text", text: "hi " }, { type: "user", user_id: "UBOT" }, { type: "text", text: " " }, link] }] };
  const out = richTextWithBroadcast(block, "UBOT", "here");
  expect(out.elements[0].elements).toEqual([{ type: "text", text: "hi " }, { type: "broadcast", range: "here" }, { type: "text", text: " " }, link]);
});

test("richTextWithBroadcast prepends a broadcast when there is none", () => {
  const { richTextWithBroadcast } = require("./ping");
  const block = { type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "text", text: "plain" }] }] };
  const out = richTextWithBroadcast(block, "UBOT", "channel");
  expect(out.elements[0]).toEqual({ type: "rich_text_section", elements: [{ type: "broadcast", range: "channel" }, { type: "text", text: " " }] });
  expect(out.elements[1].elements[0].text).toBe("plain");
});

test("postPing waits for file_shared events, then runs onFilesAttached", async () => {
  const { postPing, notifyFileShared } = require("./ping");
  const calls: string[] = [];
  const client = {
    chat: {
      postMessage: async () => { calls.push("post"); return { ts: "1.0" }; },
      update: async () => { calls.push("update"); return {}; },
    },
    conversations: { history: async () => { calls.push("history"); return { messages: [] }; } },
  };
  const files = [{ id: "F1", permalink: "https://x/F1" }, { id: "F2", permalink: "https://x/F2" }];
  let attached: boolean | undefined;
  const t0 = performance.now();
  const run = postPing(client, "C1", "channel", "hi", {
    files,
    onPosted: async () => { calls.push("posted"); },
    onFilesAttached: async (_ts: string, ok: boolean) => { attached = ok; calls.push("files"); },
  });
  await Bun.sleep(20);
  notifyFileShared("C1", "F1");
  notifyFileShared("C_OTHER", "F2"); // wrong channel, ignored
  await Bun.sleep(20);
  expect(attached).toBeUndefined();
  calls.push("landed");
  notifyFileShared("C1", "F2");
  expect(await run).toBe("1.0");
  expect(attached).toBe(true);
  expect(calls).not.toContain("history");
  // Attaching files reverts the ping to its posted payload, so the clean-up
  // update must run again after they land.
  expect(calls.slice(calls.indexOf("landed"))).toContain("update");
  expect(performance.now() - t0).toBeLessThan(1000);
});

test("headings and dividers become native header and divider blocks", () => {
  const { buildPingMessage, richTextWithBroadcast } = require("./ping");
  const block = { type: "rich_text", elements: [
    { type: "rich_text_section", elements: [{ type: "user", user_id: "UBOT" }, { type: "text", text: "\n" }] },
    { type: "rich_text_header", level: 1, elements: [{ type: "text", text: "Big news " }, { type: "emoji", name: "tada" }] },
    { type: "rich_text_divider" },
    { type: "rich_text_section", elements: [{ type: "text", text: "body" }] },
  ] };
  const rt = richTextWithBroadcast(block, "UBOT", "channel");
  const { final } = buildPingMessage("channel", "x", rt);
  expect(final.blocks).toEqual([
    { type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "broadcast", range: "channel" }, { type: "text", text: "\n" }] }] },
    { type: "header", text: { type: "plain_text", text: "Big news :tada:", emoji: true }, level: 1 },
    { type: "divider" },
    { type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "text", text: "body" }] }] },
  ]);
});

test("a heading too long for a header block stays as a bold line", () => {
  const { toPostableBlocks } = require("./ping");
  const long = "h".repeat(151);
  const out = toPostableBlocks({ type: "rich_text", elements: [{ type: "rich_text_header", elements: [{ type: "text", text: long }] }] });
  expect(out).toEqual([{ type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "text", text: long, style: { bold: true } }, { type: "text", text: "\n" }] }] }]);
});

test("richTextBlockToMrkdwn keeps header text", () => {
  const { richTextBlockToMrkdwn } = require("./richText");
  const block = { type: "rich_text", elements: [
    { type: "rich_text_header", elements: [{ type: "text", text: "Big news" }] },
    { type: "rich_text_section", elements: [{ type: "text", text: "body" }] },
  ] };
  expect(richTextBlockToMrkdwn(block)).toBe("*Big news*\nbody");
  expect(richTextBlockToMrkdwn({ type: "rich_text", elements: [{ type: "rich_text_divider" }] })).toBe("———\n");
});
