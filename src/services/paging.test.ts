import { describe, expect, it, vi } from "vitest";
import { MAX_PAGES, PAGE_SIZE, readAllPages } from "./paging";

describe("readAllPages", () => {
  it("follows skipToken until the last page and keeps the query", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: [1, 2], skipToken: "t1" })
      .mockResolvedValueOnce({ success: true, data: [3], skipToken: "t2" })
      .mockResolvedValueOnce({ success: true, data: [4] });
    const result = await readAllPages(fetch, { filter: "x eq 1", orderBy: ["a asc"] });
    expect(result).toMatchObject({ success: true, data: [1, 2, 3, 4] });
    expect(result.skipToken).toBeUndefined();
    expect(fetch.mock.calls.map(([o]) => o)).toEqual([
      { maxPageSize: PAGE_SIZE, filter: "x eq 1", orderBy: ["a asc"] },
      { maxPageSize: PAGE_SIZE, filter: "x eq 1", orderBy: ["a asc"], skipToken: "t1" },
      { maxPageSize: PAGE_SIZE, filter: "x eq 1", orderBy: ["a asc"], skipToken: "t2" },
    ]);
  });

  it("returns the failure of a later page instead of a partial list", async () => {
    const error = new Error("boom");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ success: true, data: [1], skipToken: "t1" })
      .mockResolvedValueOnce({ success: false, data: [], error });
    const result = await readAllPages(fetch);
    expect(result.success).toBe(false);
    expect(result.error).toBe(error);
  });

  it("stops after the page limit and reports failure", async () => {
    const fetch = vi.fn().mockResolvedValue({ success: true, data: [1], skipToken: "again" });
    const result = await readAllPages(fetch);
    expect(result.success).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(MAX_PAGES);
  });
});
