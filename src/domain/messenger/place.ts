/**
 * Место мессенджера: локальное устройство или сервер Gena.
 *
 * Старые диалоги место не хранят. Его выводят из записи:
 * `serverRef` — id сервера в сторе `servers`; `serverId` у сессии — id
 * диалога на сервере, а не id места. Если есть только `serverId`, место
 * ещё не записано и его нужно найти перебором серверов.
 */

export const LOCAL_PLACE_ID = "local";

export type PlaceKind = "local" | "server";

export interface Place {
  id: string;
  kind: PlaceKind;
  title: string;
}

export type SessionPlace =
  | { kind: "local"; placeId: typeof LOCAL_PLACE_ID }
  | { kind: "server"; placeId: string | null; remoteSessionId: string | null };

/** Место сессии. Локальный диалог не имеет ни `serverRef`, ни `serverId`. */
export function placeOfSession(session: {
  serverId?: string;
  serverRef?: string;
}): SessionPlace {
  const serverRef = session.serverRef?.trim() ?? "";
  const remoteSessionId = session.serverId?.trim() ?? "";
  if (serverRef) {
    return {
      kind: "server",
      placeId: serverRef,
      remoteSessionId: remoteSessionId || null,
    };
  }
  if (remoteSessionId) {
    return { kind: "server", placeId: null, remoteSessionId };
  }
  return { kind: "local", placeId: LOCAL_PLACE_ID };
}

/** Id места сессии. `null` — серверный диалог, у которого место ещё не записано. */
export function placeIdOfSession(session: { serverId?: string; serverRef?: string }): string | null {
  return placeOfSession(session).placeId;
}

/** Место проекта: `serverId` проекта — запись сервера, иначе локальное место. */
export function placeIdOfProject(project: { serverId?: string }): string {
  const serverId = project.serverId?.trim() ?? "";
  return serverId || LOCAL_PLACE_ID;
}
