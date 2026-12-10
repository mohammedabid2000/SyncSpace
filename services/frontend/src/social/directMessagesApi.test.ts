import { describe, expect, it } from "vitest";
import { mergeMessages } from "./directMessagesApi";
import type { DirectMessage } from "./directMessagesApi";

const msg = (id: string, sentAt: number, text = id): DirectMessage => ({
  id, sentAt, text, senderId: "a", recipientId: "b", readAt: null, mine: true,
});

describe("mergeMessages", () => {
  it("adds new messages in time order without duplicates", () => {
    const merged = mergeMessages([msg("1", 1), msg("2", 2)], [msg("2", 2), msg("3", 3)]);
    expect(merged.map((m) => m.id)).toEqual(["1", "2", "3"]);
  });

  it("keeps earlier pages when older history is prepended", () => {
    const merged = mergeMessages([msg("0", 0)], [msg("1", 1), msg("2", 2)]);
    expect(merged.map((m) => m.id)).toEqual(["0", "1", "2"]);
  });

  it("replaces a message with its newer copy (e.g. read receipt)", () => {
    const seen = { ...msg("1", 1), readAt: 5 };
    expect(mergeMessages([msg("1", 1)], [seen])[0].readAt).toBe(5);
  });
});
