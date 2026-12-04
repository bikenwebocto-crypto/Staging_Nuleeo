// A new signup is a tenant when /api/workspaces is first fetched; choosing
// "property owner" must refetch it without a page reload.

import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ownerModeEnabled: false }));

vi.mock("@ui/lib/useAuth", () => ({
  useAuth: () => ({
    firebaseUser: { uid: "new-user" },
    profile: { ownerModeEnabled: state.ownerModeEnabled },
  }),
}));
vi.mock("@ui/lib/queryClient", () => ({ apiRequest: vi.fn() }));
vi.mock("@/lib/activePortfolio", () => ({
  useActivePortfolio: () => ({ activeOwnerId: "new-user", setActiveOwnerId: vi.fn() }),
}));

import { useWorkspace, WorkspaceProvider } from "./workspaces";

function Probe() {
  const { workspaces, canCreate } = useWorkspace();
  return (
    <p>
      {workspaces.map((w) => w.name).join(",") || "none"}|{canCreate.join(",") || "none"}
    </p>
  );
}

afterEach(cleanup);

describe("WorkspaceProvider", () => {
  it("refetches when owner mode is turned on", async () => {
    state.ownerModeEnabled = false;
    const client = new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: Infinity,
          retry: false,
          queryFn: async () =>
            state.ownerModeEnabled
              ? {
                  workspaces: [
                    { id: "re_1", type: "real_estate", name: "Ada Real Estate", isSelf: true },
                  ],
                  lastWorkspaceId: null,
                  canCreate: ["business"],
                }
              : { workspaces: [], lastWorkspaceId: null, canCreate: [] },
        },
      },
    });
    const tree = () => (
      <QueryClientProvider client={client}>
        <WorkspaceProvider>
          <Probe />
        </WorkspaceProvider>
      </QueryClientProvider>
    );

    const view = render(tree());
    expect(await screen.findByText("none|none")).toBeTruthy();

    state.ownerModeEnabled = true;
    view.rerender(tree());
    expect(await screen.findByText("Ada Real Estate|business")).toBeTruthy();
  });
});
