/**
 * Действия над строками списка: выбор, избранное, удаление и перенос.
 *
 * Строка названа ключом `вид:id`: `session` — чат, `channel` — локальный
 * канал, `server` — комната на сервере.
 */
import { computed, ref, type Ref } from "vue";
import { relocateRoom, type RelocateMode, type RelocateSource } from "@/application/messenger-relocate";
import { peopleRoomTag } from "@/application/server-search";
import { rowPlaceId } from "@/domain/messenger/list-filter";
import { HOME_PATH, type ShellPath } from "@/domain/messenger/nav";
import { LOCAL_PLACE_ID, placeIdOfProject, placeIdOfSession, type Place } from "@/domain/messenger/place";
import type { RecentRow } from "@/domain/messenger/recent";
import { relocatePlaces, relocateProjects } from "@/domain/messenger/relocate";
import type { Room } from "@/domain/messenger/room";
import type { TranslateFn } from "@/i18n/types";
import { loadSessions, pinSession, removeSession, sessions } from "@/lib/app/store";
import { clientFor, type ServerPeopleRoom } from "@/lib/server/gena-server";
import { deleteMembership, deleteRoom, listMemberships, putRoom } from "@/storage/db";
import type { Session } from "@/storage/types";
import type { PlaceData } from "./usePlaceData";

export interface ListActionsDeps {
  path: Ref<ShellPath>;
  place: PlaceData;
  /** Места, между которыми можно переносить. */
  places: () => readonly Place[];
  /** Показать панель выбора места: она стоит в начале списка. */
  revealRelocate: () => Promise<void>;
  t: TranslateFn;
}

type PinnableSelection = { kind: "session" | "channel"; id: string; pinned: boolean };

export function rowKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

export function useListActions({ path, place, places, revealRelocate, t }: ListActionsDeps) {
  const { channelProjectIdOf, listPlaceId, loadPeopleRooms, peopleRooms, projects, reloadShell, rooms, servers } = place;

  const selecting = ref(false);
  const selectedKeys = ref<string[]>([]);
  const pendingDelete = ref<{ keys: string[]; title: string; channel: boolean; many: boolean } | null>(null);
  const deleteError = ref("");

  const pendingRelocate = ref<{
    mode: RelocateMode;
    sources: RelocateSource[];
    title: string;
    many: boolean;
    sourcePlaceId: string;
    serverRoom: boolean;
  } | null>(null);

  const relocatePlaceId = ref(LOCAL_PLACE_ID);
  const relocateProjectId = ref("");
  const relocateError = ref("");
  const relocateBusy = ref(false);

  function toggleSelected(key: string): void {
    selectedKeys.value = selectedKeys.value.includes(key)
      ? selectedKeys.value.filter((item) => item !== key)
      : [...selectedKeys.value, key];
  }

  function startSelect(): void {
    selecting.value = true;
    selectedKeys.value = [];
  }

  function stopSelect(): void {
    selecting.value = false;
    selectedKeys.value = [];
  }

  async function toggleFavoriteSession(sessionId: string, pinned: boolean): Promise<void> {
    await pinSession(sessionId, !pinned);
  }

  async function toggleFavoriteRoom(room: Room): Promise<void> {
    await putRoom({ ...room, pinned: room.pinned !== true, updatedAt: Date.now() });
    await reloadShell();
  }

  const selectedPinnable = computed(() => {
    const items: PinnableSelection[] = [];
    for (const key of selectedKeys.value) {
      const split = key.indexOf(":");
      const kind = key.slice(0, split);
      const id = key.slice(split + 1);
      if (kind === "session") {
        const session = sessions.value.find((item) => item.id === id);
        if (session) items.push({ kind: "session", id, pinned: session.pinned === true });
      } else if (kind === "channel") {
        const room = rooms.value.find((item) => item.id === id);
        if (room) items.push({ kind: "channel", id, pinned: room.pinned === true });
      }
    }
    return items;
  });

  const selectedAllPinned = computed(
    () => selectedPinnable.value.length > 0 && selectedPinnable.value.every((item) => item.pinned),
  );

  async function pinSelected(): Promise<void> {
    if (selectedPinnable.value.length === 0) return;
    const pinned = !selectedAllPinned.value;
    for (const item of selectedPinnable.value) {
      if (item.kind === "session") await pinSession(item.id, pinned);
      else {
        const room = rooms.value.find((entry) => entry.id === item.id);
        if (room) await putRoom({ ...room, pinned, updatedAt: Date.now() });
      }
    }
    await reloadShell();
  }

  function askDelete(keys: string[], title: string, channel: boolean): void {
    deleteError.value = "";
    pendingDelete.value = { keys, title, channel, many: keys.length > 1 };
  }

  function askDeleteSelected(): void {
    if (selectedKeys.value.length !== 1) {
      askDelete(selectedKeys.value, "", false);
      return;
    }
    const key = selectedKeys.value[0]!;
    const split = key.indexOf(":");
    const kind = key.slice(0, split);
    const id = key.slice(split + 1);
    if (kind === "session") {
      const title = sessions.value.find((item) => item.id === id)?.title || t("messenger.untitled");
      askDelete([key], title, false);
      return;
    }
    if (kind === "channel") {
      const title = rooms.value.find((item) => item.id === id)?.title || t("messenger.untitled");
      askDelete([key], title, true);
      return;
    }
    const room = peopleRooms.value.find((item) => item.id === id);
    askDelete([key], room?.title || t("messenger.untitled"), room?.kind === "channel");
  }

  async function confirmDelete(): Promise<void> {
    const pending = pendingDelete.value;
    if (!pending) return;
    pendingDelete.value = null;
    try {
      for (const key of pending.keys) await deleteListItem(key);
      stopSelect();
      await loadSessions();
      await reloadShell();
      if (path.value.level === "room") {
        const gone = pending.keys.some((key) => key.endsWith(`:${path.value.sessionId}`) || key.endsWith(`:${path.value.roomId}`));
        if (gone) path.value = { ...HOME_PATH };
      }
      if (path.value.placeId && path.value.placeId !== LOCAL_PLACE_ID) await loadPeopleRooms();
    } catch (err) {
      deleteError.value = err instanceof Error ? err.message : t("messenger.deleteFailed");
    }
  }

  async function deleteListItem(key: string): Promise<void> {
    const split = key.indexOf(":");
    const kind = key.slice(0, split);
    const id = key.slice(split + 1);
    if (kind === "session") {
      const result = await removeSession(id);
      if (result.message) throw new Error(result.message);
      const owned = rooms.value.filter(
        (room) => room.sessionId === id && (room.kind === "chat" || room.kind === "quick"),
      );
      for (const room of owned) await deleteRoom(room.id);
      return;
    }
    if (kind === "channel") {
      const room = rooms.value.find((item) => item.id === id);
      if (!room) return;
      if (room.sessionId) {
        const result = await removeSession(room.sessionId);
        if (result.message) throw new Error(result.message);
      }
      const members = await listMemberships("channel", room.id);
      for (const member of members) await deleteMembership(member.id);
      await deleteRoom(room.id);
      return;
    }
    if (kind === "server") {
      const placeId = path.value.placeId;
      const server = placeId ? servers.value.find((item) => item.id === placeId) : undefined;
      if (!server) throw new Error(t("messenger.deleteFailed"));
      const client = await clientFor(server);
      await client.deletePeopleRoom(id);
      const tag = peopleRoomTag(id);
      const session = sessions.value.find((item) => item.tags?.includes(tag) && item.serverRef === placeId);
      if (session) await removeSession(session.id);
    }
  }

  const relocatePlaceChoices = computed(() => {
    const pending = pendingRelocate.value;
    if (!pending) return [];
    return pending.sources.reduce(
      (choices, source) => {
        const placeId = source.kind === "server" ? source.placeId : pending.sourcePlaceId;
        const allowed = new Set(relocatePlaces(places(), placeId, source.kind === "server").map((place) => place.id));
        return choices.filter((place) => allowed.has(place.id));
      },
      [...places()],
    );
  });

  const relocateProjectChoices = computed(() => relocateProjects(projects.value, relocatePlaceId.value));

  function askRelocate(
    mode: RelocateMode,
    source: RelocateSource,
    title: string,
    sourcePlaceId: string,
    serverRoom: boolean,
    projectId: string | null,
  ): void {
    relocateError.value = "";
    pendingRelocate.value = { mode, sources: [source], title, many: false, sourcePlaceId, serverRoom };
    relocatePlaceId.value = sourcePlaceId;
    relocateProjectId.value = projectId ?? "";
    void revealRelocate();
  }

  function relocateSourceOf(key: string): { source: RelocateSource; placeId: string; projectId: string | null } | null {
    const split = key.indexOf(":");
    const kind = key.slice(0, split);
    const id = key.slice(split + 1);
    if (kind === "session") {
      const session = sessions.value.find((item) => item.id === id);
      if (!session) return null;
      return {
        source: { kind: "session", id },
        placeId: placeIdOfSession(session) ?? LOCAL_PLACE_ID,
        projectId: session.projectId ?? null,
      };
    }
    if (kind === "channel") {
      const room = rooms.value.find((item) => item.id === id);
      if (!room) return null;
      return { source: { kind: "channel", id }, placeId: room.placeId, projectId: channelProjectIdOf(room) };
    }
    if (kind === "server") {
      const placeId = listPlaceId.value;
      if (!placeId || placeId === LOCAL_PLACE_ID) return null;
      const room = peopleRooms.value.find((item) => item.id === id);
      return { source: { kind: "server", id, placeId }, placeId, projectId: room?.projectId ?? null };
    }
    return null;
  }

  function askRelocateSelected(mode: RelocateMode): void {
    const resolved = selectedKeys.value
      .map(relocateSourceOf)
      .filter((item): item is NonNullable<ReturnType<typeof relocateSourceOf>> => item !== null);
    if (resolved.length === 0) return;
    if (resolved.length === 1) {
      const only = resolved[0]!;
      const title =
        only.source.kind === "session"
          ? sessions.value.find((item) => item.id === only.source.id)?.title || t("messenger.untitled")
          : only.source.kind === "channel"
            ? rooms.value.find((item) => item.id === only.source.id)?.title || t("messenger.untitled")
            : peopleRooms.value.find((item) => item.id === only.source.id)?.title || t("messenger.untitled");
      askRelocate(mode, only.source, title, only.placeId, only.source.kind === "server", only.projectId);
      return;
    }
    const placeIds = new Set(resolved.map((item) => item.placeId));
    const projectIds = new Set(resolved.map((item) => item.projectId ?? ""));
    relocateError.value = "";
    pendingRelocate.value = {
      mode,
      sources: resolved.map((item) => item.source),
      title: "",
      many: true,
      sourcePlaceId: placeIds.size === 1 ? resolved[0]!.placeId : LOCAL_PLACE_ID,
      serverRoom: resolved.some((item) => item.source.kind === "server"),
    };
    relocatePlaceId.value = placeIds.size === 1 ? resolved[0]!.placeId : relocatePlaceChoices.value[0]?.id ?? LOCAL_PLACE_ID;
    relocateProjectId.value = projectIds.size === 1 ? (resolved[0]!.projectId ?? "") : "";
    void revealRelocate();
  }

  function askRelocateRow(mode: RelocateMode, row: RecentRow): void {
    const placeId = rowPlaceId(row) ?? LOCAL_PLACE_ID;
    if (row.kind === "channel") {
      askRelocate(mode, { kind: "channel", id: row.id }, row.title || t("messenger.untitled"), placeId, false, row.room.projectId);
      return;
    }
    askRelocate(mode, { kind: "session", id: row.id }, row.title || t("messenger.untitled"), placeId, false, row.room.projectId);
  }

  function askRelocateSession(mode: RelocateMode, session: Session): void {
    const placeId = placeIdOfSession(session) ?? LOCAL_PLACE_ID;
    askRelocate(
      mode,
      { kind: "session", id: session.id },
      session.title || t("messenger.untitled"),
      placeId,
      false,
      session.projectId ?? null,
    );
  }

  function askRelocateChannel(mode: RelocateMode, room: Room): void {
    askRelocate(mode, { kind: "channel", id: room.id }, room.title, room.placeId, false, channelProjectIdOf(room));
  }

  function askRelocateServer(mode: RelocateMode, room: ServerPeopleRoom): void {
    const placeId = listPlaceId.value;
    if (!placeId || placeId === LOCAL_PLACE_ID) return;
    askRelocate(mode, { kind: "server", id: room.id, placeId }, room.title, placeId, true, room.projectId ?? null);
  }

  function chooseRelocatePlace(placeId: string): void {
    relocatePlaceId.value = placeId;
    const project = projects.value.find((item) => item.id === relocateProjectId.value);
    if (!project || placeIdOfProject(project) !== placeId) relocateProjectId.value = "";
  }

  function cancelRelocate(): void {
    pendingRelocate.value = null;
    relocateError.value = "";
    relocateBusy.value = false;
  }

  async function confirmRelocate(): Promise<void> {
    const pending = pendingRelocate.value;
    if (!pending || relocateBusy.value) return;
    relocateBusy.value = true;
    relocateError.value = "";
    try {
      for (const source of pending.sources) {
        await relocateRoom(pending.mode, source, {
          placeId: relocatePlaceId.value,
          projectId: relocateProjectId.value || null,
        });
      }
      const movedOpen =
        pending.mode === "move" &&
        path.value.level === "room" &&
        pending.sources.some((source) => path.value.sessionId === source.id || path.value.roomId === source.id);
      pendingRelocate.value = null;
      await loadSessions();
      await reloadShell();
      if (listPlaceId.value && listPlaceId.value !== LOCAL_PLACE_ID) await loadPeopleRooms();
      if (movedOpen) path.value = { ...HOME_PATH };
    } catch (err) {
      relocateError.value = err instanceof Error ? err.message : t("messenger.relocateFailed");
    } finally {
      relocateBusy.value = false;
    }
  }

  return {
    selecting,
    selectedKeys,
    pendingDelete,
    deleteError,
    pendingRelocate,
    relocatePlaceId,
    relocateProjectId,
    relocateError,
    relocateBusy,
    toggleSelected,
    startSelect,
    stopSelect,
    toggleFavoriteSession,
    toggleFavoriteRoom,
    selectedPinnable,
    selectedAllPinned,
    pinSelected,
    askDelete,
    askDeleteSelected,
    confirmDelete,
    relocatePlaceChoices,
    relocateProjectChoices,
    askRelocateSelected,
    askRelocateRow,
    askRelocateSession,
    askRelocateChannel,
    askRelocateServer,
    chooseRelocatePlace,
    cancelRelocate,
    confirmRelocate,
  };
}
