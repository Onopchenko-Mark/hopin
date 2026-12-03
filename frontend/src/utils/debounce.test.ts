// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import debounce from "./debounce";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("only the last call runs, once the wait is over", () => {
  const callback = vi.fn();
  const debounced = debounce(callback, 300);
  debounced("a");
  vi.advanceTimersByTime(200);
  debounced("b");
  vi.advanceTimersByTime(299);
  expect(callback).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(callback.mock.calls).toEqual([["b"]]);
});

test("cancel drops the waiting call, and a later call still runs", () => {
  const callback = vi.fn();
  const debounced = debounce(callback, 300);
  debounced("a");
  debounced.cancel();
  vi.advanceTimersByTime(1000);
  expect(callback).not.toHaveBeenCalled();

  debounced("b");
  vi.advanceTimersByTime(300);
  expect(callback.mock.calls).toEqual([["b"]]);
});
