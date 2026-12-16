"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import {
  isPersonaKey,
  PERSONA_COOKIE,
  type PersonaKey,
} from "@/lib/session";

export interface SwitchPersonaResult {
  ok: boolean;
  personaKey?: PersonaKey;
  error?: string;
}

export async function switchPersona(
  personaKey: string
): Promise<SwitchPersonaResult> {
  if (!isPersonaKey(personaKey)) {
    return { ok: false, error: "Invalid persona selection." };
  }

  const cookieStore = await cookies();
  cookieStore.set(PERSONA_COOKIE, personaKey, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });

  revalidatePath("/", "layout");

  return { ok: true, personaKey };
}
