import type { LocaleKey } from "../types";
import { appMessages } from "./app";
import { accessMessages } from "./access";
import { chatMessages } from "./chat";
import { connectionsMessages } from "./connections";
import { errorsMessages } from "./errors";
import { sessionsMessages } from "./sessions";
import { tokensByLocale } from "../tokens";

export const esMessages = {
  ...appMessages,
  ...connectionsMessages,
  ...chatMessages,
  ...sessionsMessages,
  ...errorsMessages,
  ...tokensByLocale.es,
  ...accessMessages,
} as const satisfies Record<LocaleKey, string>;
