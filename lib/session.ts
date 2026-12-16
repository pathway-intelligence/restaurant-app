import { cookies } from "next/headers";
import {
  PERSONA_COOKIE,
  getPersonaFromCookieValue,
  type PersonaDefinition,
} from "@/lib/personas";

export * from "@/lib/personas";

export async function getCurrentPersona(): Promise<PersonaDefinition> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(PERSONA_COOKIE)?.value;
  return getPersonaFromCookieValue(raw);
}
