import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import PlatformNotes from "../frontend-vue/app/components/PlatformNotes.vue";
import {
  type DmsPagedDataContext,
  useDmsPagedData,
  type UseDmsPagedDataOptions,
} from "../node_modules/@antelopejs/dms-frontend/templates/vue/frontend-runtime/paged-data";
import {
  createDmsFrontendRuntime,
  provideDmsFrontendRuntime,
} from "../node_modules/@antelopejs/dms-frontend/templates/vue/frontend-runtime/state";

const NOTE_COUNT = 110;
/** The most notes the API answers at once. */
const API_PAGE_CAP = 50;
const NOTES = Array.from({ length: NOTE_COUNT }, (_, index) => ({
  _id: `note-${index}`,
  authorId: "op",
  authorName: "🚀 Op",
  authorEmail: null,
  content: `Note ${index}`,
  createdAt: "2026-12-01T00:00:00.000Z",
}));

interface PageRequest {
  query: { page: number; pageSize: number };
}

interface NotesPage {
  items: typeof NOTES;
  total: number;
}

async function $authFetch(
  _url: string,
  { query }: PageRequest,
): Promise<NotesPage> {
  const pageSize = Math.min(query.pageSize, API_PAGE_CAP);
  const start = (query.page - 1) * pageSize;
  return { items: NOTES.slice(start, start + pageSize), total: NOTE_COUNT };
}

interface PageContext extends DmsPagedDataContext<number> {
  $authFetch: typeof $authFetch;
}

afterEach(() => vi.unstubAllGlobals());

it("lists the oldest note once the older ones were all asked for", async () => {
  const globals = {
    useApiPagedData: (
      key: () => string,
      handler: (context: PageContext) => Promise<NotesPage>,
      options: UseDmsPagedDataOptions<NotesPage, number>,
    ) =>
      useDmsPagedData(
        key,
        (context) => handler({ ...context, $authFetch }),
        options,
      ),
    useAuthFetch: () => ({ $authFetch }),
    useI18n: () => ({ t: (key: string) => key, locale: ref("en") }),
    useConfirm: () => ({}),
    useApiErrorPresenter: () => ({ resolveError: () => null }),
    useApiErrorMessage: () => () => "",
    formatDate: () => "",
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
  const notes = mount(PlatformNotes, {
    props: { targetType: "workspace", routeParams: { id: "acme" } },
    global: {
      plugins: [
        (app) => provideDmsFrontendRuntime(app, createDmsFrontendRuntime()),
      ],
      mocks: { $t: (key: string) => key },
      stubs: {
        DmsCardPanel: { template: "<div><slot /></div>" },
        DmsEmptyState: true,
        UAvatar: true,
        UButton: { template: "<button><slot /></button>" },
        USeparator: true,
        USkeleton: true,
        UTextarea: true,
      },
    },
  });
  await flushPromises();
  const older = () =>
    notes
      .findAll("button")
      .find((button) => button.text() === "saas.notes.show_all");
  const listed = [notes.findAll("li").length];
  while (older() && listed.length < NOTE_COUNT) {
    await older()?.trigger("click");
    await flushPromises();
    listed.push(notes.findAll("li").length);
  }

  expect(listed).toEqual([2, 50, 100, 110]);
  expect(notes.findAll("li").at(-1)?.text()).toContain("Note 109");
  expect(notes.get("u-avatar-stub").attributes("text")).toBe("🚀O");
});
