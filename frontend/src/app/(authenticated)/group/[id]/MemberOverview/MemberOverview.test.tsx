// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { useGroupStore } from "@/stores/GroupStore";
import { useUserStore } from "@/stores/UserStore";
import type { User } from "@/types/user";
import MemberOverview from "./MemberOverview";

afterEach(cleanup);

const member = (name: string): User => ({
  id: name.toLowerCase(),
  name,
  color: "#123456",
});
const [ann, bob] = [member("Ann"), member("Bob")];

// Ann owns a group of two and is looking at it as me
const show = (me: User, members: User[]) => {
  act(() => {
    useUserStore.setState({ user: me });
    useGroupStore.setState({
      group: {
        id: "ABCD-EFGH",
        owner: members[0],
        driver: null,
        members,
        route: null,
      },
    });
  });
  render(<MemberOverview />);
};

test("a supporter has a crown next to their name, others do not", () => {
  show(bob, [{ ...ann, isSupporter: true }, bob]);
  const crowns = screen.getAllByRole("img", { name: "Supporter" });
  expect(crowns).toHaveLength(1);
  expect(crowns[0].parentElement?.textContent).toBe("AnnSupporter");
});

test("there is nothing to upgrade, however many members there are", () => {
  const many = ["C", "D", "E", "F", "G"].map(member);
  show(ann, [ann, bob, ...many]);
  expect(screen.getByText("Participants (7)")).toBeTruthy();
  expect(screen.queryByText(/upgrade|subscribe|full/i)).toBeNull();
  expect(screen.queryByRole("img", { name: "Supporter" })).toBeNull();
});
