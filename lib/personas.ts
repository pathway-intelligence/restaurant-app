export type PersonaKey =
  | "owner_verde"
  | "gm_midtown"
  | "ops_verde"
  | "owner_luna"
  | "ops_harborline";

export type PersonaRole = "owner" | "gm" | "pathway_ops";

export type BusinessSlug =
  | "verde-provisions"
  | "luna-bakery"
  | "harborline-hospitality";

export interface PersonaDefinition {
  key: PersonaKey;
  label: string;
  roleLabel: "Owner" | "Store GM" | "Pathway Ops";
  role: PersonaRole;
  businessSlug: BusinessSlug;
  businessName: string;
  scopeLabel: string;
  locationCode: string | null;
  isPathwayOps: boolean;
}

export const PERSONA_COOKIE = "pathway_persona";
export const DEFAULT_PERSONA: PersonaKey = "owner_verde";

export const PERSONAS: Record<PersonaKey, PersonaDefinition> = {
  owner_verde: {
    key: "owner_verde",
    label: "Owner · Verde Provisions",
    roleLabel: "Owner",
    role: "owner",
    businessSlug: "verde-provisions",
    businessName: "Verde Provisions",
    scopeLabel: "All 4 stores",
    locationCode: null,
    isPathwayOps: false,
  },
  gm_midtown: {
    key: "gm_midtown",
    label: "Store GM · Midtown",
    roleLabel: "Store GM",
    role: "gm",
    businessSlug: "verde-provisions",
    businessName: "Verde Provisions",
    scopeLabel: "Midtown only",
    locationCode: "MID",
    isPathwayOps: false,
  },
  ops_verde: {
    key: "ops_verde",
    label: "Pathway Ops · Verde",
    roleLabel: "Pathway Ops",
    role: "pathway_ops",
    businessSlug: "verde-provisions",
    businessName: "Verde Provisions",
    scopeLabel: "All 4 stores · Ops",
    locationCode: null,
    isPathwayOps: true,
  },
  owner_luna: {
    key: "owner_luna",
    label: "Owner · Luna Bakery",
    roleLabel: "Owner",
    role: "owner",
    businessSlug: "luna-bakery",
    businessName: "Luna Bakery",
    scopeLabel: "All 2 stores",
    locationCode: null,
    isPathwayOps: false,
  },
  ops_harborline: {
    key: "ops_harborline",
    label: "Pathway Ops · Harborline (Churned)",
    roleLabel: "Pathway Ops",
    role: "pathway_ops",
    businessSlug: "harborline-hospitality",
    businessName: "Harborline Hospitality",
    scopeLabel: "Churned · Ops",
    locationCode: null,
    isPathwayOps: true,
  },
};

export const PERSONA_LIST: PersonaDefinition[] = [
  PERSONAS.owner_verde,
  PERSONAS.gm_midtown,
  PERSONAS.ops_verde,
  PERSONAS.owner_luna,
  PERSONAS.ops_harborline,
];

export function isPersonaKey(val: string | undefined): val is PersonaKey {
  return typeof val === "string" && val in PERSONAS;
}

export function getPersonaFromCookieValue(
  val: string | undefined
): PersonaDefinition {
  if (isPersonaKey(val)) {
    return PERSONAS[val];
  }
  return PERSONAS[DEFAULT_PERSONA];
}
