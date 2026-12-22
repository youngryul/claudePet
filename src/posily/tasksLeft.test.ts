import { afterEach, describe, expect, it, vi } from "vitest";
import { backend } from "@/lib/backend";
import { posilyApi, type PosilyTask } from "./api";
import { countLeft, fetchTasksLeft } from "./tasksLeft";

vi.mock("@/lib/backend", () => ({ backend: { posilyGetKey: vi.fn() } }));

const tasks = (...done: boolean[]) => done.map((completed) => ({ completed }) as PosilyTask);

afterEach(() => vi.restoreAllMocks());

describe("tasksLeft", () => {
  it("counts unfinished tasks and tells 'all done' from 'no tasks'", () => {
    expect(countLeft(tasks(true, false, false))).toBe(2);
    expect(countLeft(tasks(true, true))).toBe(0);
    expect(countLeft([])).toBeNull();
  });

  it("does not call the server without a key", async () => {
    vi.mocked(backend.posilyGetKey).mockResolvedValue(null);
    const today = vi.spyOn(posilyApi, "today");
    expect(await fetchTasksLeft()).toBeNull();
    expect(today).not.toHaveBeenCalled();
  });

  it("returns the count, or null when the request fails", async () => {
    vi.mocked(backend.posilyGetKey).mockResolvedValue("psl_test");
    const today = vi.spyOn(posilyApi, "today").mockResolvedValueOnce({ date: "2026-01-05", tasks: tasks(false, true) });
    expect(await fetchTasksLeft()).toBe(1);
    today.mockRejectedValueOnce(new Error("offline"));
    expect(await fetchTasksLeft()).toBeNull();
  });
});
