// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import type { User } from "@/types/user";
import MemberOverview from "./MemberOverview";

vi.mock("mapbox-gl", () => ({ default: {} }));

afterEach(cleanup);

const member = (name: string): User => ({
  id: name.toLowerCase(),
  name,
  color: "#123456",
});
const [ann, bob] = [member("Ann"), member("Bob")];

// Ann owns a group of two and is looking at it as me
const show = (me: User, capacity: number, canUpgrade: boolean) => {
  act(() => {
    useUserStore.setState({ user: me });
    useGroupStore.setState({
      group: {
        id: "ABCD-EFGH",
        owner: ann,
        driver: null,
        members: [ann, bob],
        route: null,
        capacity,
        canUpgrade,
      },
    });
  });
  render(<MemberOverview />);
};
const prompt = () => screen.queryByText("Upgrade to allow more members");

test("the owner of a full free group is offered an upgrade", () => {
  show(ann, 2, true);
  expect(prompt()?.closest("a")?.getAttribute("href")).toBe(
    "/account/subscribe",
  );
});

test.each([
  ["a member who is not the owner", bob, 2, true],
  ["the owner while there is room", ann, 4, true],
  ["the owner of a group that cannot grow further", ann, 2, false],
])("%s sees no upgrade prompt", (_, me, capacity, canUpgrade) => {
  show(me, capacity, canUpgrade);
  expect(screen.getByText("ABCD-EFGH")).toBeTruthy();
  expect(prompt()).toBeNull();
});
