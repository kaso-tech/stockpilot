import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { agents, auditLogs, users } from "../../drizzle/schema";
import { companyScope } from "../companyScope";
import { getDb } from "../db";
import { permissionProcedure, router } from "../_core/trpc";
import { storageDelete, storagePut } from "../storage";
import { decodeProductImage } from "../productImages";

/** Photos de profil des membres de l’équipe (vendeurs = comptes « users », autres membres = fiches « agents »). */
export const TEAM_PHOTO_MAX_BYTES = 150 * 1024;

async function dbOrThrow() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de données indisponible." });
  return db;
}

/** Clé de stockage d’une photo de profil de l’entreprise, ou null si l’URL n’en est pas une. */
export function teamPhotoKeyFromUrl(url: string | null | undefined, companyId: number): string | null {
  if (!url?.startsWith("/manus-storage/")) return null;
  const key = url.slice("/manus-storage/".length);
  return new RegExp(`^company/${companyId}/team/(user|agent)-\\d+_[0-9a-f]{8}\\.(webp|jpg|png)$`).test(key) ? key : null;
}

const target = z.object({ beneficiaryType: z.enum(["user", "agent"]), id: z.number().int().positive() });
type Target = z.infer<typeof target>;

/** Membre ciblé dans l’entreprise : sa photo actuelle et le compte de connexion lié à la fiche. */
async function loadTarget(db: Awaited<ReturnType<typeof dbOrThrow>>, companyId: number, input: Target) {
  if (input.beneficiaryType === "user") {
    const row = (await db.select({ id: users.id, name: users.name, avatarUrl: users.avatarUrl }).from(users).where(and(eq(users.id, input.id), companyScope(users.companyId, companyId))).limit(1))[0];
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Membre introuvable." });
    return { name: row.name || "Membre", avatarUrl: row.avatarUrl, linkedUserId: row.id };
  }
  const row = (await db.select({ id: agents.id, name: agents.name, avatarUrl: agents.avatarUrl, userId: agents.userId }).from(agents).where(and(eq(agents.id, input.id), companyScope(agents.companyId, companyId))).limit(1))[0];
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Membre introuvable." });
  return { name: row.name, avatarUrl: row.avatarUrl, linkedUserId: row.userId };
}

/** Enregistre la photo sur la fiche et sur le compte de connexion lié (menu utilisateur). */
async function savePhoto(db: Awaited<ReturnType<typeof dbOrThrow>>, companyId: number, input: Target, linkedUserId: number | null, url: string | null) {
  await db.transaction(async tx => {
    if (input.beneficiaryType === "agent") await tx.update(agents).set({ avatarUrl: url }).where(and(eq(agents.id, input.id), companyScope(agents.companyId, companyId)));
    if (linkedUserId) await tx.update(users).set({ avatarUrl: url }).where(and(eq(users.id, linkedUserId), companyScope(users.companyId, companyId)));
  });
}

async function removeFile(url: string | null | undefined, companyId: number) {
  const key = teamPhotoKeyFromUrl(url, companyId);
  if (!key) return;
  try { await storageDelete(key); } catch { /* nettoyage best-effort */ }
}

export const teamPhotosRouter = router({
  set: permissionProcedure("team.manage")
    .input(target.extend({ image: z.string().min(32).max(220_000) }))
    .mutation(async ({ ctx, input }) => {
      const companyId = ctx.user.companyId;
      if (!companyId) throw new TRPCError({ code: "FORBIDDEN", message: "Entreprise introuvable." });
      const db = await dbOrThrow();
      const member = await loadTarget(db, companyId, input);
      const { buffer, mimeType, extension } = decodeProductImage(input.image, TEAM_PHOTO_MAX_BYTES, "Photo de profil");
      const { url } = await storagePut(`company/${companyId}/team/${input.beneficiaryType}-${input.id}.${extension}`, buffer, mimeType);
      await savePhoto(db, companyId, input, member.linkedUserId, url);
      await removeFile(member.avatarUrl, companyId);
      await db.insert(auditLogs).values({ companyId, actorUserId: ctx.user.id, action: "Photo de profil", entityType: "Équipe", entityId: `${input.beneficiaryType}-${input.id}`, detail: `Photo de ${member.name} mise à jour.` });
      return { url };
    }),
  remove: permissionProcedure("team.manage")
    .input(target)
    .mutation(async ({ ctx, input }) => {
      const companyId = ctx.user.companyId;
      if (!companyId) throw new TRPCError({ code: "FORBIDDEN", message: "Entreprise introuvable." });
      const db = await dbOrThrow();
      const member = await loadTarget(db, companyId, input);
      await savePhoto(db, companyId, input, member.linkedUserId, null);
      await removeFile(member.avatarUrl, companyId);
      await db.insert(auditLogs).values({ companyId, actorUserId: ctx.user.id, action: "Photo de profil retirée", entityType: "Équipe", entityId: `${input.beneficiaryType}-${input.id}`, detail: `Photo de ${member.name} retirée.` });
      return { success: true };
    }),
});
